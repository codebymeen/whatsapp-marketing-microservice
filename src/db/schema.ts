import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";

/** Campaigns: one row per bulk-send request (max 50 numbers each). */
export const campaigns = pgTable("campaigns", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  templateName: varchar("template_name", { length: 255 }).notNull(),
  bodyText: text("body_text"),
  language: varchar("language", { length: 16 }).notNull().default("en_US"),
  mode: varchar("mode", { length: 16 }).notNull().default("simulated"),
  demoReplies: boolean("demo_replies").notNull().default(true),
  total: integer("total").notNull().default(0),
  sent: integer("sent").notNull().default(0),
  failed: integer("failed").notNull().default(0),
  status: varchar("status", { length: 16 }).notNull().default("queued"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Contact list: everyone we have ever messaged (or who messaged us). */
export const contacts = pgTable("contacts", {
  id: serial("id").primaryKey(),
  phone: varchar("phone", { length: 32 }).notNull().unique(),
  name: varchar("name", { length: 255 }),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  unreadCount: integer("unread_count").notNull().default(0),
  lastMessageAt: timestamp("last_message_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Outgoing message log (bulk template sends + manual chat replies). */
export const messageLogs = pgTable("message_logs", {
  id: serial("id").primaryKey(),
  campaignId: integer("campaign_id").references(() => campaigns.id, {
    onDelete: "set null",
  }),
  contactId: integer("contact_id").references(() => contacts.id, {
    onDelete: "set null",
  }),
  kind: varchar("kind", { length: 16 }).notNull().default("template"),
  to: varchar("to", { length: 32 }).notNull(),
  templateName: varchar("template_name", { length: 255 }).notNull(),
  body: text("body"),
  status: varchar("status", { length: 16 }).notNull().default("queued"),
  metaMessageId: varchar("meta_message_id", { length: 128 }),
  error: text("error"),
  sentAt: timestamp("sent_at"),
  deliveredAt: timestamp("delivered_at"),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Incoming customer messages received via the Meta webhook. */
export const incomingMessages = pgTable("incoming_messages", {
  id: serial("id").primaryKey(),
  from: varchar("from", { length: 32 }).notNull(),
  to: varchar("to", { length: 32 }).notNull(),
  type: varchar("type", { length: 32 }).notNull().default("text"),
  body: text("body"),
  metaMessageId: varchar("meta_message_id", { length: 128 }),
  timestamp: timestamp("timestamp").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Key/value store for runtime settings (WhatsApp credentials etc). */
export const appSettings = pgTable("app_settings", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: text("value"),
});
