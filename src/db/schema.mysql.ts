/**
 * MySQL schema — drop-in equivalent of `src/db/schema.ts`.
 *
 * This project is fully compatible with MySQL. To switch the database:
 *
 *   1. npm i mysql2
 *   2. Point DATABASE_URL at MySQL (e.g. mysql://root:root@localhost:3306/whatsapp_hub)
 *   3. Create `src/db/index.ts` with:
 *
 *        import { drizzle } from "drizzle-orm/mysql2";
 *        import mysql from "mysql2/promise";
 *        import * as schema from "./schema.mysql";
 *
 *        const pool = mysql.createPool(process.env.DATABASE_URL!);
 *        export const db = drizzle(pool, { schema, mode: "default" });
 *
 *   4. Import your tables from "./schema.mysql" instead of "./schema".
 *   5. Update drizzle.config.json: "dialect": "mysql".
 *   6. npx drizzle-kit push
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  datetime,
  index,
  int,
  mysqlTable,
  text,
  varchar,
} from "drizzle-orm/mysql-core";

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
  (table) => [index("idx_campaigns_created").on(table.createdAt)],
);

export const contacts = mysqlTable(
  "contacts",
  {
    id: int("id").autoincrement().primaryKey(),
    phone: varchar("phone", { length: 32 }).notNull().unique(),
    name: varchar("name", { length: 255 }),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    unreadCount: int("unread_count").notNull().default(0),
    lastMessageAt: datetime("last_message_at"),
    createdAt: datetime("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("idx_contacts_phone").on(table.phone)],
);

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
    index("idx_logs_campaign").on(table.campaignId),
    index("idx_logs_to").on(table.to),
  ],
);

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
  (table) => [index("idx_incoming_from").on(table.from)],
);

export const appSettings = mysqlTable("app_settings", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: text("value"),
});
