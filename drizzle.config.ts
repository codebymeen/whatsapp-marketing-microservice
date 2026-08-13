import "dotenv/config";
import { defineConfig } from "drizzle-kit";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl?.startsWith("mysql://")) {
  throw new Error(
    "DATABASE_URL must be set to a MySQL URL before running Drizzle (mysql://...)",
  );
}

export default defineConfig({
  dialect: "mysql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: databaseUrl,
  },
});
