import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()

// 1. solver-service/feasibility_advisor.py (ML-driven Pre-Project Feasibility & Hiring/Budget/Date Prescriptions)
const feasibilityPy = `from __future__ import annotations

import math
from datetime import date, timedelta
from typing import Any, Dict, List
import numpy as np
from sklearn.ensemble import GradientBoostingClassifier, GradientBoostingRegressor


def _train_feasibility_models(seed: int = 42, n_samples: int = 300):
    rng = np.random.default_rng(seed)
    coverage_ratio = rng.uniform(0.15, 1.35, n_samples)
    budget_ratio = rng.uniform(0.35, 1.65, n_samples)
    duration_weeks = rng.uniform(2.0, 40.0, n_samples)
    headcount_gap = np.maximum(0.0, (1.0 - coverage_ratio) * rng.uniform(1.0, 6.0, n_samples))

    X = np.column_stack([coverage_ratio, budget_ratio, duration_weeks, headcount_gap])
    logit = (
        2.6
        - 3.4 * coverage_ratio
        - 1.6 * np.minimum(1.3, budget_ratio)
        + 0.48 * headcount_gap
        + rng.normal(0, 0.25, n_samples)
    )
    y_delay = (1.0 / (1.0 + np.exp(-logit)) >= 0.5).astype(int)
    y_stretch = np.maximum(1.0, (1.0 / np.maximum(0.35, coverage_ratio)) * (1.0 + 0.04 * headcount_gap))

    clf = GradientBoostingClassifier(n_estimators=100, learning_rate=0.06, max_depth=3, random_state=seed)
    reg = GradientBoostingRegressor(n_estimators=100, learning_rate=0.06, max_depth=3, random_state=seed)
    clf.fit(X, y_delay)
    reg.fit(X, y_stretch)
    return clf, reg


_CLF, _REG = _train_feasibility_models()


def evaluate_project_feasibility(payload: Dict[str, Any]) -> Dict[str, Any]:
    start_str = str(payload.get("start_date") or date.today().isoformat())[:10]
    end_str = str(payload.get("end_date") or "")[:10]
    budget = float(payload.get("budget") or 0.0)
    roles: List[Dict[str, Any]] = payload.get("roles") or []
    internal_pool: List[Dict[str, Any]] = payload.get("internal_pool") or []

    try:
        d_start = date.fromisoformat(start_str)
    except ValueError:
        d_start = date.today()

    if end_str:
        try:
            d_end = date.fromisoformat(end_str)
        except ValueError:
            d_end = d_start + timedelta(weeks=8)
    else:
        d_end = d_start + timedelta(weeks=8)

    duration_days = max(7, (d_end - d_start).days)
    duration_weeks = max(1, math.ceil(duration_days / 7.0))

    # Match internal free capacity against requested roles
    remaining_free = {
        int(emp["id"]): {
            "id": int(emp["id"]),
            "name": str(emp.get("name") or "Employee"),
            "role": str(emp.get("role") or "General"),
            "free_hours_per_week": max(0.0, float(emp.get("free_hours_per_week") or 0.0)),
            "hourly_rate": max(500.0, float(emp.get("hourly_rate") or 2500.0)),
        }
        for emp in internal_pool
    }

    role_breakdown = []
    total_req_weekly_hours = 0.0
    total_covered_weekly_hours = 0.0
    estimated_internal_cost = 0.0
    estimated_contract_cost = 0.0
    hiring_prescriptions = []
    matched_internal_members = []

    for item in roles:
        role_name = str(item.get("role") or "Developer").strip()
        count = max(1, int(item.get("count") or 1))
        hrs_per_person = max(4.0, float(item.get("hours_per_week") or 30.0))
        req_weekly = count * hrs_per_person
        total_req_weekly_hours += req_weekly

        # Find internal employees matching role substring or general pool
        candidates = sorted(
            remaining_free.values(),
            key=lambda e: (
                0 if role_name.lower() in e["role"].lower() or e["role"].lower() in role_name.lower() else 1,
                -e["free_hours_per_week"],
            ),
        )

        needed = req_weekly
        covered = 0.0
        avg_rate = 2800.0
        matched_rates = []

        for c in candidates:
            if needed <= 0:
                break
            if c["free_hours_per_week"] < 4.0:
                continue
            role_match = role_name.lower() in c["role"].lower() or c["role"].lower() in role_name.lower()
            if not role_match and len(roles) > 1:
                continue
            take = min(needed, c["free_hours_per_week"])
            c["free_hours_per_week"] -= take
            needed -= take
            covered += take
            matched_rates.append(c["hourly_rate"])
            estimated_internal_cost += take * duration_weeks * c["hourly_rate"]
            matched_internal_members.append({
                "name": c["name"],
                "role": c["role"],
                "assigned_hours_per_week": round(take, 1),
            })

        if matched_rates:
            avg_rate = sum(matched_rates) / len(matched_rates)

        total_covered_weekly_hours += covered
        shortfall_weekly = max(0.0, req_weekly - covered)
        contract_hires_needed = math.ceil(shortfall_weekly / hrs_per_person) if shortfall_weekly > 1.0 else 0
        role_contract_cost = shortfall_weekly * duration_weeks * (avg_rate * 1.15)
        estimated_contract_cost += role_contract_cost

        if contract_hires_needed > 0:
            hiring_prescriptions.append({
                "role": role_name,
                "contract_hires": contract_hires_needed,
                "hours_per_week_gap": round(shortfall_weekly, 1),
                "duration_weeks": duration_weeks,
                "estimated_contract_cost": round(role_contract_cost, 0),
                "message": (
                    f"Hire {contract_hires_needed} {role_name}(s) on contract for {duration_weeks} weeks "
                    f"({round(shortfall_weekly, 1)}h/wk gap · est. PKR {round(role_contract_cost, 0):,.0f})"
                ),
            })

        role_breakdown.append({
            "role": role_name,
            "requested_headcount": count,
            "requested_weekly_hours": round(req_weekly, 1),
            "internal_covered_hours": round(covered, 1),
            "shortfall_weekly_hours": round(shortfall_weekly, 1),
            "contract_hires_needed": contract_hires_needed,
        })

    if total_req_weekly_hours <= 0:
        total_req_weekly_hours = 40.0
        total_covered_weekly_hours = min(40.0, sum(e["free_hours_per_week"] for e in remaining_free.values()))
        estimated_internal_cost = total_covered_weekly_hours * duration_weeks * 2800.0
        estimated_contract_cost = max(0.0, (40.0 - total_covered_weekly_hours) * duration_weeks * 3200.0)

    coverage_ratio = min(1.35, total_covered_weekly_hours / max(1.0, total_req_weekly_hours))
    total_projected_cost = round(estimated_internal_cost + estimated_contract_cost, 0)
    budget_ratio = (budget / max(1.0, total_projected_cost)) if budget > 0 else 0.75
    headcount_gap = float(sum(h["contract_hires"] for h in hiring_prescriptions))

    x_vec = np.array([[coverage_ratio, min(1.65, budget_ratio), float(duration_weeks), headcount_gap]], dtype=float)
    delay_prob = round(min(96.0, max(6.0, float(_CLF.predict_proba(x_vec)[0, 1]) * 100.0)), 1)
    on_time_prob = round(100.0 - delay_prob, 1)
    stretch_factor = float(_REG.predict(x_vec)[0])

    recommended_weeks = max(duration_weeks, math.ceil(duration_weeks * stretch_factor))
    extra_weeks = max(0, recommended_weeks - duration_weeks)
    realistic_end_date = (d_start + timedelta(weeks=recommended_weeks)).isoformat()

    budget_shortfall = max(0.0, total_projected_cost - budget) if budget > 0 else total_projected_cost
    budget_sufficient = budget > 0 and budget >= total_projected_cost
    deadline_feasible = coverage_ratio >= 0.92 and delay_prob < 40.0

    summary_verdict = (
        "Feasible within current internal team capacity & budget."
        if (deadline_feasible and (budget_sufficient or budget == 0))
        else "Action required: current internal capacity or budget cannot absorb this scope by the target deadline."
    )

    return {
        "feasible_on_time": deadline_feasible,
        "on_time_probability": on_time_prob,
        "delay_probability": delay_prob,
        "duration_weeks": duration_weeks,
        "recommended_weeks": recommended_weeks,
        "extra_weeks_needed": extra_weeks,
        "realistic_end_date": realistic_end_date,
        "given_budget": round(budget, 0),
        "projected_total_cost": total_projected_cost,
        "internal_team_cost": round(estimated_internal_cost, 0),
        "contract_hiring_cost": round(estimated_contract_cost, 0),
        "budget_sufficient": budget_sufficient,
        "budget_increase_needed": round(budget_shortfall, 0),
        "coverage_pct": round(min(100.0, coverage_ratio * 100.0), 1),
        "summary_verdict": summary_verdict,
        "hiring_prescriptions": hiring_prescriptions,
        "matched_internal_members": matched_internal_members[:8],
        "role_breakdown": role_breakdown,
        "model_info": {
            "engine": "PortfolioIQ GradientBoosting Feasibility & Resource Optimizer",
            "version": "gb-feasibility-v1.0",
        },
    }
`
fs.writeFileSync(path.join(root, 'solver-service/feasibility_advisor.py'), feasibilityPy, 'utf8')

