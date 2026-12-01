import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const CRITICAL_ROUTES = [
  "src/app/api/imports/jira/route.ts",
  "src/app/api/imports/csv/route.ts",
  "src/app/api/permissions/route.ts",
  "src/app/api/custom-roles/route.ts",
  "src/app/api/allocations/route.ts",
  "src/app/api/team-recommendations/assign/route.ts",
];

test("RBAC & Auth Guards: Critical routes enforce authorization & tenant context", () => {
  for (const relPath of CRITICAL_ROUTES) {
    const fullPath = path.resolve(process.cwd(), relPath);
    assert.ok(fs.existsSync(fullPath), `Missing route: ${relPath}`);
    const content = fs.readFileSync(fullPath, "utf8");
    const guarded =
      content.includes("authorizeApiRequest") ||
      content.includes("requirePermission") ||
      content.includes("getAuthUser");
    assert.equal(guarded, true, `Route ${relPath} lacks explicit auth/RBAC guard`);
  }
});

test("Solver Security: FastAPI solver supports X-API-Key authentication", () => {
  const mainPy = fs.readFileSync(path.resolve(process.cwd(), "solver-service/app/main.py"), "utf8");
  const clientTs = fs.readFileSync(path.resolve(process.cwd(), "src/lib/solver-client.ts"), "utf8");
  assert.ok(mainPy.includes("verify_api_key"));
  assert.ok(clientTs.includes("X-API-Key"));
});
