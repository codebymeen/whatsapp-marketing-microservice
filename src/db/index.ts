/**
 * MySQL-only Drizzle client.
 *
 * DATABASE_URL must use the mysql:// protocol. Failing fast here prevents an
 * accidental deployment against a different database engine.
 */
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Pool } from "mysql2/promise";
import * as schema from "./schema";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required (expected mysql://...)");
}

let protocol: string;
try {
  protocol = new URL(databaseUrl).protocol;
} catch {
  throw new Error("DATABASE_URL must be a valid MySQL connection URL");
}

if (protocol !== "mysql:") {
  throw new Error(
    `Only MySQL is supported. DATABASE_URL must start with mysql:// (received ${protocol || "an unknown protocol"})`,
  );
}

const globalForDb = globalThis as typeof globalThis & {
  __whatsappHubMysqlPool?: Pool;
};

export const pool: Pool =
  globalForDb.__whatsappHubMysqlPool ?? mysql.createPool(databaseUrl);

// Reuse the pool while tsx/vite reloads modules during development.
if (process.env.NODE_ENV !== "production") {
  globalForDb.__whatsappHubMysqlPool = pool;
}

export const db = drizzle(pool, { schema, mode: "default" });

/** Execute a raw SQL statement when an ORM query is not appropriate. */
export function raw(query: string) {
  return db.execute(sql.raw(query));
}
