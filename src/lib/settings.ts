import { db } from "@/db";
import { appSettings } from "@/db/schema";
import { eq } from "drizzle-orm";

export interface WhatsAppConfig {
  token: string | null;
  phoneNumberId: string | null;
  verifyToken: string | null;
  appSecret: string | null;
  apiVersion: string;
  /** True when no real credentials are configured -> demo/simulation mode. */
  simulated: boolean;
}

let cached: WhatsAppConfig | null = null;

/**
 * Reads WhatsApp credentials from environment variables first, then falls
 * back to values saved in the `app_settings` table (via the dashboard UI).
 */
export async function getWhatsAppConfig(
  refresh = false,
): Promise<WhatsAppConfig> {
  if (cached && !refresh) return cached;

  let rows: { key: string; value: string | null }[] = [];
  try {
    rows = await db.select().from(appSettings);
  } catch {
    rows = [];
  }
  const map = new Map(rows.map((r) => [r.key, r.value ?? ""]));

  const token = process.env.WHATSAPP_TOKEN || map.get("whatsapp_token") || null;
  const phoneNumberId =
    process.env.WHATSAPP_PHONE_NUMBER_ID ||
    map.get("whatsapp_phone_number_id") ||
    null;
  const verifyToken =
    process.env.WHATSAPP_VERIFY_TOKEN ||
    map.get("whatsapp_verify_token") ||
    "dev-verify-token";
  const appSecret =
    process.env.WHATSAPP_APP_SECRET || map.get("whatsapp_app_secret") || null;
  const apiVersion = process.env.WHATSAPP_API_VERSION || "v21.0";

  cached = {
    token,
    phoneNumberId,
    verifyToken,
    appSecret,
    apiVersion,
    simulated: !token || !phoneNumberId,
  };
  return cached;
}

export async function saveSettings(values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) {
    const trimmed = (value ?? "").trim();
    if (trimmed) {
      await db
        .insert(appSettings)
        .values({ key, value: trimmed })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: trimmed } });
    } else {
      await db.delete(appSettings).where(eq(appSettings.key, key));
    }
  }
  cached = null;
}
