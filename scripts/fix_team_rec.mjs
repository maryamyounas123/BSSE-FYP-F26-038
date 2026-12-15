import fs from 'node:fs'

const file = 'src/app/api/team-recommendations/route.ts'
let s = fs.readFileSync(file, 'utf8')

// 1. Fix line inside requirementSchema
s = s.replace(
  "    exact_headcount: typeof raw?.exact_headcount === 'boolean' ? raw.exact_headcount : true,",
  "  exact_headcount: z.boolean().default(true),"
)

// 2. Include exact_headcount when saving constraints JSON
s = s.replace(
  "hours_per_week: parsed.data.hours_per_week,",
  "hours_per_week: parsed.data.hours_per_week,\n        exact_headcount: parsed.data.exact_headcount,"
)

// 3. Include exact_headcount in parsed constraints type and fallback
s = s.replace(
  "hours_per_week: number | null\n}",
  "hours_per_week: number | null\n  exact_headcount: boolean\n}"
)
s = s.replace(
  "hours_per_week: typeof record.hours_per_week === 'number' && Number.isFinite(record.hours_per_week) ? record.hours_per_week : null,",
  "hours_per_week: typeof record.hours_per_week === 'number' && Number.isFinite(record.hours_per_week) ? record.hours_per_week : null,\n    exact_headcount: typeof record.exact_headcount === 'boolean' ? record.exact_headcount : true,"
)

fs.writeFileSync(file, s, 'utf8')
console.log('Patched team-recommendations/route.ts cleanly')
