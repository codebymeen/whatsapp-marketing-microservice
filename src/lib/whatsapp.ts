import type { WhatsAppConfig } from "./settings";

export interface SendResult {
  ok: boolean;
  simulated: boolean;
  messageId: string | null;
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Strip everything except digits; drop a leading "00" (intl prefix). */
export function normalizePhone(raw: string): string {
  let digits = raw.replace(/[^\d]/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  return digits;
}

/**
 * Sends a WhatsApp template message through the Meta Graph API
 * (WhatsApp Business Cloud API).
 *
 * When no credentials are configured the function runs in SIMULATION mode:
 * it waits a short random delay and returns a fake message id, so the whole
 * pipeline (campaign -> logs -> socket events) can be tested end-to-end.
 */
export async function sendTemplateMessage(
  cfg: WhatsAppConfig,
  opts: {
    to: string;
    templateName: string;
    language: string;
    bodyText?: string | null;
  },
): Promise<SendResult> {
  if (cfg.simulated || !cfg.token || !cfg.phoneNumberId) {
    await sleep(120 + Math.random() * 260);
    return {
      ok: true,
      simulated: true,
      messageId: `sim_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    };
  }

  const url = `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`;
  const template: Record<string, unknown> = {
    name: opts.templateName,
    language: { code: opts.language },
  };
  if (opts.bodyText) {
    template.components = [
      {
        type: "body",
        parameters: [{ type: "text", text: opts.bodyText }],
      },
    ];
  }

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: opts.to,
      type: "template",
      template,
    }),
  });

  const json = (await res.json().catch(() => null)) as {
    error?: { message?: string; code?: number; type?: string };
    messages?: { id: string }[];
  } | null;

  if (!res.ok) {
    const err = new Error(
      json?.error?.message ?? `Meta Graph API error (HTTP ${res.status})`,
    ) as Error & { metaCode?: number };
    err.metaCode = json?.error?.code;
    throw err;
  }

  return {
    ok: true,
    simulated: false,
    messageId: json?.messages?.[0]?.id ?? null,
  };
}

/** Sends a free-form text message (used for manual chat replies). */
export async function sendTextMessage(
  cfg: WhatsAppConfig,
  opts: { to: string; text: string },
): Promise<SendResult> {
  if (cfg.simulated || !cfg.token || !cfg.phoneNumberId) {
    await sleep(150 + Math.random() * 300);
    return {
      ok: true,
      simulated: true,
      messageId: `sim_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    };
  }

  const url = `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: opts.to,
      type: "text",
      text: { body: opts.text },
    }),
  });

  const json = (await res.json().catch(() => null)) as {
    error?: { message?: string; code?: number };
    messages?: { id: string }[];
  } | null;

  if (!res.ok) {
    throw new Error(
      json?.error?.message ?? `Meta Graph API error (HTTP ${res.status})`,
    );
  }

  return {
    ok: true,
    simulated: false,
    messageId: json?.messages?.[0]?.id ?? null,
  };
}
