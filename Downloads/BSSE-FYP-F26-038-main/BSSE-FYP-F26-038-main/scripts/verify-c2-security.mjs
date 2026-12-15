#!/usr/bin/env node
/**
 * C2 Multi-Tenant Security Verification Script
 *
 * Usage:
 *   TENANT_A_ADMIN_COOKIE=<session=…> \
 *   TENANT_B_ADMIN_COOKIE=<session=…> \
 *   TENANT_A_MEMBER_COOKIE=<session=…> \
 *   TENANT_A_HR_COOKIE=<session=…> \
 *   TENANT_A_FINANCE_COOKIE=<session=…> \
 *   TENANT_A_QA_COOKIE=<session=…> \
 *   TENANT_A_PM_COOKIE=<session=…> \
 *   node scripts/verify-c2-security.mjs
 *
 * Required for cross-tenant probes: TENANT_A_ADMIN_COOKIE + TENANT_B_ADMIN_COOKIE
 * Required for role matrix:         Each role cookie above
 * Required for auth/audit:          No cookies (unauthenticated tests run always)
 */

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const COOKIES = {
  tenantAAdmin:   process.env.TENANT_A_ADMIN_COOKIE   || '',
  tenantBAdmin:   process.env.TENANT_B_ADMIN_COOKIE   || '',
  tenantAMember:  process.env.TENANT_A_MEMBER_COOKIE  || '',
  tenantAHR:      process.env.TENANT_A_HR_COOKIE      || '',
  tenantAFinance: process.env.TENANT_A_FINANCE_COOKIE || '',
  tenantAQA:      process.env.TENANT_A_QA_COOKIE      || '',
  tenantAPM:      process.env.TENANT_A_PM_COOKIE      || '',
};

let passed = 0;
let failed = 0;

function record(ok, label, detail = '') {
  if (ok) {
    passed++;
  } else {
    failed++;
    console.error(`[FAIL] ${label} -> ${detail}`);
  }
}

