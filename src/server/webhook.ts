/**
 * Webhook processing (ported from the Next.js App Router route).
 * Handles incoming customer messages + delivery status updates from Meta,
 * persists them to the database and emits Socket.IO events.
 */
import { db } from "@/db";
import { contacts, incomingMessages, messageLogs } from "@/db/schema";
import { eq } from "drizzle-orm";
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

async function handleIncomingMessage(
  value: {
    contacts?: unknown[];
    metadata?: { display_phone_number?: string };
  },
  msg: Record<string, unknown>,
) {
  const from = String(msg.from ?? "").trim();
  if (!from) return;

  const body = extractBody(msg);
  const metaMessageId = msg.id ? String(msg.id) : null;
  const epoch = Number(msg.timestamp ?? 0);
  const timestamp =
    Number.isFinite(epoch) && epoch > 0
      ? new Date(epoch * 1000)
      : new Date();

  const [inserted] = await db
    .insert(incomingMessages)
    .values({
      from,
      to: value.metadata?.display_phone_number ?? "business",
      type: String(msg.type ?? "text"),
      body,
      metaMessageId,
      timestamp,
    })
    .returning();

  // Profile name from value.contacts (wa_id === from).
  let profileName: string | null = null;
  for (const c of value.contacts ?? []) {
    const contact = c as { wa_id?: string; profile?: { name?: string } };
    if (contact.wa_id === from && contact.profile?.name) {
      profileName = contact.profile.name;
      break;
    }
  }

  const existing = (
    await db.select().from(contacts).where(eq(contacts.phone, from))
  )[0];

  if (!existing) {
    await db.insert(contacts).values({
      phone: from,
      name: profileName,
      status: "active",
      unreadCount: 1,
      lastMessageAt: timestamp,
    });
  } else {
    await db
      .update(contacts)
      .set({
        name: existing.name ?? profileName,
        unreadCount: existing.unreadCount + 1,
        lastMessageAt: timestamp,
      })
      .where(eq(contacts.id, existing.id));
  }

  const conversation = await buildConversation(from);
  if (conversation) {
    emitMessageNew({ message: serializeIncoming(inserted), conversation });
  }
  console.log(`[webhook] incoming ${String(msg.type)} from ${from}`);
}

async function handleStatusUpdate(status: Record<string, unknown>) {
  const metaMessageId = status.id ? String(status.id) : null;
  const state = String(status.status ?? "").toLowerCase();
  if (!metaMessageId || !state) return;

  const at = new Date(Number(status.timestamp ?? 0) * 1000 || Date.now());
  const set: Record<string, unknown> = {};

  if (state === "sent") set.sentAt = at;
  if (state === "delivered") set.deliveredAt = at;
  if (state === "read") set.readAt = at;

  const rows = await db
    .select()
    .from(messageLogs)
    .where(eq(messageLogs.metaMessageId, metaMessageId));

  for (const row of rows) {
    await db
      .update(messageLogs)
      .set({ status: state as never, ...set })
      .where(eq(messageLogs.id, row.id));
    const updated = (
      await db.select().from(messageLogs).where(eq(messageLogs.id, row.id))
    )[0];
    if (updated) emitLogUpdate({ log: serializeLog(updated) });
  }
  console.log(`[webhook] status ${state} for ${metaMessageId}`);
}

/**
 * Processes a validated Meta webhook payload:
 *  - value.messages  -> incoming customer messages
 *  - value.statuses  -> delivery/read status updates for sent messages
 */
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
        try {
          await handleIncomingMessage(value, raw as Record<string, unknown>);
          messagesProcessed++;
        } catch (err) {
          console.error("[webhook] failed to process incoming message:", err);
        }
      }

      for (const raw of value.statuses ?? []) {
        try {
          await handleStatusUpdate(raw as Record<string, unknown>);
          statusesProcessed++;
        } catch (err) {
          console.error("[webhook] failed to process status:", err);
        }
      }
    }
  }

  return { messages: messagesProcessed, statuses: statusesProcessed };
}
