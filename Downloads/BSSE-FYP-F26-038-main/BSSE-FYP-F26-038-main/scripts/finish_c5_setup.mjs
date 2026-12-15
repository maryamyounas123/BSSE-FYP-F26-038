import fs from 'node:fs'

// Fix 1: dashboard/route.ts healthCounts
const dashFile = 'src/app/api/dashboard/route.ts'
if (fs.existsSync(dashFile)) {
  let d = fs.readFileSync(dashFile, 'utf8')
  d = d.replace(
    /const healthCounts\s*=\s*\{\s*green:\s*0,\s*amber:\s*0,\s*red:\s*0\s*\}/,
    'const healthCounts: Record<string, number> = { green: 0, amber: 0, red: 0, unknown: 0 }'
  )
  fs.writeFileSync(dashFile, d, 'utf8')
}

// Fix 2: predict-risk/route.ts cast
const predFile = 'src/app/api/projects/[id]/predict-risk/route.ts'
if (fs.existsSync(predFile)) {
  let p = fs.readFileSync(predFile, 'utf8')
  p = p.replace(
    /let modelSource = String\(\(prediction as Record<string, unknown>\)\?\.model_source \?\? 'tenant_ml'\)/g,
    "let modelSource = 'tenant_ml'"
  )
  p = p.replace(
    /prediction = await mlRes\.json\(\)\s*\n\s*modelSource = 'tenant_ml'/,
    "prediction = await mlRes.json()\n          modelSource = String((prediction as unknown as Record<string, unknown>)?.model_source ?? 'tenant_ml')"
  )
  fs.writeFileSync(predFile, p, 'utf8')
}

// Fix 3: Load .env or .env.local and run Neon migration
for (const envName of ['.env.local', '.env']) {
  if (fs.existsSync(envName)) {
    for (const line of fs.readFileSync(envName, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
      }
    }
  }
}

const { default: pg } = await import('pg')
const conn = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL || process.env.POSTGRES_URL
if (!conn) throw new Error('DATABASE_URL not found in .env or .env.local')
const client = new pg.Client({ connectionString: conn, ssl: { rejectUnauthorized: false } })
await client.connect()
await client.query(fs.readFileSync('database/migrations/202612040001_c5_ml_zero_masking.sql', 'utf8'))
await client.end()
console.log('Migration applied successfully to Neon!')
