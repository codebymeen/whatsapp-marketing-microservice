import { db } from "@/db";
import { contacts, incomingMessages } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import type { Conversation } from "./types";
import { toIso } from "./types";

/** Builds a conversation summary for a phone number (contact + last reply). */
export async function buildConversation(
  phone: string,
): Promise<Conversation | null> {
  const contact = (
    await db.select().from(contacts).where(eq(contacts.phone, phone))
  )[0];
  const last = (
    await db
      .select()
      .from(incomingMessages)
      .where(eq(incomingMessages.from, phone))
      .orderBy(desc(incomingMessages.id))
      .limit(1)
  )[0];

  if (!contact && !last) return null;

  return {
    phone,
    name: contact?.name ?? null,
    unread: contact?.unreadCount ?? 0,
    lastMessageAt:
      toIso(last?.timestamp) ??
      toIso(contact?.lastMessageAt) ??
      null,
    lastBody: last?.body ?? null,
  };
}

/** All conversations (every known contact), newest activity first. */
export async function listConversations(): Promise<Conversation[]> {
  const phoneSet = new Set<string>();

  const incoming = await db
    .selectDistinct({ phone: incomingMessages.from })
    .from(incomingMessages);
  for (const row of incoming) phoneSet.add(row.phone);

  const allContacts = await db.select({ phone: contacts.phone }).from(contacts);
  for (const row of allContacts) phoneSet.add(row.phone);

  const conversations = (
    await Promise.all([...phoneSet].map(buildConversation))
  ).filter((c): c is Conversation => c !== null);

  return conversations.sort((a, b) =>
    (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""),
  );
}
