/**
 * WhatsApp Campaign Hub — Express backend (Node.js).
 *
 * Single server that provides:
 *   • POST /webhook/whatsapp        — Meta webhook (verify + incoming + statuses)
 *   • POST /campaign/send           — bulk template sender (max 50, rate-limited)
 *   • REST API for dashboard/chat   — /api/*
 *   • Socket.IO realtime events     — /api/socket
 *   • Static hosting of the built React app (dist/) in production
 *
 * Dev:  npm run dev    → API on :3001, Vite React app on :5173 (proxied)
 * Prod: npm run build && npm start  → everything on one port (default 3000)
 */
import "dotenv/config";
import { createServer } from "node:http";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { campaigns, contacts, incomingMessages, messageLogs } from "@/db/schema";
import { enqueueCampaign, rateLimitMs } from "@/lib/campaign-runner";
import { listConversations } from "@/lib/conversations";
import { getWhatsAppConfig, saveSettings } from "@/lib/settings";
import { attachSocketServer, getSocketServer } from "@/lib/socket-server";
import { serializeCampaign, serializeLog } from "@/lib/types";
import { normalizePhone, sendTextMessage } from "@/lib/whatsapp";
import { verifyMetaSignature } from "@/server/meta-signature";
import { processWhatsAppWebhook } from "@/server/webhook";
import { asc, desc, eq } from "drizzle-orm";

const isProd = process.env.NODE_ENV === "production";
const hostname = process.env.HOSTNAME ?? "0.0.0.0";
const port = Number(process.env.PORT ?? (isProd ? 3000 : 3001));
const MAX_NUMBERS = 50;

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

