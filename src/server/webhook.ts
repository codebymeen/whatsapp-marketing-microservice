/**
 * Meta webhook processing: persist incoming messages and delivery statuses in
 * MySQL, then publish live updates through Socket.IO.
 */
import { db } from "@/db";
import { contacts, incomingMessages, messageLogs } from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { buildConversation } from "@/lib/conversations";
import { emitLogUpdate, emitMessageNew } from "@/lib/socket-server";
import { serializeIncoming, serializeLog } from "@/lib/types";

function extractBody(msg: Record<string, unknown>): string | null {
  switch (msg.type) {
    case "text":
      return (msg.text as { body?: string } | undefined)?.body ?? null;
    case "image":
      return (msg.image as { caption?: string } | undefined)?.caption ?? "[Image]";
    case "audio":
      return "[Audio]";
    case "video":
      return "[Video]";
    case "document":
      return "[Document]";
    case "location":
      return "[Location]";
    case "sticker":
      return "[Sticker]";
    case "reaction":
      return `[Reaction: ${(msg.reaction as { emoji?: string } | undefined)?.emoji ?? ""}]`;
    case "button":
      return (msg.button as { text?: string } | undefined)?.text ?? "[Button]";
    case "interactive": {
      const interactive = msg.interactive as
        | { list_reply?: { title?: string }; button_reply?: { title?: string } }
        | undefined;
      return (
        interactive?.list_reply?.title ??
        interactive?.button_reply?.title ??
        "[Interactive]"
      );
    }
    default:
      return `[${String(msg.type ?? "message")}]`;
  }
}

function isDuplicateKeyError(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "ER_DUP_ENTRY";
}

async function handleIncomingMessage(
  value: {
    contacts?: unknown[];
    metadata?: { display_phone_number?: string };
  },
  msg: Record<string, unknown>,
): Promise<boolean> {
  const from = String(msg.from ?? "").trim();
  if (!from) return false;

  const body = extractBody(msg);
  const metaMessageId = msg.id ? String(msg.id) : null;
  const epoch = Number(msg.timestamp ?? 0);
  const timestamp =
    Number.isFinite(epoch) && epoch > 0 ? new Date(epoch * 1_000) : new Date();

  // Profile name from value.contacts (wa_id === from).
  let profileName: string | null = null;
  for (const rawContact of value.contacts ?? []) {
    const contact = rawContact as {
      wa_id?: string;
      profile?: { name?: string };
    };
    if (contact.wa_id === from && contact.profile?.name) {
      profileName = contact.profile.name.slice(0, 255);
      break;
    }
  }

  let inserted: typeof incomingMessages.$inferSelect | null = null;
  try {
    inserted = await db.transaction(async (tx) => {
      // Meta retries deliveries until it receives a successful response. Do
      // not create duplicate messages or unread counts for the same wamid.
      if (metaMessageId) {
        const duplicate = (
          await tx
            .select({ id: incomingMessages.id })
            .from(incomingMessages)
            .where(eq(incomingMessages.metaMessageId, metaMessageId))
            .limit(1)
        )[0];
        if (duplicate) return null;
      }

      const insertedIds = await tx
        .insert(incomingMessages)
        .values({
          from,
          to: value.metadata?.display_phone_number ?? "business",
          type: String(msg.type ?? "text").slice(0, 32),
          body,
          metaMessageId,
          timestamp,
        })
        .$returningId();
      const id = insertedIds[0]?.id;
      if (!id) throw new Error("MySQL did not return the incoming message id");

      const message = (
        await tx
          .select()
          .from(incomingMessages)
          .where(eq(incomingMessages.id, id))
          .limit(1)
      )[0];
      if (!message) throw new Error("Inserted incoming message could not be loaded");

      await tx
        .insert(contacts)
        .values({
          phone: from,
          name: profileName,
          status: "active",
          unreadCount: 1,
          lastMessageAt: timestamp,
        })
        .onDuplicateKeyUpdate({
          set: {
            status: "active",
            unreadCount: sql`${contacts.unreadCount} + 1`,
            lastMessageAt: timestamp,
            ...(profileName
              ? { name: sql`coalesce(${contacts.name}, ${profileName})` }
              : {}),
          },
        });

      return message;
    });
  } catch (error) {
    // The unique Meta message-id index closes the small race between the
    // duplicate lookup and insert when identical webhook requests overlap.
    if (isDuplicateKeyError(error)) return false;
    throw error;
  }

  if (!inserted) return false;

  const conversation = await buildConversation(from);
  if (conversation) {
    emitMessageNew({ message: serializeIncoming(inserted), conversation });
  }
  console.log(`[webhook] incoming ${String(msg.type)} from ${from}`);
  return true;
}

