import fs from 'node:fs'
const f = 'src/app/api/team-recommendations/route.ts'
let s = fs.readFileSync(f, 'utf8')
s = s.replace(
  'const requirementId = new URL(request.url).searchParams.get(\'requirement_id\')',
  'const searchParams = new URL(request.url).searchParams\n    const requirementId = searchParams.get(\'requirement_id\')\n    const exactHeadcountParam = searchParams.get(\'exact_headcount\')'
)
s = s.replace(
  `      hours_per_week:
        extraRow?.hours_per_week == null
          ? null
          : Number(extraRow.hours_per_week),
    }`,
  `      hours_per_week:
        extraRow?.hours_per_week == null
          ? null
          : Number(extraRow.hours_per_week),
      exact_headcount: exactHeadcountParam === 'false' ? false : true,
    }`
)
fs.writeFileSync(f, s, 'utf8')
