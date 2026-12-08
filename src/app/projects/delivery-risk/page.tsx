
'use client'

import { useEffect, useMemo, useState } from 'react'
import { AppShell } from '@/components/app-shell'
import { ProjectHeader, StatusBadge } from '@/components/project-tabs'
import { cardCls } from '@/components/modal'
import { fetchCapacityAlerts, mondayISO, type CapacityAlert } from '@/lib/capacity-alerts'

type Project = {
  id: number
  name: string
  end_date: string | null
  budget: string | number | null
  status: string
}

type PlanActual = {
  project_id: number
  project_name: string
  week_start: string
  planned_hours: string | number
  actual_hours: string | number
}

type RiskPrediction = {
  project_id: number
  end_date?: string | null
  days_remaining?: number
  risk_score: number
  delay_probability: number
  cost_overrun_probability: number | null
  projected_final_cost: number | null
  risk_band: 'Low' | 'Medium' | 'High'
  top_drivers: Array<{
    factor: string
    impact_pct: number
    detail: string
  }>
  model_card: {
    model_name?: string
    version?: string
    algorithms?: string[]
    metrics?: {
      precision?: number | null
      recall?: number | null
      roc_auc?: number | null
      mae_cost_multiplier?: number | null
      training_rows?: number
      historical_snapshot_rows?: number
      training_source?: string
    }
    calibration?: string
    limitations?: string
  }
}

function dateLabel(value: string | null) {
  return value
    ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : 'Not set'
}

function formatPkr(amount: number) {
  return new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency: 'PKR',
    maximumFractionDigits: 0,
  }).format(amount)
}

