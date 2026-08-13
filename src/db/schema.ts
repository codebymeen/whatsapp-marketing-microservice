import { sql } from "drizzle-orm";
import {
  boolean,
  datetime,
  index,
  int,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

/**
 * Canonical MySQL schema for the service.
 *
 * This project intentionally has no PostgreSQL schema or runtime fallback:
 * contacts, campaigns, outgoing logs, and webhook messages are always stored
 * in MySQL as required by the assignment.
 */

/** One row per bulk-send request (maximum 50 recipients per campaign). */
export const campaigns = mysqlTable(
  "campaigns",
  {
    id: int("id").autoincrement().primaryKey(),
    name: varchar("name", { length: 255 }).notNull(),
    templateName: varchar("template_name", { length: 255 }).notNull(),
    bodyText: text("body_text"),
    language: varchar("language", { length: 16 }).notNull().default("en_US"),
    mode: varchar("mode", { length: 16 }).notNull().default("simulated"),
    demoReplies: boolean("demo_replies").notNull().default(true),
    total: int("total").notNull().default(0),
    sent: int("sent").notNull().default(0),
    failed: int("failed").notNull().default(0),
    status: varchar("status", { length: 16 }).notNull().default("queued"),
    createdAt: datetime("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("idx_campaigns_created_at").on(table.createdAt)],
);

/** Every customer messaged by the business or received through the webhook. */
export const contacts = mysqlTable("contacts", {
  id: int("id").autoincrement().primaryKey(),
  phone: varchar("phone", { length: 32 }).notNull().unique(),
  name: varchar("name", { length: 255 }),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  unreadCount: int("unread_count").notNull().default(0),
  lastMessageAt: datetime("last_message_at"),
  createdAt: datetime("created_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

/** Outgoing template sends and manual chat replies, including delivery state. */
export const messageLogs = mysqlTable(
  "message_logs",
  {
    id: int("id").autoincrement().primaryKey(),
    campaignId: int("campaign_id").references(() => campaigns.id, {
      onDelete: "set null",
    }),
    contactId: int("contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),
    kind: varchar("kind", { length: 16 }).notNull().default("template"),
    to: varchar("to", { length: 32 }).notNull(),
    templateName: varchar("template_name", { length: 255 }).notNull(),
    body: text("body"),
    status: varchar("status", { length: 16 }).notNull().default("queued"),
    metaMessageId: varchar("meta_message_id", { length: 128 }),
    error: text("error"),
    sentAt: datetime("sent_at"),
    deliveredAt: datetime("delivered_at"),
    readAt: datetime("read_at"),
    createdAt: datetime("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_message_logs_campaign_id").on(table.campaignId),
    index("idx_message_logs_to").on(table.to),
    index("idx_message_logs_meta_id").on(table.metaMessageId),
  ],
);

/** Incoming customer messages persisted before they are emitted to Socket.IO. */
export const incomingMessages = mysqlTable(
  "incoming_messages",
  {
    id: int("id").autoincrement().primaryKey(),
    from: varchar("from", { length: 32 }).notNull(),
    to: varchar("to", { length: 32 }).notNull(),
    type: varchar("type", { length: 32 }).notNull().default("text"),
    body: text("body"),
    metaMessageId: varchar("meta_message_id", { length: 128 }),
    timestamp: datetime("timestamp").notNull(),
    createdAt: datetime("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_incoming_messages_from").on(table.from),
    // Meta retries webhooks. A unique message id prevents duplicate chat rows
    // and duplicate unread increments while still allowing multiple NULLs.
    uniqueIndex("uq_incoming_messages_meta_id").on(table.metaMessageId),
  ],
);

/** Optional runtime settings entered through the dashboard. */
export const appSettings = mysqlTable("app_settings", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: text("value"),
});
