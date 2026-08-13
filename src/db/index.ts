/**
 * Universal database client — auto-detects MySQL or PostgreSQL from the
 * `DATABASE_URL` protocol at runtime.
 *
 * • `mysql://…` or `mysql2://…` → uses `drizzle-orm/mysql2`
 * • `postgresql://…` or `postgres://…` → uses `drizzle-orm/node-postgres`
 *
 * Both drivers must be installed:  npm install pg mysql2
 * The preview sandbox uses PostgreSQL; your MySQL deployment needs no code
 * change — just point DATABASE_URL at MySQL and the code switches automatically.
 */
import { sql, type SQL } from "drizzle-orm";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const isMySQL =
  databaseUrl.startsWith("mysql://") || databaseUrl.startsWith("mysql2://");

/* ---------------------------------------------------------------- */
/* Shared reference — assigned below, exported once at the bottom.  */
/* ---------------------------------------------------------------- */
let pool: unknown;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;

/* ---------------------------------------------------------------- */
/* MySQL branch                                                     */
/* ---------------------------------------------------------------- */
if (isMySQL) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle: drizzleMySQL } = require("drizzle-orm/mysql2");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mysql = require("mysql2/promise");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const schema = require("./schema.mysql");

  const globalForDb = globalThis as typeof globalThis & {
    __whatsappHubMysqlPool?: unknown;
  };

  pool =
    globalForDb.__whatsappHubMysqlPool ?? mysql.createPool(databaseUrl);

  if (process.env.NODE_ENV !== "production") {
    globalForDb.__whatsappHubMysqlPool = pool;
  }

  db = drizzleMySQL(pool, { schema, mode: "default" });
}
/* ---------------------------------------------------------------- */
/* PostgreSQL branch                                                */
/* ---------------------------------------------------------------- */
else {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle: drizzlePG } = require("drizzle-orm/node-postgres");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Pool } = require("pg");

  const globalForDb = globalThis as typeof globalThis & {
    __whatsappHubPgPool?: InstanceType<typeof Pool>;
  };

  pool =
    globalForDb.__whatsappHubPgPool ??
    new Pool({
      connectionString: databaseUrl,
    });

  if (process.env.NODE_ENV !== "production") {
    globalForDb.__whatsappHubPgPool = pool as InstanceType<typeof Pool>;
  }

  db = drizzlePG(pool);
}

export { db, pool };

/** Helper: execute a raw SQL string. */
export async function raw(query: string, _params?: unknown[]): Promise<SQL> {
  const stmt = sql.raw(query);
  return db.execute(stmt) as Promise<SQL>;
}