export default function DeliveryRiskPage() {
  const [projects, setProjects] = useState<Project[]>([])
  const [planActual, setPlanActual] = useState<PlanActual[]>([])
  const [alerts, setAlerts] = useState<CapacityAlert[]>([])
  const [projectId, setProjectId] = useState('')
  const [prediction, setPrediction] = useState<RiskPrediction | null>(null)
  const [modelSource, setModelSource] = useState<string>('calibrated_baseline')
  const [budgetKnown, setBudgetKnown] = useState<boolean>(true)
  const [predictedAt, setPredictedAt] = useState<string | null>(null)
  const [retraining, setRetraining] = useState<boolean>(false)
  const [thisWeek, setThisWeek] = useState('')
  const [today, setToday] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const [projectResponse, planResponse, capacityData] = await Promise.all([
          fetch('/api/projects'),
          fetch('/api/plan-actual'),
          fetchCapacityAlerts(),
        ])
        const [projectBody, planBody] = await Promise.all([
          projectResponse.json(),
          planResponse.json(),
        ])
        if (!projectResponse.ok || !projectBody.success) {
          throw new Error(projectBody.message || 'Could not load projects.')
        }
        if (!planResponse.ok || !planBody.success) {
          throw new Error(planBody.message || 'Could not load weekly plan and actual data.')
        }
        if (active) {
          const now = new Date()
          setThisWeek(mondayISO(now))
          setToday(now.toISOString().slice(0, 10))
          setProjects(projectBody.projects)
          setPlanActual(planBody.weeks)
          setAlerts(capacityData.alerts)
          const queryProjectId = new URLSearchParams(window.location.search).get('project_id')
          setProjectId(
            queryProjectId &&
              projectBody.projects.some((item: Project) => String(item.id) === queryProjectId)
              ? queryProjectId
              : String(projectBody.projects[0]?.id ?? ''),
          )
        }
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Could not load delivery indicators.')
        }
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!projectId) return
    let active = true
    async function runPrediction() {
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/predict-risk`)
        const body = await res.json()
        if (res.ok && body.success && active) {
          setPrediction(body.prediction)
          setModelSource(body.modelSource ?? 'calibrated_baseline')
          setBudgetKnown(body.budgetKnown !== false)
          if (body.predictedAt) setPredictedAt(body.predictedAt)
        }
      } catch {
        // Non-blocking
      }
    }
    void runPrediction()
    return () => {
      active = false
    }
  }, [projectId])

  const project = useMemo(
    () => projects.find((item) => String(item.id) === projectId) ?? null,
    [projects, projectId],
  )
  const currentActual = useMemo(
    () =>
      planActual.find(
        (item) => item.project_id === Number(projectId) && item.week_start.slice(0, 10) === thisWeek,
      ),
    [planActual, projectId, thisWeek],
  )
  const projectAlerts = useMemo(
    () => alerts.filter((alert) => alert.projects.some((item) => item.id === Number(projectId))),
    [alerts, projectId],
  )
  const criticalCount = projectAlerts.filter(
    (alert) => alert.severity === 'Critical' || alert.severity === 'High',
  ).length
  const activePrediction =
    prediction && String(prediction.project_id) === projectId ? prediction : null
  const effectiveEndDate =
    activePrediction?.end_date !== undefined ? activePrediction.end_date : (project?.end_date ?? null)
  const overdue = Boolean(
    effectiveEndDate && effectiveEndDate.slice(0, 10) < today && project?.status !== 'completed',
  )
  const planHours = Number(currentActual?.planned_hours ?? 0)
  const actualHours = Number(currentActual?.actual_hours ?? 0)
  const actualAbovePlan = actualHours > planHours

  async function triggerFreshPrediction() {
    if (!projectId) return
    setRetraining(true)
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/predict-risk`, { method: 'POST' })
      const body = await res.json()
      if (res.ok && body.success) {
        setPrediction(body.prediction)
        setModelSource(body.modelSource ?? 'calibrated_baseline')
        setBudgetKnown(body.budgetKnown !== false)
        setPredictedAt(body.predictedAt ?? new Date().toISOString())
      }
    } finally {
      setRetraining(false)
    }
  }

  const metrics = activePrediction?.model_card?.metrics as (NonNullable<RiskPrediction['model_card']['metrics']> & { brier_score?: number | null; quality_gate_passed?: boolean; cold_start_active?: boolean }) | undefined

  return (
    <AppShell active="Projects">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <ProjectHeader
          title="Delivery risk & cost forecast"
          subtitle="ML-predicted delivery delay and budget overrun probabilities calibrated with live project signals."
          activeTab="Delivery risk"
          projectName={project?.name ?? 'Projects'}
          projectHref={project ? `/projects/overview?project_id=${project.id}` : '/projects'}
        />
        {error && (
          <p
            role="alert"
            className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]"
          >
            {error}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
          <label className="block w-full max-w-[360px] text-[9px] font-semibold text-[#102a55]">
            Project
            <select
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] bg-white px-2 text-[10px]"
            >
              {projects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-2">
            {!budgetKnown && (
              <span className="rounded-full border border-[#f5d5a7] bg-[#fffaf2] px-2.5 py-1 text-[9px] font-semibold text-[#9a5b00]">
                Budget Not Configured (Capped Risk Mode)
              </span>
            )}
            <button
              type="button"
              disabled={retraining || !projectId}
              onClick={() => void triggerFreshPrediction()}
              className="h-8 rounded-md bg-[#102a55] px-3 text-[10px] font-semibold text-white hover:bg-[#193b75] disabled:opacity-60"
            >
              {retraining ? 'Running ML Inference...' : 'Re-run ML Prediction & Snapshot'}
            </button>
          </div>
        </div>

        {project && (
          <>
            <div className="mt-5 grid gap-3 md:grid-cols-3">
              <section className={cardCls}>
                <div className="flex items-center justify-between">
                  <h2 className="text-[12px] font-medium text-[#102a55]">Delivery delay probability</h2>
                  {activePrediction && (
                    <StatusBadge
                      status={
                        activePrediction.delay_probability >= 65
                          ? 'risk'
                          : activePrediction.delay_probability >= 35
                            ? 'watch'
                            : 'healthy'
                      }
                    >
                      {activePrediction.risk_band} Risk
                    </StatusBadge>
                  )}
                </div>
                <p className="mt-3 text-[22px] font-semibold tracking-[-.03em] text-[#102a55]">
                  {!activePrediction ? 'Calculatingâ€¦' : `${activePrediction.delay_probability}%`}
                </p>
                <p className="mt-1 text-[9px] text-[#71809a]">
                  Composite risk index: {activePrediction?.risk_score ?? 0}/100 Â· End date{' '}
                  {dateLabel(effectiveEndDate)}
                </p>
              </section>

              <section className={cardCls}>
                <div className="flex items-center justify-between">
                  <h2 className="text-[12px] font-medium text-[#102a55]">Cost overrun probability</h2>
                  {activePrediction && (
                    <StatusBadge
                      status={
                        activePrediction.cost_overrun_probability == null
                          ? 'watch'
                          : activePrediction.cost_overrun_probability >= 65
                            ? 'risk'
                            : activePrediction.cost_overrun_probability >= 35
                              ? 'watch'
                              : 'healthy'
                      }
                    >
                      {activePrediction.cost_overrun_probability == null
                        ? 'Not Available'
                        : activePrediction.cost_overrun_probability >= 65
                          ? 'Overrun Likely'
                          : activePrediction.cost_overrun_probability >= 35
                            ? 'Watch Spend'
                            : 'Within Budget'}
                    </StatusBadge>
                  )}
                </div>
                <p className="mt-3 text-[22px] font-semibold tracking-[-.03em] text-[#102a55]">
                  {!activePrediction
                    ? 'Calculatingâ€¦'
                    : activePrediction.cost_overrun_probability == null
                      ? 'Not Available'
                      : `${activePrediction.cost_overrun_probability}%`}
                </p>
                <p className="mt-1 text-[9px] text-[#71809a]">
                  Projected final cost:{' '}
                  <strong className="text-[#102a55]">
                    {!activePrediction
                      ? 'â€”'
                      : activePrediction.projected_final_cost == null
                        ? 'Restricted (Manager only)'
                        : formatPkr(activePrediction.projected_final_cost)}
                  </strong>
                </p>
              </section>

              <section className={cardCls}>
                <h2 className="text-[12px] font-medium text-[#102a55]">Team capacity & effort</h2>
                <div className="mt-3">
                  <StatusBadge
                    status={criticalCount ? 'risk' : projectAlerts.length ? 'watch' : 'healthy'}
                  >
                    {projectAlerts.length
                      ? `${projectAlerts.length} alert${projectAlerts.length === 1 ? '' : 's'} in next 12w`
                      : 'No capacity alerts'}
                  </StatusBadge>
                </div>
                <p className="mt-2.5 text-[10px] text-[#3b4f70]">
                  {actualHours}h approved actual vs {planHours}h planned Â· {overdue ? 'Past end date' : 'Schedule active'}
                </p>
                <p className="mt-1 text-[9px] text-[#71809a]">
                  {actualAbovePlan ? 'Actual hours exceed weekly plan' : 'Weekly effort within plan'}
                </p>
              </section>
            </div>

            <section className={`${cardCls} mt-3`}>
              <div className="flex items-center justify-between">
                <h2 className="text-[12px] font-medium text-[#102a55]">
                  Top contributing risk drivers
                </h2>
                <span className="text-[9px] text-[#71809a]">
                  Feature attribution from live capacity, spend & demand signals
                </span>
              </div>
              <div className="mt-3 space-y-2.5">
                {(activePrediction?.top_drivers ?? []).map((driver) => (
                  <div
                    key={driver.factor}
                    className="rounded-lg border border-[#e8edf4] bg-[#f7f9fc] p-3"
                  >
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="font-semibold text-[#102a55]">{driver.factor}</span>
                      <span className="font-semibold text-[#2868e8]">
                        {driver.impact_pct}% weight
                      </span>
                    </div>
                    <p className="mt-1 text-[9px] text-[#3b4f70]">{driver.detail}</p>
                  </div>
                ))}
                {!activePrediction && (
                  <p className="text-[10px] text-[#71809a]">
                    Running risk and cost-overrun inferenceâ€¦
                  </p>
                )}
              </div>
            </section>

            <section className={`${cardCls} mt-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[12px] font-medium text-[#102a55]">
                  Model card & validation metrics
                </h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-[#edf4ff] px-2.5 py-0.5 text-[9px] font-semibold text-[#2868e8]">
                    Inference mode: {modelSource === 'tenant_ml' ? 'Tenant GradientBoosting ML' : modelSource === 'calibrated_baseline' ? 'Calibrated ML Baseline (Cold-Start)' : 'Deterministic Fallback'}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[9px] font-semibold ${
                      metrics?.quality_gate_passed === false
                        ? 'bg-[#fff2f2] text-[#b42318]'
                        : 'bg-[#ecfdf3] text-[#027a48]'
                    }`}
                  >
                    {metrics?.quality_gate_passed === false
                      ? 'Quality Gate: Rejected (Baseline Active)'
                      : 'Quality Gate: Passed'}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[9px] font-semibold ${
                      (metrics?.cold_start_active ?? modelSource !== 'tenant_ml')
                        ? 'bg-[#fffaeb] text-[#b54708]'
                        : 'bg-[#eef4ff] text-[#1d4ed8]'
                    }`}
                  >
                    {(metrics?.cold_start_active ?? modelSource !== 'tenant_ml')
                      ? 'Cold-Start Active'
                      : 'Tenant ML Active'}
                  </span>
                </div>
              </div>

              {metrics && (
                <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  <div className="rounded-lg border border-[#e8edf4] bg-[#f7f9fc] p-2.5">
                    <p className="text-[8px] font-bold uppercase text-[#8290a5]">Precision</p>
                    <p className="mt-0.5 text-[13px] font-semibold text-[#102a55]">
                      {metrics.precision != null ? `${(metrics.precision * 100).toFixed(1)}%` : 'N/A'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#e8edf4] bg-[#f7f9fc] p-2.5">
                    <p className="text-[8px] font-bold uppercase text-[#8290a5]">Recall</p>
                    <p className="mt-0.5 text-[13px] font-semibold text-[#102a55]">
                      {metrics.recall != null ? `${(metrics.recall * 100).toFixed(1)}%` : 'N/A'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#e8edf4] bg-[#f7f9fc] p-2.5">
                    <p className="text-[8px] font-bold uppercase text-[#8290a5]">ROC-AUC</p>
                    <p className="mt-0.5 text-[13px] font-semibold text-[#102a55]">
                      {metrics.roc_auc != null ? metrics.roc_auc.toFixed(3) : 'N/A'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#e8edf4] bg-[#f7f9fc] p-2.5">
                    <p className="text-[8px] font-bold uppercase text-[#8290a5]">Brier / Cost MAE</p>
                    <p className="mt-0.5 text-[13px] font-semibold text-[#102a55]">
                      {metrics.brier_score != null ? metrics.brier_score.toFixed(3) : 'N/A'} / {metrics.mae_cost_multiplier != null ? metrics.mae_cost_multiplier.toFixed(3) : 'N/A'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#e8edf4] bg-[#f7f9fc] p-2.5">
                    <p className="text-[8px] font-bold uppercase text-[#8290a5]">Training Rows</p>
                    <p className="mt-0.5 text-[13px] font-semibold text-[#102a55]">
                      {metrics.training_rows ?? 0}
                    </p>
                  </div>
                </div>
              )}

              <div className="mt-3 grid gap-4 text-[10px] leading-relaxed text-[#3b4f70] md:grid-cols-2">
                <div>
                  <p>
                    <strong className="text-[#102a55]">Model:</strong>{' '}
                    {activePrediction?.model_card?.model_name ??
                      'PortfolioIQ GradientBoost Risk Ensemble'}{' '}
                    ({activePrediction?.model_card?.version ?? 'gb-v2.0'})
                  </p>
                  <p className="mt-1">
                    <strong className="text-[#102a55]">Training Source:</strong>{' '}
                    {metrics?.training_source ??
                      'Stratified 3-fold cross-validated GradientBoosting'}
                  </p>
                </div>
                <div>
                  <p>
                    <strong className="text-[#102a55]">Scope & limitations:</strong>{' '}
                    {activePrediction?.model_card?.limitations ??
                      'Advisory decision-support only; requires PM review before re-baselining budgets.'}
                  </p>
                </div>
              </div>
            </section>
          </>
        )}

        {!loading && !project && !error && (
          <div className={`${cardCls} mt-5 text-center text-[10px] text-[#71809a]`}>
            No projects are available in this workspace.
          </div>
        )}
        {loading && (
          <p className="py-8 text-center text-[10px] text-[#71809a]">
            Loading delivery indicatorsâ€¦
          </p>
        )}
      </div>
    </AppShell>
  )
}
