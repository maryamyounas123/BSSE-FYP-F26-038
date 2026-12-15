const BASE = 'http://localhost:3000'
require('dotenv').config({ path: '.env' })

async function getSession() {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Origin': BASE },
    body: JSON.stringify({ email: 'e2e-admin@portfolioiq-test.local', password: 'E2ETestPassword@2026!' }),
  })
  const json = await res.json().catch(() => null)
  return (res.headers.get('set-cookie') || '').split(';')[0]
}

async function req(path, cookie, opts = {}) {
  const { method = 'GET', body } = opts
  const headers = { 'Content-Type': 'application/json', 'Origin': BASE }
  if (cookie) headers['Cookie'] = cookie
  const res = await fetch(`${BASE}${path}`, {
    method, headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  })
  let json = null
  try { json = await res.json() } catch {}
  return { status: res.status, json }
}

async function run() {
  const cookie = await getSession()
  console.log('Session obtained:', cookie ? 'YES' : 'NO')
  
  // 1. Investigate employee list failure
  const empRes = await req('/api/employees', cookie)
  console.log('\n--- /api/employees ---')
  console.log('Status:', empRes.status)
  if (empRes.json?.employees) {
    console.log('Employee count:', empRes.json.employees.length)
    console.log('Sample:', JSON.stringify(empRes.json.employees[0]))
  } else {
    console.log('Body:', JSON.stringify(empRes.json)?.slice(0, 300))
  }
  
  // 2. Cross-tenant project probe  
  console.log('\n--- Cross-tenant probes ---')
  for (const id of [999991, 999992, 999993]) {
    const r = await req(`/api/projects/${id}`, cookie)
    console.log(`GET /api/projects/${id} → status=${r.status} body=${JSON.stringify(r.json)?.slice(0,100)}`)
  }
  
  // 3. Workspace 404
  console.log('\n--- /api/workspace ---')
  const wsRes = await req('/api/workspace', cookie)
  console.log('Status:', wsRes.status)
  console.log('Body:', JSON.stringify(wsRes.json)?.slice(0, 200))
  
  // 4. Requests schema issue
  console.log('\n--- /api/requests POST ---')
  const rr = await req('/api/requests', cookie, {
    method: 'POST',
    body: {
      title: 'Test Request',
      outcome: 'Test outcome description here',
      business_value: 'High',
      urgency: 'Medium',
      budget_cap: 100000,
    },
  })
  console.log('Status:', rr.status)
  console.log('Body:', JSON.stringify(rr.json))

  // 5. imports 500
  console.log('\n--- /api/imports ---')
  const imRes = await req('/api/imports', cookie)
  console.log('Status:', imRes.status)
  console.log('Body:', JSON.stringify(imRes.json)?.slice(0, 300))
  
  // 6. try with correct workspace.manage permission
  const perms = await req('/api/me/permissions', cookie)
  console.log('\n--- /api/me/permissions ---')
  console.log('permissions:', perms.json?.permissions?.slice(0, 10))
}
run().catch(e => console.error('ERROR:', e.message))
