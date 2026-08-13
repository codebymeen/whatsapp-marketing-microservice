import type { WhatsAppConfig } from "./settings";

export interface SendResult {
  ok: boolean;
  simulated: boolean;
  messageId: string | null;
}

export class WhatsAppApiError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly metaCode?: number,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "WhatsAppApiError";
  }
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Strip everything except digits; drop a leading "00" (intl prefix). */
export function normalizePhone(raw: string): string {
  let digits = raw.replace(/[^\d]/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  return digits;
}

/** Whether a failed send is safe to retry with backoff. */
export function isRetryableWhatsAppError(error: unknown): boolean {
  if (error instanceof WhatsAppApiError) {
    return error.httpStatus === 429 || error.httpStatus >= 500;
  }

  // fetch throws TypeError for transport failures and TimeoutError when the
  // AbortSignal timeout expires. Both are transient failures.
  return (
    error instanceof TypeError ||
    (error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError"))
  );
}

function requestTimeoutMs(): number {
  const configured = Number(process.env.WHATSAPP_REQUEST_TIMEOUT_MS);
  return Number.isFinite(configured) && configured >= 1_000
    ? configured
    : 15_000;
}

function retryAfterMs(response: Response): number | undefined {
  const value = response.headers.get("retry-after");
  if (!value) return undefined;

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;

  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

async function postMessage(
  cfg: WhatsAppConfig,
  payload: Record<string, unknown>,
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
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
    signal: AbortSignal.timeout(requestTimeoutMs()),
  });

  const json = (await response.json().catch(() => null)) as {
    error?: { message?: string; code?: number; type?: string };
    messages?: { id: string }[];
  } | null;

  if (!response.ok) {
    throw new WhatsAppApiError(
      json?.error?.message ??
        `Meta Graph API request failed (HTTP ${response.status})`,
      response.status,
      json?.error?.code,
      retryAfterMs(response),
    );
  }

  return {
    ok: true,
    simulated: false,
    messageId: json?.messages?.[0]?.id ?? null,
  };
}

/**
 * Send an approved WhatsApp template through the Meta Graph API.
 * `bodyText`, when supplied, is used as the template body's first variable.
 */
export function sendTemplateMessage(
  cfg: WhatsAppConfig,
  opts: {
    to: string;
    templateName: string;
    language: string;
    bodyText?: string | null;
  },
): Promise<SendResult> {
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

  return postMessage(cfg, {
    to: opts.to,
    type: "template",
    template,
  });
}

/** Send a free-form text reply inside WhatsApp's customer-service window. */
export function sendTextMessage(
  cfg: WhatsAppConfig,
  opts: { to: string; text: string },
): Promise<SendResult> {
  return postMessage(cfg, {
    to: opts.to,
    type: "text",
    text: { body: opts.text, preview_url: false },
  });
}