const STATUS_RANK: Record<string, number> = {
  queued: 0,
  simulated: 1,
  sent: 2,
  delivered: 3,
  read: 4,
};

async function handleStatusUpdate(
  status: Record<string, unknown>,
): Promise<boolean> {
  const metaMessageId = status.id ? String(status.id) : null;
  const state = String(status.status ?? "").toLowerCase();
  if (
    !metaMessageId ||
    !["sent", "delivered", "read", "failed"].includes(state)
  ) {
    return false;
  }

  const epoch = Number(status.timestamp ?? 0);
  const at =
    Number.isFinite(epoch) && epoch > 0 ? new Date(epoch * 1_000) : new Date();
  const changes: {
    status: string;
    sentAt?: Date;
    deliveredAt?: Date;
    readAt?: Date;
    error?: string;
  } = { status: state };

  if (state === "sent") changes.sentAt = at;
  if (state === "delivered") changes.deliveredAt = at;
  if (state === "read") changes.readAt = at;
  if (state === "failed") {
    changes.error = JSON.stringify(status.errors ?? "Meta reported a failure").slice(
      0,
      8_000,
    );
  }

  const rows = await db
    .select()
    .from(messageLogs)
    .where(eq(messageLogs.metaMessageId, metaMessageId));

  for (const row of rows) {
    // Webhook deliveries can arrive out of order. Never regress a message
    // from read to delivered/sent.
    if (
      state !== "failed" &&
      (STATUS_RANK[state] ?? 0) < (STATUS_RANK[row.status] ?? 0)
    ) {
      continue;
    }

    await db
      .update(messageLogs)
      .set(changes)
      .where(eq(messageLogs.id, row.id));
    const updated = (
      await db
        .select()
        .from(messageLogs)
        .where(eq(messageLogs.id, row.id))
        .limit(1)
    )[0];
    if (updated) emitLogUpdate({ log: serializeLog(updated) });
  }

  if (rows.length > 0) {
    console.log(`[webhook] status ${state} for ${metaMessageId}`);
  }
  return rows.length > 0;
}

/** Process a validated WhatsApp Business Account webhook payload. */
export async function processWhatsAppWebhook(payload: unknown): Promise<{
  messages: number;
  statuses: number;
}> {
  let messagesProcessed = 0;
  let statusesProcessed = 0;

  const entries = (payload as { entry?: unknown[] })?.entry ?? [];
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown[] })?.changes ?? [];
    for (const change of changes) {
      const value = ((change as { value?: unknown })?.value ?? {}) as {
        messages?: unknown[];
        statuses?: unknown[];
        contacts?: unknown[];
        metadata?: { display_phone_number?: string };
      };

      for (const raw of value.messages ?? []) {
        if (
          await handleIncomingMessage(value, raw as Record<string, unknown>)
        ) {
          messagesProcessed++;
        }
      }

      for (const raw of value.statuses ?? []) {
        if (await handleStatusUpdate(raw as Record<string, unknown>)) {
          statusesProcessed++;
        }
      }
    }
  }

  return { messages: messagesProcessed, statuses: statusesProcessed };
}