async function start() {
  const app = express();
  const httpServer = createServer(app);

  // Socket.IO must be attached before the first client connects.
  attachSocketServer(httpServer);

  app.disable("x-powered-by");
  app.use(
    express.json({
      limit: "2mb",
      // Capture the raw body so the webhook can verify X-Hub-Signature-256.
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = Buffer.from(buf);
      },
    }),
  );

  /* ------------------------------------------------------------ */
  /* Health                                                        */
  /* ------------------------------------------------------------ */
  app.get("/api/health", async (_req, res) => {
    try {
      await db.execute(sql`select 1`);
      res.json({ ok: true, socket: getSocketServer() ? "attached" : "off" });
    } catch {
      res.status(500).json({ ok: false });
    }
  });

  /* ------------------------------------------------------------ */
  /* Meta webhook                                                  */
  /* ------------------------------------------------------------ */
  app.get("/webhook/whatsapp", async (req, res) => {
    const cfg = await getWhatsAppConfig();
    const mode = String(req.query["hub.mode"] ?? "");
    const token = String(req.query["hub.verify_token"] ?? "");
    const challenge = String(req.query["hub.challenge"] ?? "");

    if (
      mode === "subscribe" &&
      token &&
      challenge &&
      token === cfg.verifyToken
    ) {
      console.log("[webhook] verification succeeded");
      res.status(200).send(challenge);
      return;
    }

    console.warn("[webhook] verification failed");
    res.status(403).send("Verification failed");
  });

  app.post("/webhook/whatsapp", async (req, res) => {
    const cfg = await getWhatsAppConfig();
    const rawBody = (req as RawBodyRequest).rawBody;

    if (!rawBody) {
      res.status(400).json({ success: false, error: "Request body is required" });
      return;
    }

    // Meta signs the exact request bytes with the app secret. Signature
    // validation is mandatory whenever a secret is configured. A live API
    // configuration without an app secret fails closed instead of accepting
    // unauthenticated webhook traffic.
    if (cfg.appSecret) {
      const valid = verifyMetaSignature(
        rawBody,
        req.get("x-hub-signature-256"),
        cfg.appSecret,
      );
      if (!valid) {
        res.status(401).json({ success: false, error: "Invalid webhook signature" });
        return;
      }
    } else if (!cfg.simulated) {
      res.status(503).json({
        success: false,
        error: "WHATSAPP_APP_SECRET is required for live webhooks",
      });
      return;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      res.status(400).json({ success: false, error: "Invalid JSON body" });
      return;
    }

    if (
      !payload ||
      typeof payload !== "object" ||
      (payload as { object?: unknown }).object !== "whatsapp_business_account"
    ) {
      res.status(400).json({
        success: false,
        error: "Expected a WhatsApp Business Account webhook payload",
      });
      return;
    }

    try {
      const processed = await processWhatsAppWebhook(payload);
      res.json({ success: true, processed });
    } catch (err) {
      console.error("[webhook] processing error:", err);
      res.status(500).json({ success: false, error: "Webhook processing failed" });
    }
  });

  /* ------------------------------------------------------------ */
  /* Bulk campaign sender                                          */
  /* ------------------------------------------------------------ */
  app.post("/campaign/send", async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!Array.isArray(body.phoneNumbers)) {
      res.status(400).json({
        success: false,
        error: "phoneNumbers must be an array",
      });
      return;
    }

    if (
      body.phoneNumbers.length === 0 ||
      body.phoneNumbers.length > MAX_NUMBERS
    ) {
      res.status(400).json({
        success: false,
        error: `phoneNumbers must contain between 1 and ${MAX_NUMBERS} entries`,
      });
      return;
    }

    const numbers = body.phoneNumbers.map((number) =>
      normalizePhone(String(number)),
    );
    if (numbers.some((number) => number.length < 6 || number.length > 15)) {
      res.status(400).json({
        success: false,
        error:
          "Every phone number must contain 6–15 digits including its country code",
      });
      return;
    }
    const unique = [...new Set(numbers)];

    const templateName = String(body.templateName ?? "").trim();
    if (!/^[a-z0-9_]{1,255}$/.test(templateName)) {
      res.status(400).json({
        success: false,
        error:
          "templateName is required and may contain lowercase letters, numbers, and underscores only",
      });
      return;
    }

    const language = String(body.language ?? "en_US").trim();
    if (!/^[a-z]{2,3}_[A-Z]{2}$/.test(language)) {
      res.status(400).json({
        success: false,
        error: "language must be a locale such as en_US",
      });
      return;
    }

    const cfg = await getWhatsAppConfig(true);
    const bodyText = body.bodyText
      ? String(body.bodyText).trim().slice(0, 4_096)
      : null;
    const demoReplies = body.demoReplies !== false;
    const requestedName = String(body.name ?? "").trim();
    const name = (requestedName || `Campaign · ${templateName}`).slice(0, 255);
    const mode = cfg.simulated ? "simulated" : "live";

    // Campaign, contacts, and queued logs are created atomically. A failed DB
    // write cannot leave a half-created campaign behind.
    const campaignId = await db.transaction(async (tx) => {
      const insertedIds = await tx
        .insert(campaigns)
        .values({
          name,
          templateName,
          bodyText,
          language,
          mode,
          demoReplies,
          total: unique.length,
          status: "queued",
        })
        .$returningId();
      const id = insertedIds[0]?.id;
      if (!id) throw new Error("MySQL did not return the campaign id");

      for (const phone of unique) {
        await tx
          .insert(contacts)
          .values({ phone, status: "active" })
          .onDuplicateKeyUpdate({ set: { status: "active" } });

        const contact = (
          await tx
            .select()
            .from(contacts)
            .where(eq(contacts.phone, phone))
            .limit(1)
        )[0];
        if (!contact) throw new Error(`Contact ${phone} could not be loaded`);

        await tx.insert(messageLogs).values({
          campaignId: id,
          contactId: contact.id,
          kind: "template",
          to: phone,
          templateName,
          body: bodyText,
          status: "queued",
        });
      }

      return id;
    });

    // The process-wide queue ensures campaign requests do not create parallel
    // loops that bypass the configured rate limit.
    enqueueCampaign(campaignId);

    console.log(
      `[campaign] #${campaignId} "${name}" queued ${unique.length} messages (mode=${mode})`,
    );

    res.status(202).json({
      success: true,
      campaignId,
      total: unique.length,
      mode,
      simulated: cfg.simulated,
      rateLimitMs: rateLimitMs(),
      message: cfg.simulated
        ? "No WhatsApp credentials configured — campaign queued in simulation mode."
        : "Campaign queued. Messages are sent sequentially with rate limiting.",
    });
  });

  /* ------------------------------------------------------------ */
  /* Dashboard / chat REST API                                     */
  /* ------------------------------------------------------------ */
  app.get("/api/campaigns", async (_req, res) => {
    try {
      const rows = await db
        .select()
        .from(campaigns)
        .orderBy(desc(campaigns.id))
        .limit(50);
      res.json({ campaigns: rows.map(serializeCampaign) });
    } catch (err) {
      console.error("[api] campaigns:", err);
      res.status(500).json({ campaigns: [] });
    }
  });

  app.get("/api/campaigns/:id/logs", async (req, res) => {
    const campaignId = Number(req.params.id);
    if (!Number.isFinite(campaignId)) {
      res.status(400).json({ success: false, error: "Invalid campaign id" });
      return;
    }
    const rows = await db
      .select()
      .from(messageLogs)
      .where(eq(messageLogs.campaignId, campaignId))
      .orderBy(asc(messageLogs.id))
      .limit(500);
    res.json({ logs: rows.map(serializeLog) });
  });

  app.get("/api/conversations", async (_req, res) => {
    try {
      res.json({ conversations: await listConversations() });
    } catch (err) {
      console.error("[api] conversations:", err);
      res.status(500).json({ conversations: [] });
    }
  });

  app.get("/api/conversations/:phone/messages", async (req, res) => {
    const number = req.params.phone;

    const [incoming, outgoing] = await Promise.all([
      db
        .select()
        .from(incomingMessages)
        .where(eq(incomingMessages.from, number))
        .orderBy(asc(incomingMessages.id))
        .limit(300),
      db
        .select()
        .from(messageLogs)
        .where(eq(messageLogs.to, number))
        .orderBy(asc(messageLogs.id))
        .limit(300),
    ]);

    type InRow = (typeof incoming)[number];
    type OutRow = (typeof outgoing)[number];
    const iso = (d: Date | string | null | undefined): string =>
      d instanceof Date ? d.toISOString() : d ?? "";

    // Merge inbound replies + outbound sends into one thread.
    const items = [
      ...incoming.map((m: InRow) => ({
        id: `in-${m.id}`,
        direction: "in" as const,
        body: m.body ?? `[${m.type}]`,
        type: m.type,
        status: "received",
        timestamp: iso(m.timestamp) || m.createdAt.toISOString(),
      })),
      ...outgoing.map((m: OutRow) => ({
        id: `out-${m.id}`,
        direction: "out" as const,
        body:
          m.kind === "text"
            ? m.body ?? ""
            : m.body
              ? `📩 ${m.templateName}: ${m.body}`
              : `📩 ${m.templateName}`,
        type: m.kind,
        status: m.status,
        timestamp: iso(m.sentAt) || iso(m.createdAt),
      })),
    ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    res.json({ phone: number, messages: items });
  });

  app.post("/api/conversations/:phone/read", async (req, res) => {
    await db
      .update(contacts)
      .set({ unreadCount: 0 })
      .where(eq(contacts.phone, req.params.phone));
    res.json({ success: true });
  });

  app.post("/api/messages/send-text", async (req, res) => {
    const body = (req.body ?? {}) as { to?: string; text?: string };
    const to = normalizePhone(String(body?.to ?? ""));
    const text = String(body?.text ?? "").trim();

    if (to.length < 6 || to.length > 15 || !text) {
      res.status(400).json({
        success: false,
        error: "A valid `to` number and non-empty `text` are required",
      });
      return;
    }
    if (text.length > 4_096) {
      res.status(400).json({ success: false, error: "text is too long" });
      return;
    }

    const cfg = await getWhatsAppConfig(true);

    await db
      .insert(contacts)
      .values({ phone: to, status: "active" })
      .onDuplicateKeyUpdate({
        set: { status: "active", lastMessageAt: new Date() },
      });
    const contact = (
      await db
        .select()
        .from(contacts)
        .where(eq(contacts.phone, to))
        .limit(1)
    )[0];
    if (!contact) throw new Error(`Contact ${to} could not be loaded`);

    let logValues: typeof messageLogs.$inferInsert;
    try {
      const result = await sendTextMessage(cfg, { to, text });
      logValues = {
        campaignId: null,
        contactId: contact.id,
        kind: "text",
        to,
        templateName: "manual_reply",
        body: text,
        status: result.simulated ? "simulated" : "sent",
        metaMessageId: result.messageId,
        sentAt: new Date(),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logValues = {
        campaignId: null,
        contactId: contact.id,
        kind: "text",
        to,
        templateName: "manual_reply",
        body: text,
        status: "failed",
        error: message,
      };
    }

    const insertedIds = await db
      .insert(messageLogs)
      .values(logValues)
      .$returningId();
    const logId = insertedIds[0]?.id;
    if (!logId) throw new Error("MySQL did not return the message log id");
    const log = (
      await db
        .select()
        .from(messageLogs)
        .where(eq(messageLogs.id, logId))
        .limit(1)
    )[0];
    if (!log) throw new Error("Inserted message log could not be loaded");

    const serialized = serializeLog(log);
    res.json({ success: true, log: serialized });
  });

  /* ------------------------------------------------------------ */
  /* Settings (WhatsApp credentials)                               */
  /* ------------------------------------------------------------ */
  app.get("/api/settings", async (_req, res) => {
    const cfg = await getWhatsAppConfig(true);
    res.json({
      hasToken: Boolean(cfg.token),
      hasPhoneNumberId: Boolean(cfg.phoneNumberId),
      hasAppSecret: Boolean(cfg.appSecret),
      verifyToken: cfg.verifyToken,
      apiVersion: cfg.apiVersion,
      simulated: cfg.simulated,
      tokenSource:
        process.env.WHATSAPP_TOKEN || process.env.WHATSAPP_PHONE_NUMBER_ID
          ? "env"
          : "database",
    });
  });

  app.post("/api/settings", async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const allowedKeys = [
      "whatsapp_token",
      "whatsapp_phone_number_id",
      "whatsapp_verify_token",
      "whatsapp_app_secret",
    ];

    const values: Record<string, string> = {};
    for (const key of allowedKeys) {
      if (typeof body[key] === "string") values[key] = body[key] as string;
    }

    const verifyToken = values.whatsapp_verify_token?.trim();
    if (verifyToken !== undefined && verifyToken.length < 12) {
      res.status(400).json({
        success: false,
        error: "Webhook verify token must be at least 12 characters",
      });
      return;
    }
    const phoneNumberId = values.whatsapp_phone_number_id?.trim();
    if (phoneNumberId && !/^\d{5,32}$/.test(phoneNumberId)) {
      res.status(400).json({
        success: false,
        error: "WhatsApp phone number ID must contain digits only",
      });
      return;
    }
    if (
      (values.whatsapp_token?.length ?? 0) > 16_384 ||
      (values.whatsapp_app_secret?.length ?? 0) > 1_024
    ) {
      res.status(400).json({ success: false, error: "Credential is too long" });
      return;
    }

    await saveSettings(values);

    const cfg = await getWhatsAppConfig(true);
    res.json({
      success: true,
      hasToken: Boolean(cfg.token),
      hasPhoneNumberId: Boolean(cfg.phoneNumberId),
      hasAppSecret: Boolean(cfg.appSecret),
      verifyToken: cfg.verifyToken,
      apiVersion: cfg.apiVersion,
      simulated: cfg.simulated,
    });
  });

  /* ------------------------------------------------------------ */
  /* Static React app (production only — Vite serves it in dev)    */
  /* ------------------------------------------------------------ */
  if (isProd) {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));

    // SPA fallback: any non-API GET returns the React app.
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (
        req.method === "GET" &&
        !req.path.startsWith("/api") &&
        !req.path.startsWith("/webhook") &&
        !req.path.startsWith("/socket.io")
      ) {
        res.sendFile(path.join(distDir, "index.html"));
        return;
      }
      next();
    });
  }

  /* ------------------------------------------------------------ */
  /* Error boundary                                                */
  /* ------------------------------------------------------------ */
  app.use(
    (err: Error, _req: Request, res: Response, _next: NextFunction) => {
      console.error("[server] unhandled error:", err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: "Internal server error" });
      }
    },
  );

  httpServer.listen(port, hostname, () => {
    console.log(
      `[server] WhatsApp Campaign Hub (Express + Socket.IO) ready at http://${hostname}:${port} ${isProd ? "(production)" : "(development)"}`,
    );
  });

  const shutdown = () => {
    console.log("[server] shutting down…");
    const io = getSocketServer();
    if (io) io.close();
    httpServer.close(() => process.exit(0));
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

start().catch((err) => {
  console.error("[server] failed to start:", err);
  process.exit(1);
});