// 2. Register /predict/feasibility in solver-service/main.py
const mainPyPath = path.join(root, 'solver-service/main.py')
let mainPy = fs.readFileSync(mainPyPath, 'utf8')
if (!mainPy.includes('evaluate_project_feasibility')) {
  mainPy = mainPy.replace(
    'from risk_predictor import predict_project_risk',
    'from risk_predictor import predict_project_risk\nfrom feasibility_advisor import evaluate_project_feasibility'
  )
  mainPy += `\n\n@app.post("/predict/feasibility")\ndef predict_feasibility_endpoint(payload: Dict[str, Any], x_api_key: Optional[str] = Header(default=None)):\n    _verify_api_key(x_api_key)\n    return evaluate_project_feasibility(payload)\n`
  fs.writeFileSync(mainPyPath, mainPy, 'utf8')
}

// 3. Create Next.js API Route: src/app/api/projects/feasibility/route.ts
const apiDir = path.join(root, 'src/app/api/projects/feasibility')
fs.mkdirSync(apiDir, { recursive: true })
const apiRouteTs = `import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, withRequestTenant } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const authError = await authorizeApiRequest(request, 'projects.view')
    if (authError) return authError

    const user = await getAuthUser(request)
    if (!user) {
      return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    }

    const body = await request.json()
    const startDate = String(body.start_date || new Date().toISOString().slice(0, 10)).slice(0, 10)
    const endDate = String(body.end_date || '').slice(0, 10)
    const budget = Number(body.budget || 0)
    const roles = Array.isArray(body.roles) ? body.roles : []

    return await runWithTenantDbContext(user.tenantId, async () => {
      const empRes = await pool.query(
        \`SELECT e.id, e.name, COALESCE(e.role, 'General') AS role,
                COALESCE(e.weekly_capacity, 40) AS weekly_capacity,
                COALESCE(e.hourly_rate, 2500) AS hourly_rate,
                COALESCE((
                  SELECT AVG(wk_hrs) FROM (
                    SELECT SUM(a.allocation_hours) AS wk_hrs
                    FROM allocations a
                    WHERE a.tenant_id = e.tenant_id
                      AND a.employee_id = e.id
                      AND a.week_start >= $2::date
                      AND ($3 = '' OR a.week_start <= $3::date)
                    GROUP BY a.week_start
                  ) sub
                ), 0) AS avg_booked_hours
         FROM employees e
         WHERE e.tenant_id = $1\`,
        [user.tenantId, startDate, endDate],
      )

      const internalPool = empRes.rows.map((r) => ({
        id: Number(r.id),
        name: String(r.name),
        role: String(r.role),
        free_hours_per_week: Math.max(0, Number(r.weekly_capacity) - Number(r.avg_booked_hours)),
        hourly_rate: Number(r.hourly_rate),
      }))

      const solverUrl = (process.env.SOLVER_URL || 'http://127.0.0.1:8000').replace(/\\/+$/, '')
      const solverKey = (process.env.SOLVER_API_KEY || '').trim()

      const mlRes = await fetch(\`\${solverUrl}/predict/feasibility\`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(solverKey ? { 'X-API-Key': solverKey } : {}),
        },
        body: JSON.stringify({
          start_date: startDate,
          end_date: endDate,
          budget,
          roles,
          internal_pool: internalPool,
        }),
        signal: AbortSignal.timeout(5000),
      })

      if (!mlRes.ok) {
        return NextResponse.json(
          { success: false, message: 'ML Feasibility service unavailable (ensure port 8000 is running)' },
          { status: 502 },
        )
      }

      const advisory = await mlRes.json()
      return NextResponse.json({ success: true, advisory })
    })
  })
}
`
fs.writeFileSync(path.join(apiDir, 'route.ts'), apiRouteTs, 'utf8')