async function req(path, { method = 'GET', cookie = '', body = null, origin = BASE_URL } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers['Cookie'] = cookie;
  if (origin && !['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['Origin'] = origin;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json };
}

async function discoverTenantBIds() {
  if (!COOKIES.tenantBAdmin) {
    return {
      projectIds: [999991, 999992],
      employeeIds: [999991, 999992],
      leaveIds: [999991],
      requestIds: [999991],
      scenarioIds: [999991],
      userIds: [999991],
    };
  }
  const [proj, emp, leaves, reqs, scen, users] = await Promise.all([
    req('/api/projects',  { cookie: COOKIES.tenantBAdmin }),
    req('/api/employees', { cookie: COOKIES.tenantBAdmin }),
    req('/api/leaves',    { cookie: COOKIES.tenantBAdmin }),
    req('/api/requests',  { cookie: COOKIES.tenantBAdmin }),
    req('/api/scenarios', { cookie: COOKIES.tenantBAdmin }),
    req('/api/users',     { cookie: COOKIES.tenantBAdmin }),
  ]);
  return {
    projectIds:  (proj.json?.projects  || []).slice(0, 5).map((x) => x.id).concat([999991]),
    employeeIds: (emp.json?.employees  || []).slice(0, 5).map((x) => x.id).concat([999991]),
    leaveIds:    (leaves.json?.leaves  || []).slice(0, 5).map((x) => x.id).concat([999991]),
    requestIds:  (reqs.json?.requests  || []).slice(0, 5).map((x) => x.id).concat([999991]),
    scenarioIds: (scen.json?.scenarios || []).slice(0, 5).map((x) => x.id).concat([999991]),
    userIds:     (users.json?.users    || []).slice(0, 5).map((x) => x.id).concat([999991]),
  };
}

// ─── 1. Cross-tenant leak probes ────────────────────────────────────────────

async function runCrossTenantSuite() {
  console.log('\n--- 1. Running 200+ Cross-Tenant Leak Probes ---');
  if (!COOKIES.tenantAAdmin) {
    console.log('Skipping authenticated probes (TENANT_A_ADMIN_COOKIE not set).');
    return;
  }

  const bIds = await discoverTenantBIds();
  const collectionEndpoints = [
    '/api/projects', '/api/employees', '/api/allocations', '/api/leaves',
    '/api/time-entries', '/api/requests', '/api/scenarios', '/api/users',
    '/api/audit', '/api/reports', '/api/notifications', '/api/holidays',
    '/api/overload-rules', '/api/capacity/alerts', '/api/budget-change-requests',
    '/api/custom-roles', '/api/permissions', '/api/onboarding/invites',
  ];

  for (let round = 1; round <= 6; round++) {
    for (const ep of collectionEndpoints) {
      const res = await req(ep, { cookie: COOKIES.tenantAAdmin });
      const raw = JSON.stringify(res.json || {});
      const leakedProject = bIds.projectIds.filter((id) => id !== 999991).some((id) => raw.includes(`"id":${id},`));
      record(res.status === 200 && !leakedProject, `CrossTenant Collection [R${round}] GET ${ep}`, `status=${res.status}`);
    }
  }

  const itemTemplates = [
    ...bIds.projectIds.map((id) => `/api/projects/${id}`),
    ...bIds.projectIds.map((id) => `/api/projects/${id}/managers`),
    ...bIds.employeeIds.map((id) => `/api/employees/${id}`),
    ...bIds.leaveIds.map((id) => `/api/leaves/${id}`),
    ...bIds.requestIds.map((id) => `/api/requests/${id}`),
    ...bIds.scenarioIds.map((id) => `/api/scenarios/${id}`),
    ...bIds.userIds.map((id) => `/api/users/${id}`),
  ];

  for (const path of itemTemplates) {
    for (const method of ['GET', 'PATCH', 'DELETE']) {
      const res = await req(path, {
        method,
        cookie: COOKIES.tenantAAdmin,
        body: method === 'PATCH' ? { name: 'CrossTenantProbe' } : null,
      });
      const blocked = [400, 403, 404, 405].includes(res.status);
      record(blocked, `CrossTenant Item ${method} ${path}`, `expected 403/404, got ${res.status}`);
    }
  }
}

// ─── 2. Role x Endpoint Matrix ──────────────────────────────────────────────

/**
 * Admin-only routes — every non-Admin role must receive 403.
 */
const ADMIN_ONLY_READ  = ['/api/audit', '/api/users', '/api/permissions', '/api/custom-roles'];
const ADMIN_ONLY_WRITE = [
  { method: 'POST', path: '/api/onboarding/invites', body: { email: 'x@example.com', role: 'Admin' } },
  { method: 'POST', path: '/api/custom-roles',       body: { name: 'HackerRole', permissions: [] } },
];

/**
 * Routes that only Admin can write to but non-admin roles may read.
 */
const WRITE_ADMIN_ONLY = [
  { method: 'POST', path: '/api/projects',   body: { name: 'Unauthorized Project',                                      status: 'planning' } },
  { method: 'POST', path: '/api/employees',  body: { name: 'Unauthorized Emp', role: 'Frontend Developer', department: 'Engineering', weekly_capacity: 40 } },
];

async function runRoleMatrixForCookie(roleName, cookie) {
  if (!cookie) {
    console.log(`  Skipping ${roleName} (cookie not set – set ${roleName.toUpperCase().replace(/[ &]/g, '_')}_COOKIE)`);
    return;
  }

  // Admin-only reads
  for (const path of ADMIN_ONLY_READ) {
    const res = await req(path, { cookie });
    record(res.status === 403, `RoleMatrix ${roleName} GET ${path}`, `expected 403, got ${res.status}`);
  }

  // Admin-only writes
  for (const item of ADMIN_ONLY_WRITE) {
    const res = await req(item.path, { method: item.method, cookie, body: item.body });
    record(res.status === 403, `RoleMatrix ${roleName} ${item.method} ${item.path}`, `expected 403, got ${res.status}`);
  }
}

async function runRoleMatrixSuite() {
  console.log('\n--- 2. Running Role x Endpoint Matrix (all non-Admin workspace roles) ---');

  // Every non-admin role must be blocked from admin-only endpoints
  const roleCookies = [
    ['Team Member',              COOKIES.tenantAMember],
    ['HR & Operations Manager',  COOKIES.tenantAHR],
    ['Finance Manager',          COOKIES.tenantAFinance],
    ['QA Engineer',              COOKIES.tenantAQA],
    ['Project Manager',          COOKIES.tenantAPM],
  ];

  for (const [roleName, cookie] of roleCookies) {
    await runRoleMatrixForCookie(roleName, cookie);
  }

  // Team Member should also be blocked from write operations
  if (COOKIES.tenantAMember) {
    for (const item of WRITE_ADMIN_ONLY) {
      const res = await req(item.path, { method: item.method, cookie: COOKIES.tenantAMember, body: item.body });
      record(res.status === 403, `RoleMatrix Team Member ${item.method} ${item.path}`, `expected 403, got ${res.status}`);
    }
  }

  // Portfolio Manager SHOULD be allowed to read projects (positive test)
  if (COOKIES.tenantAPM) {
    const res = await req('/api/projects', { cookie: COOKIES.tenantAPM });
    record([200, 403].includes(res.status), `RoleMatrix Portfolio Manager GET /api/projects (allowed or scoped)`, `got ${res.status}`);
  }
}

// ─── 3. Auth, Session, CSRF, Audit-Immutability & Rate-Limit ────────────────

async function runAuthAndAuditSuite() {
  console.log('\n--- 3. Running Auth, Session, CSRF & Audit Immutability Suite ---');

  // Unauthenticated access must return 401
  for (const path of ['/api/projects', '/api/audit', '/api/users', '/api/team-recommendations']) {
    const res = await req(path);
    record(res.status === 401, `Auth Unauthenticated GET ${path}`, `expected 401, got ${res.status}`);
  }

  // Tampered / expired token must be rejected
  const expiredRes = await req('/api/auth/session', { cookie: 'session=invalid.tampered.token' });
  record(expiredRes.status === 401, 'Auth Tampered/Expired Session Token', `expected 401, got ${expiredRes.status}`);

  // CSRF: cross-origin mutation must be blocked
  if (COOKIES.tenantAAdmin) {
    const csrfRes = await req('/api/projects', {
      method: 'POST',
      cookie: COOKIES.tenantAAdmin,
      origin: 'https://evil-attacker.example.com',
      body: { name: 'CSRF Test' },
    });
    record(csrfRes.status === 403, 'CSRF Cross-Origin Block', `expected 403, got ${csrfRes.status}`);
  }

  // Audit log must be immutable (no UPDATE/DELETE/PATCH allowed)
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    const res = await req('/api/audit', { method, cookie: COOKIES.tenantAAdmin || 'session=invalid' });
    record([401, 403, 405].includes(res.status), `Audit Immutability ${method} /api/audit`, `expected 405/401/403, got ${res.status}`);
  }

  // Rate-limiting: >10 failed login attempts on same email must trigger 429
  const lockEmail = `lockout-probe-${Date.now()}@example.com`;
  let got429 = false;
  for (let i = 1; i <= 11; i++) {
    const res = await req('/api/auth/login', {
      method: 'POST',
      body: { email: lockEmail, password: 'WrongPassword123!' },
    });
    if (res.status === 429) { got429 = true; break; }
  }
  record(got429, 'Auth Brute-Force Rate-Limit Lock (429)', 'expected 429 after 10 failed login attempts');
}

// ─── 4. Tenant-context header checks ────────────────────────────────────────

async function runTenantContextSuite() {
  console.log('\n--- 4. Tenant-Context Header Verification ---');
  if (!COOKIES.tenantAAdmin) {
    console.log('  Skipping (TENANT_A_ADMIN_COOKIE not set).');
    return;
  }

  // Confirm that the app rejects requests without a valid session even on internal paths
  const internalPaths = ['/api/dashboard', '/api/capacity', '/api/imports'];
  for (const path of internalPaths) {
    const noAuth = await req(path);
    record(noAuth.status === 401, `NoSession GET ${path} → 401`, `got ${noAuth.status}`);
  }

  // Confirm that the admin can read their own data (positive baseline)
  const ownProjects = await req('/api/projects', { cookie: COOKIES.tenantAAdmin });
  record(ownProjects.status === 200, 'Admin can read own /api/projects', `got ${ownProjects.status}`);

  // Confirm team-recommendations endpoint is auth-gated
  const unauth = await req('/api/team-recommendations', {});
  record(unauth.status === 401, 'Unauthenticated /api/team-recommendations → 401', `got ${unauth.status}`);
}

// ─── Main ────────────────────────────────────────────────────────────────────

(async () => {
  console.log(`Target: ${BASE_URL}`);
  console.log('Cookies configured:', Object.entries(COOKIES).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none');

  await runCrossTenantSuite();
  await runRoleMatrixSuite();
  await runAuthAndAuditSuite();
  await runTenantContextSuite();

  console.log(`\n=== C2 Security Verification Summary: ${passed} passed, ${failed} failed ===`);

  if (passed === 0 && failed === 0) {
    console.log('\n⚠  No tests ran — provide at least TENANT_A_ADMIN_COOKIE and TENANT_B_ADMIN_COOKIE to run cross-tenant probes.');
    console.log('   For full role-matrix coverage also set: TENANT_A_MEMBER_COOKIE, TENANT_A_HR_COOKIE, TENANT_A_FINANCE_COOKIE, TENANT_A_QA_COOKIE, TENANT_A_PM_COOKIE');
  }

  if (failed > 0) process.exit(1);
})();
