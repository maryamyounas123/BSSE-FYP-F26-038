/**
 * Create a test admin user for E2E testing using the signup API
 * which creates a new workspace (tenant)
 */
const BASE = 'http://localhost:3000'

async function createTestWorkspace() {
  console.log('Creating test workspace and admin user...')
  
  const res = await fetch(`${BASE}/api/auth/signup`, {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      'Origin': BASE,
    },
    body: JSON.stringify({
      companyName: 'PortfolioIQ E2E Test Corp',
      name: 'E2E Test Admin',
      email: 'e2e-admin@portfolioiq-test.local',
      password: 'E2ETestPassword@2026!',
    }),
  })
  
  const json = await res.json().catch(() => null)
  console.log(`Signup status: ${res.status}`)
  if (res.ok && json?.success) {
    console.log(`Created: tenant=${json.tenantId || json.tenant?.id}, user=${json.user?.email}`)
    return true
  } else {
    // User may already exist
    if (res.status === 409) {
      console.log('User already exists (409) — will try to login directly')
      return true
    }
    console.log('Response:', JSON.stringify(json)?.slice(0, 200))
    return false
  }
}

createTestWorkspace().then(ok => {
  process.exit(ok ? 0 : 1)
}).catch(e => {
  console.error('ERROR:', e.message)
  process.exit(1)
})
