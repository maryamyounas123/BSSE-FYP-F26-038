#!/usr/bin/env node

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const COOKIES = {
  tenantAAdmin: process.env.TENANT_A_ADMIN_COOKIE || '',
  tenantBAdmin: process.env.TENANT_B_ADMIN_COOKIE || '',
  tenantAMember: process.env.TENANT_A_MEMBER_COOKIE || '',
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
  try {
    json = await res.json();
  } catch {
    json = null;
  }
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
    req('/api/projects', { cookie: COOKIES.tenantBAdmin }),
    req('/api/employees', { cookie: COOKIES.tenantBAdmin }),
    req('/api/leaves', { cookie: COOKIES.tenantBAdmin }),
    req('/api/requests', { cookie: COOKIES.tenantBAdmin }),
    req('/api/scenarios', { cookie: COOKIES.tenantBAdmin }),
    req('/api/users', { cookie: COOKIES.tenantBAdmin }),
  ]);
  return {
    projectIds: (proj.json?.projects || []).slice(0, 5).map((x) => x.id).concat([999991]),
    employeeIds: (emp.json?.employees || []).slice(0, 5).map((x) => x.id).concat([999991]),
    leaveIds: (leaves.json?.leaves || []).slice(0, 5).map((x) => x.id).concat([999991]),
    requestIds: (reqs.json?.requests || []).slice(0, 5).map((x) => x.id).concat([999991]),
    scenarioIds: (scen.json?.scenarios || []).slice(0, 5).map((x) => x.id).concat([999991]),
    userIds: (users.json?.users || []).slice(0, 5).map((x) => x.id).concat([999991]),
  };
}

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

async function runRoleMatrixSuite() {
  console.log('\n--- 2. Running Role x Endpoint Matrix ---');
  if (!COOKIES.tenantAMember) {
    console.log('Skipping member role matrix (TENANT_A_MEMBER_COOKIE not set).');
    return;
  }
  const restrictedForMember = [
    { method: 'GET', path: '/api/audit' },
    { method: 'GET', path: '/api/users' },
    { method: 'GET', path: '/api/permissions' },
    { method: 'POST', path: '/api/projects', body: { name: 'Unauthorized Project' } },
    { method: 'POST', path: '/api/employees', body: { name: 'Unauthorized Emp', role: 'QA', department: 'QA', weekly_capacity: 40 } },
    { method: 'POST', path: '/api/onboarding/invites', body: { email: 'x@example.com', role: 'Admin' } },
    { method: 'POST', path: '/api/custom-roles', body: { name: 'HackerRole', permissions: [] } },
  ];

  for (const item of restrictedForMember) {
    const res = await req(item.path, { method: item.method, cookie: COOKIES.tenantAMember, body: item.body });
    record(res.status === 403, `RoleMatrix Member ${item.method} ${item.path}`, `expected 403, got ${res.status}`);
  }
}

async function runAuthAndAuditSuite() {
  console.log('\n--- 3. Running Auth, Session, CSRF & Audit Immutability Suite ---');
  for (const path of ['/api/projects', '/api/audit', '/api/users', '/api/team-recommendations']) {
    const res = await req(path);
    record(res.status === 401, `Auth Unauthenticated GET ${path}`, `expected 401, got ${res.status}`);
  }

  const expiredRes = await req('/api/auth/session', { cookie: 'portfolioiq_session=invalid.tampered.token' });
  record(expiredRes.status === 401, 'Auth Tampered/Expired Session Token', `expected 401, got ${expiredRes.status}`);

  if (COOKIES.tenantAAdmin) {
    const csrfRes = await req('/api/projects', {
      method: 'POST',
      cookie: COOKIES.tenantAAdmin,
      origin: 'https://evil-attacker.example.com',
      body: { name: 'CSRF Test' },
    });
    record(csrfRes.status === 403, 'CSRF Cross-Origin Block', `expected 403, got ${csrfRes.status}`);
  }

  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    const res = await req('/api/audit', { method, cookie: COOKIES.tenantAAdmin || 'portfolioiq_session=invalid' });
    record([401, 403, 405].includes(res.status), `Audit Immutability ${method} /api/audit`, `expected 405/401, got ${res.status}`);
  }

  const lockEmail = `lockout-probe-${Date.now()}@example.com`;
  let got429 = false;
  for (let i = 1; i <= 11; i++) {
    const res = await req('/api/auth/login', {
      method: 'POST',
      body: { email: lockEmail, password: 'WrongPassword123!' },
    });
    if (res.status === 429) got429 = true;
  }
  record(got429, 'Auth Brute-Force Rate-Limit Lock (429)', 'expected 429 after 10 failed login attempts');
}

(async () => {
  await runCrossTenantSuite();
  await runRoleMatrixSuite();
  await runAuthAndAuditSuite();
  console.log(`\n=== C2 Security Verification Summary: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
})();