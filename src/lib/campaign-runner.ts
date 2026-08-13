import { db } from "@/db";
import { campaigns, messageLogs } from "@/db/schema";
import { asc, eq } from "drizzle-orm";
import { processWhatsAppWebhook } from "@/server/webhook";
import { getWhatsAppConfig } from "./settings";
import { emitCampaignUpdate, emitLogUpdate } from "./socket-server";
import type { Campaign } from "./types";
import { serializeCampaign, serializeLog } from "./types";
import {
  isRetryableWhatsAppError,
  sendTemplateMessage,
  sleep,
  WhatsAppApiError,
} from "./whatsapp";

/** Delay between two consecutive sends. Meta limits ~80 msgs/sec per number,
 *  but a conservative ~1 msg/sec avoids hitting rate limits / messaging
 *  concurrency limits. Override with WHATSAPP_RATE_LIMIT_MS. */
export function rateLimitMs(): number {
  const raw = Number(process.env.WHATSAPP_RATE_LIMIT_MS);
  return Number.isFinite(raw) && raw >= 100 ? raw : 900;
}

const DEMO_REPLIES = [
  "Yes, I'm interested! Can you share more details?",
  "Sounds great. What's the pricing?",
  "Please call me back when you get a chance. Thanks!",
  "I have a question about the offer.",
  "Not right now, but keep me posted on future deals.",
  "That looks perfect for my needs. How do I get started?",
];

async function fetchCampaign(id: number): Promise<Campaign | null> {
  const row = (
    await db.select().from(campaigns).where(eq(campaigns.id, id))
  )[0];
  return row ? serializeCampaign(row) : null;
}

/**
 * A process-wide queue keeps separate campaign requests from creating
 * concurrent send loops. This makes the configured delay a global minimum
 * between campaign batches rather than a per-request limit that can be
 * bypassed by calling the endpoint several times.
 */
let campaignQueue: Promise<void> = Promise.resolve();

export function enqueueCampaign(campaignId: number): void {
  campaignQueue = campaignQueue
    .then(() => runCampaign(campaignId))
    .catch((error) => {
      // runCampaign already records its own failures; this catch keeps one
      // unexpected rejection from permanently breaking the queue.
      console.error("[campaign] queue error:", error);
    });
}

/**
 * Background worker: sends one campaign sequentially with a fixed
 * inter-message delay, retries transient Meta/network errors with backoff,
 * persists each status change to MySQL, and emits Socket.IO progress events.
 */
export async function runCampaign(campaignId: number): Promise<void> {
  try {
    const cfg = await getWhatsAppConfig(true);
    const campaign = (
      await db.select().from(campaigns).where(eq(campaigns.id, campaignId))
    )[0];
    if (!campaign) return;

    await db
      .update(campaigns)
      .set({ status: "sending" })
      .where(eq(campaigns.id, campaignId));

    const logs = await db
      .select()
      .from(messageLogs)
      .where(eq(messageLogs.campaignId, campaignId))
      .orderBy(asc(messageLogs.id));

    let sent = 0;
    let failed = 0;
    const interval = rateLimitMs();

    for (const log of logs) {
      let success = false;
      let lastError: Error | null = null;

      // Up to 3 attempts per message with exponential backoff (handles 429s
      // and transient network failures from Meta's API).
      for (let attempt = 1; attempt <= 3 && !success; attempt++) {
        try {
          const result = await sendTemplateMessage(cfg, {
            to: log.to,
            templateName: log.templateName,
            language: campaign.language,
            bodyText: campaign.bodyText,
          });

          await db
            .update(messageLogs)
            .set({
              status: result.simulated ? "simulated" : "sent",
              metaMessageId: result.messageId,
              sentAt: new Date(),
              error: null,
            })
            .where(eq(messageLogs.id, log.id));

          sent++;
          success = true;

          if (result.simulated && campaign.demoReplies) {
            scheduleDemoReply(log.to, log.templateName);
          }

          const updated = (
            await db
              .select()
              .from(messageLogs)
              .where(eq(messageLogs.id, log.id))
          )[0];
          if (updated) emitLogUpdate({ log: serializeLog(updated) });
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err));
          if (attempt >= 3 || !isRetryableWhatsAppError(err)) break;

          const metaDelay =
            err instanceof WhatsAppApiError ? err.retryAfterMs : undefined;
          await sleep(metaDelay ?? 2_500 * attempt);
        }
      }

      if (!success) {
        await db
          .update(messageLogs)
          .set({ status: "failed", error: lastError?.message ?? "Unknown error" })
          .where(eq(messageLogs.id, log.id));
        failed++;

        const updated = (
          await db
            .select()
            .from(messageLogs)
            .where(eq(messageLogs.id, log.id))
        )[0];
        if (updated) emitLogUpdate({ log: serializeLog(updated) });
      }

      await db
        .update(campaigns)
        .set({ sent, failed })
        .where(eq(campaigns.id, campaignId));

      const progress = await fetchCampaign(campaignId);
      if (progress) emitCampaignUpdate({ campaign: progress });

      // Basic rate limiting: never fire the next message before `interval` ms.
      await sleep(interval);
    }

    await db
      .update(campaigns)
      .set({ status: "completed", sent, failed })
      .where(eq(campaigns.id, campaignId));

    const done = await fetchCampaign(campaignId);
    if (done) emitCampaignUpdate({ campaign: done });
  } catch (err) {
    console.error("[campaign] runner error:", err);
    await db
      .update(campaigns)
      .set({ status: "failed" })
      .where(eq(campaigns.id, campaignId))
      .catch(() => {});
  }
}

/** Demo mode: after a random delay the "customer" replies, which flows
 *  through the exact same path as a real webhook message. */
function scheduleDemoReply(to: string, templateName: string) {
  const base = Number(process.env.DEMO_REPLY_DELAY_MS) || 6000;
  const delay = base + Math.floor(Math.random() * 6000);
  setTimeout(() => {
    void insertDemoReply(to, templateName);
  }, delay);
}

async function insertDemoReply(to: string, templateName: string) {
  try {
    const body =
      DEMO_REPLIES[Math.floor(Math.random() * DEMO_REPLIES.length)];
    const result = await processWhatsAppWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { display_phone_number: "business" },
                contacts: [
                  { profile: { name: `Demo ${to.slice(-4)}` }, wa_id: to },
                ],
                messages: [
                  {
                    from: to,
                    id: `sim_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                    timestamp: String(Math.floor(Date.now() / 1_000)),
                    type: "text",
                    text: { body },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    if (result.messages !== 1) {
      throw new Error("Simulated webhook message was not processed");
    }
    console.log(`[demo] generated customer reply for ${to} (${templateName})`);
  } catch (err) {
    console.error("[demo-reply] error:", err);
  }
}
