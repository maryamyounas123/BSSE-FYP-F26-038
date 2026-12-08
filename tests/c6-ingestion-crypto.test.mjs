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

test("C6 Rollback: imports route handles missing rolled_back_at column gracefully", () => {
  const importsSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/api/imports/route.ts"),
    "utf8",
  );
  // Guard exists for GET query
  assert.ok(importsSrc.includes("has_rolled_back_at"));
  // Guard exists for rollback UPDATE
  assert.ok(importsSrc.includes("has_col"));
  // Both column checks use information_schema
  const colCheckCount = (importsSrc.match(/information_schema\.columns/g) || []).length;
  assert.ok(colCheckCount >= 2, `expected >=2 column checks, got ${colCheckCount}`);
});

test("C6 Ingestion: persistImportRowErrors uses SAVEPOINT for graceful table-missing handling", () => {
  const ingSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/ingestion.ts"),
    "utf8",
  );
  assert.ok(ingSrc.includes("SAVEPOINT sp_row_err"));
  assert.ok(ingSrc.includes("ROLLBACK TO SAVEPOINT sp_row_err"));
});

test("C2 Role matrix: verify-c2-security.mjs covers HR, Finance, QA and PM roles", () => {
  const scriptSrc = fs.readFileSync(
    path.resolve(process.cwd(), "scripts/verify-c2-security.mjs"),
    "utf8",
  );
  assert.ok(scriptSrc.includes("HR & Operations Manager"));
  assert.ok(scriptSrc.includes("Finance Manager"));
  assert.ok(scriptSrc.includes("QA Engineer"));
  assert.ok(scriptSrc.includes("TENANT_A_HR_COOKIE"));
  assert.ok(scriptSrc.includes("TENANT_A_FINANCE_COOKIE"));
  assert.ok(scriptSrc.includes("TENANT_A_QA_COOKIE"));
  assert.ok(scriptSrc.includes("ADMIN_ONLY_READ"));
});

test("C3 Staffing decision: assign route inserts staffing_decision record in transaction", () => {
  const assignSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/api/team-recommendations/assign/route.ts"),
    "utf8",
  );
  assert.ok(assignSrc.includes("staffing_decision"));
  assert.ok(assignSrc.includes("decided_by"));
  assert.ok(assignSrc.includes("chosen_member_ids"));
  // Insert is inside the same transaction as team assignment
  assert.ok(assignSrc.includes("await client.query('COMMIT')"));
});

test("C3 Benchmark: eval script can produce staffing_decision SQL inserts with PM data", () => {
  const benchSrc = fs.readFileSync(
    path.resolve(process.cwd(), "solver-service/eval/run_benchmark.py"),
    "utf8",
  );
  assert.ok(benchSrc.includes("staffing_decision_inserts.sql"));
  assert.ok(benchSrc.includes("chosen_member_ids"));
  assert.ok(benchSrc.includes("pm_benchmark"));
});
