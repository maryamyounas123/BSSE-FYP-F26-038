import fs from 'node:fs'

// Fix the 2 [MISS] items from Batch A:
// 1. db.ts: append runWithPublicDbContext cleanly
{
  const p = 'src/lib/db.ts'
  let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  if (!code.includes('runWithPublicDbContext')) {
    code += `\nexport async function runWithPublicDbContext<T>(fn: () => Promise<T>): Promise<T> {\n  return tenantStorage.run({ tenantId: 0, bypassTenant: false }, fn)\n}\n`
    fs.writeFileSync(p, code, 'utf8')
  }
  console.log('[OK] db.ts runWithPublicDbContext:', fs.readFileSync(p, 'utf8').includes('runWithPublicDbContext'))
}

// 2. 202612030001_complete_audit_schema.sql: merge duplicate allocation hours before deleting older duplicate rows
{
  const p = 'database/migrations/202612030001_complete_audit_schema.sql'
  let sql = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  sql = sql.replace(
    /DELETE FROM allocations[\s\S]*?;/i,
    `WITH agg AS (
  SELECT employee_id, project_id, week_start, MAX(id) AS keep_id, SUM(allocated_hours) AS total_hours
  FROM allocations
  GROUP BY employee_id, project_id, week_start
  HAVING COUNT(*) > 1
)
UPDATE allocations a
SET allocated_hours = agg.total_hours
FROM agg
WHERE a.id = agg.keep_id;

DELETE FROM allocations a
USING allocations b
WHERE a.employee_id = b.employee_id
  AND a.project_id = b.project_id
  AND a.week_start = b.week_start
  AND a.id < b.id;`,
  )
  fs.writeFileSync(p, sql, 'utf8')
  console.log('[OK] 202612030001 non-destructive allocation merge:', fs.readFileSync(p, 'utf8').includes('SUM(allocated_hours)'))
}
