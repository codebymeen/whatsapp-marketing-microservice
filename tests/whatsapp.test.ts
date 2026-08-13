import assert from "node:assert/strict";
import test from "node:test";
import {
  isRetryableWhatsAppError,
  normalizePhone,
  WhatsAppApiError,
} from "../src/lib/whatsapp";

test("normalizes international phone numbers", () => {
  assert.equal(normalizePhone("+91 98765-43210"), "919876543210");
  assert.equal(normalizePhone("0044 7911 123456"), "447911123456");
});

test("only transient Meta responses are retried", () => {
  assert.equal(
    isRetryableWhatsAppError(new WhatsAppApiError("rate limited", 429)),
    true,
  );
  assert.equal(
    isRetryableWhatsAppError(new WhatsAppApiError("upstream unavailable", 503)),
    true,
  );
  assert.equal(
    isRetryableWhatsAppError(new WhatsAppApiError("bad template", 400)),
    false,
  );
});
