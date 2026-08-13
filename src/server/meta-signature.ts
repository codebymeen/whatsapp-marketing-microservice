import crypto from "node:crypto";

/**
 * Verify Meta's X-Hub-Signature-256 against the exact bytes received.
 * Malformed values are rejected before timingSafeEqual is called.
 */
export function verifyMetaSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  const match = /^sha256=([a-f0-9]{64})$/i.exec(signatureHeader?.trim() ?? "");
  if (!match) return false;

  const provided = Buffer.from(match[1], "hex");
  const expected = crypto
    .createHmac("sha256", appSecret)
    .update(rawBody)
    .digest();

  return (
    provided.length === expected.length &&
    crypto.timingSafeEqual(provided, expected)
  );
}