// 4. Add Role Requirements + AI Feasibility & Prescription Advisor inside New Project Modal (src/app/projects/page.tsx)
const pageFile = path.join(root, 'src/app/projects/page.tsx')
let pageSrc = fs.readFileSync(pageFile, 'utf8')

if (!pageSrc.includes('AI Feasibility & Hiring Advisor')) {
  pageSrc = pageSrc.replace(
    'function ProjectFormFields({',
    `type RoleNeed = { role: string; count: number; hours_per_week: number }
type FeasibilityAdvisory = {
  feasible_on_time: boolean
  on_time_probability: number
  delay_probability: number
  duration_weeks: number
  recommended_weeks: number
  extra_weeks_needed: number
  realistic_end_date: string
  given_budget: number
  projected_total_cost: number
  internal_team_cost: number
  contract_hiring_cost: number
  budget_sufficient: boolean
  budget_increase_needed: number
  coverage_pct: number
  summary_verdict: string
  hiring_prescriptions: Array<{ role: string; contract_hires: number; duration_weeks: number; estimated_contract_cost: number; message: string }>
  matched_internal_members: Array<{ name: string; role: string; assigned_hours_per_week: number }>
}

function ProjectFormFields({`
  )

  pageSrc = pageSrc.replace(
    'const selectedManagers = managers.filter((m) => form.manager_ids.includes(m.id))',
    `const [rolesNeeded, setRolesNeeded] = useState<RoleNeed[]>([
    { role: 'Backend Developer', count: 2, hours_per_week: 35 },
    { role: 'QA Engineer', count: 1, hours_per_week: 25 },
  ])
  const [advisory, setAdvisory] = useState<FeasibilityAdvisory | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [advisorErr, setAdvisorErr] = useState<string | null>(null)

  async function runFeasibilityCheck() {
    setAnalyzing(true)
    setAdvisorErr(null)
    try {
      const res = await fetch('/api/projects/feasibility', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          start_date: form.start_date,
          end_date: form.end_date,
          budget: Number(form.budget || 0),
          roles: rolesNeeded,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.message || 'Feasibility check failed')
      setAdvisory(data.advisory)
    } catch (e) {
      setAdvisorErr(e instanceof Error ? e.message : 'Could not run ML feasibility check')
    } finally {
      setAnalyzing(false)
    }
  }

  const selectedManagers = managers.filter((m) => form.manager_ids.includes(m.id))`
  )

  const advisorBlock = `
      <div className="rounded-lg border border-[#dce3ed] bg-[#f7f9fc] p-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-semibold text-[#102a55]">Required Roles & Scope (For AI Feasibility)</p>
            <p className="text-[8.5px] text-[#71809a]">Specify roles needed so the ML model can check internal capacity, budget & contract hiring needs.</p>
          </div>
          <button
            type="button"
            onClick={() => setRolesNeeded([...rolesNeeded, { role: 'Frontend Developer', count: 1, hours_per_week: 30 }])}
            className="rounded border border-[#dce3ed] bg-white px-2 py-1 text-[9px] font-semibold text-[#2868e8] hover:bg-[#edf4ff]"
          >
            + Add role
          </button>
        </div>

        <div className="mt-2 space-y-1.5">
          {rolesNeeded.map((r, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-1.5">
              <input
                value={r.role}
                onChange={(e) => {
                  const next = [...rolesNeeded]
                  next[idx] = { ...r, role: e.target.value }
                  setRolesNeeded(next)
                }}
                placeholder="Role (e.g. Backend, QA)"
                className={cn(inputCls, 'col-span-6 h-7 text-[9.5px]')}
              />
              <input
                type="number"
                min={1}
                value={r.count}
                onChange={(e) => {
                  const next = [...rolesNeeded]
                  next[idx] = { ...r, count: Math.max(1, Number(e.target.value)) }
                  setRolesNeeded(next)
                }}
                title="People count"
                className={cn(inputCls, 'col-span-2 h-7 text-[9.5px]')}
              />
              <input
                type="number"
                min={4}
                max={60}
                value={r.hours_per_week}
                onChange={(e) => {
                  const next = [...rolesNeeded]
                  next[idx] = { ...r, hours_per_week: Math.max(4, Number(e.target.value)) }
                  setRolesNeeded(next)
                }}
                title="Hours/week per person"
                className={cn(inputCls, 'col-span-3 h-7 text-[9.5px]')}
              />
              <button
                type="button"
                onClick={() => setRolesNeeded(rolesNeeded.filter((_, i) => i !== idx))}
                className="col-span-1 flex items-center justify-center rounded text-[#ea5263] hover:bg-[#fff0f1]"
                aria-label="Remove role"
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
        </div>

        <button
          type="button"
          disabled={analyzing}
          onClick={() => void runFeasibilityCheck()}
          className="mt-2.5 w-full rounded-md bg-[#102a55] px-3 py-1.5 text-[10px] font-semibold text-white hover:bg-[#193b75] disabled:opacity-60"
        >
          {analyzing ? 'Running ML Feasibility & Capacity Simulation...' : 'AI Feasibility & Hiring Advisor (Check Deadline, Budget & Contract Needs)'}
        </button>

        {advisorErr && <p className="mt-2 text-[9px] text-[#a12d3a]">{advisorErr}</p>}

        {advisory && (
          <div className="mt-2.5 space-y-2 rounded-md border border-[#cfe0ff] bg-white p-2.5 text-[9.5px]">
            <div className="flex items-center justify-between">
              <span className={cn('rounded-full px-2 py-0.5 text-[8.5px] font-bold', advisory.feasible_on_time ? 'bg-[#e7f8ef] text-[#16794c]' : 'bg-[#fff0f1] text-[#b42333]')}>
                {advisory.feasible_on_time ? \`On-Time Likely (\${advisory.on_time_probability}%)\` : \`Deadline At Risk (\${advisory.delay_probability}% delay risk)\`}
              </span>
              <span className="text-[8.5px] text-[#71809a]">Internal Capacity Coverage: {advisory.coverage_pct}%</span>
            </div>

            <p className="font-medium text-[#102a55]">{advisory.summary_verdict}</p>

            <div className="grid grid-cols-2 gap-2 rounded bg-[#f7f9fc] p-2 text-[9px]">
              <div>
                <p className="text-[#71809a]">Estimated Delivery Cost</p>
                <p className="font-semibold text-[#102a55]">PKR {advisory.projected_total_cost.toLocaleString()}</p>
                {advisory.budget_increase_needed > 0 && (
                  <p className="font-semibold text-[#b42333]">+PKR {advisory.budget_increase_needed.toLocaleString()} budget increase needed</p>
                )}
              </div>
              <div>
                <p className="text-[#71809a]">Timeline Prescription</p>
                <p className="font-semibold text-[#102a55]">{advisory.duration_weeks}w requested vs {advisory.recommended_weeks}w realistic</p>
                {advisory.extra_weeks_needed > 0 && (
                  <p className="text-[#3b4f70]">Extend end date to {advisory.realistic_end_date}</p>
                )}
              </div>
            </div>

            {advisory.hiring_prescriptions.length > 0 && (
              <div className="rounded border border-[#f5d5a7] bg-[#fffaf2] p-2">
                <p className="text-[8.5px] font-bold uppercase text-[#9a5b00]">Contract Hiring Recommendation (To Keep Current Deadline)</p>
                <ul className="mt-1 list-disc pl-4 text-[9px] text-[#5c3700]">
                  {advisory.hiring_prescriptions.map((h, i) => (
                    <li key={i}>{h.message}</li>
                  ))}
                </ul>
              </div>
            )}

            {advisory.matched_internal_members.length > 0 && (
              <p className="text-[8.5px] text-[#3b4f70]">
                <strong className="text-[#102a55]">Available Internal Staff Matched:</strong>{' '}
                {advisory.matched_internal_members.map((m) => \`\${m.name} (\${m.role}, \${m.assigned_hours_per_week}h/wk)\`).join(', ')}
              </p>
            )}
          </div>
        )}
      </div>
`

  pageSrc = pageSrc.replace(
    /(\s*<\/div>\s*\)\s*}\s*export default function ProjectsPage)/,
    `${advisorBlock}$1`
  )
  fs.writeFileSync(pageFile, pageSrc, 'utf8')
}

console.log('AI Project Feasibility & Prescription Advisor (ML + Capacity + Contract Hiring) installed!')
