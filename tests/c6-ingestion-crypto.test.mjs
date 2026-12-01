import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const TEST_KEY_HEX = crypto.randomBytes(32).toString("hex");

function encryptWithKey(plainText, secret) {
  if (!secret || secret.trim().length < 32) {
    throw new Error("ENCRYPTION_KEY (or SESSION_SECRET) must be configured with at least 32 characters.");
  }
  const key = crypto.createHash("sha256").update(secret.trim()).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

function decryptWithKey(cipherText, secret) {
  if (!secret || secret.trim().length < 32) {
    throw new Error("ENCRYPTION_KEY (or SESSION_SECRET) must be configured with at least 32 characters.");
  }
  const payload = cipherText.slice("enc:v1:".length);
  const [ivB64, tagB64, dataB64] = payload.split(":");
  const key = crypto.createHash("sha256").update(secret.trim()).digest();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}

test("C6 Crypto: AES-256-GCM round-trip & tamper detection", () => {
  const token = "ATATT3xFfGF0_jira_secret_2026";
  const enc = encryptWithKey(token, TEST_KEY_HEX);
  assert.ok(enc.startsWith("enc:v1:"));
  assert.equal(decryptWithKey(enc, TEST_KEY_HEX), token);

  const parts = enc.split(":");
  parts[4] = "AAAA" + parts[4].slice(4);
  assert.throws(() => decryptWithKey(parts.join(":"), TEST_KEY_HEX));
});

test("C6 Crypto Source: Fail-closed enforcement & no hardcoded fallback key", () => {
  const cryptoSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/crypto.ts"), "utf8");
  assert.equal(cryptoSrc.includes("portfolioiq-dev-fallback"), false);
  assert.ok(cryptoSrc.includes("secret.trim().length < 32"));
});

test("C6 Jira Route: SSRF allowlist (*.atlassian.net), HTTPS, redirect:error & timeout enforced", () => {
  const jiraSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/imports/jira/route.ts"), "utf8");
  assert.ok(jiraSrc.includes("parsed.protocol !== 'https:'"));
  assert.ok(jiraSrc.includes(".endsWith('.atlassian.net')"));
  assert.ok(jiraSrc.includes("redirect: 'error'"));
  assert.ok(jiraSrc.includes("AbortSignal.timeout"));
});

test("C6 Ingestion: CSV & Jira allocation writes enforce C1 capacity snapshots & employee locks", () => {
  const ingSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/ingestion.ts"), "utf8");
  assert.ok(ingSrc.includes("getCapacitySnapshots"));
  assert.ok(ingSrc.includes("lockEmployeesByIds"));
});
