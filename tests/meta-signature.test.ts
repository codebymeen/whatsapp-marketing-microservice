import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { verifyMetaSignature } from "../src/server/meta-signature";

const secret = "test-app-secret";
const body = Buffer.from('{"object":"whatsapp_business_account"}');
const signature = `sha256=${crypto
  .createHmac("sha256", secret)
  .update(body)
  .digest("hex")}`;

test("accepts a valid Meta SHA-256 signature", () => {
  assert.equal(verifyMetaSignature(body, signature, secret), true);
});

test("rejects changed request bytes", () => {
  assert.equal(
    verifyMetaSignature(Buffer.from(`${body.toString()} `), signature, secret),
    false,
  );
});

test("rejects missing and malformed signatures", () => {
  assert.equal(verifyMetaSignature(body, undefined, secret), false);
  assert.equal(verifyMetaSignature(body, "sha256=xyz", secret), false);
  assert.equal(
    verifyMetaSignature(body, signature.replace("sha256=", "sha1="), secret),
    false,
  );
});
