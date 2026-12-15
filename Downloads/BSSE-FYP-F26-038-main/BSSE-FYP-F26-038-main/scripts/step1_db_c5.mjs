import fs from 'node:fs'
import pg from 'pg'

for (const f of ['.env.local', '.env']) {
  if (fs.existsSync(f)) {
    for (const l of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
    }
  }
}

const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
await c.connect()

const tables = await c.query(`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema = 'public' AND (table_name LIKE '%health%' OR table_name LIKE '%snapshot%' OR table_name LIKE '%predict%' OR table_name LIKE '%model%')
  ORDER BY table_name
`)
console.log('Existing C5 tables:', tables.rows.map(r => r.table_name))

const sql = `
DO $$
DECLARE r RECORD;
BEGIN
  IF to_regclass('public.project_health_snapshot') IS NOT NULL THEN
    FOR r IN
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.project_health_snapshot'::regclass AND contype = 'c'
    LOOP
      EXECUTE format('ALTER TABLE public.project_health_snapshot DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;
    ALTER TABLE public.project_health_snapshot
      ADD CONSTRAINT chk_health_status CHECK (health_status IN ('green', 'amber', 'red', 'unknown')),
      ADD CONSTRAINT chk_budget_status CHECK (budget_status IN ('tracked', 'unknown'));
  END IF;

  IF to_regclass('public.project_health_snapshots') IS NOT NULL THEN
    FOR r IN
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.project_health_snapshots'::regclass AND contype = 'c'
    LOOP
      EXECUTE format('ALTER TABLE public.project_health_snapshots DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;
    ALTER TABLE public.project_health_snapshots
      ADD CONSTRAINT chk_health_status CHECK (health_status IN ('green', 'amber', 'red', 'unknown')),
      ADD CONSTRAINT chk_budget_status CHECK (budget_status IN ('tracked', 'unknown'));
  END IF;
END $$;

ALTER TABLE IF EXISTS public.project_snapshot
  ADD COLUMN IF NOT EXISTS hours_burn_ratio NUMERIC(8,4),
  ADD COLUMN IF NOT EXISTS overdue_demand_count INTEGER DEFAULT 0;
`

fs.writeFileSync('database/migrations/202612040003_c5_final_hardening.sql', sql.trim() + '\n', 'utf8')
await c.query(sql)

const cols = await c.query(`
  SELECT table_name, column_name, data_type, is_nullable
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name IN ('project_snapshot', 'prediction_result', 'model_version', 'project_health_snapshot', 'project_health_snapshots')
  ORDER BY table_name, ordinal_position
`)
console.table(cols.rows)
await c.end()
console.log('Step 1 Done!')
