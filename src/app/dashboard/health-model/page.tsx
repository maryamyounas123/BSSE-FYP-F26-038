'use client'

import Link from 'next/link'
import { ArrowLeft, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { HEALTH_MODEL_CONFIG } from '@/lib/health-model'

export default function HealthModelExplanationPage() {
  const capWeight = Math.round(HEALTH_MODEL_CONFIG.weights.capacity * 100)
  const costWeight = Math.round(HEALTH_MODEL_CONFIG.weights.cost * 100)
  const riskWeight = Math.round(HEALTH_MODEL_CONFIG.weights.risk * 100)
  const { greenMin, amberMin } = HEALTH_MODEL_CONFIG.thresholds
  const { amberPillarBelow, redPillarBelow } = HEALTH_MODEL_CONFIG.guardrails

  return (
    <AppShell active="Home">
      <div className="mx-auto max-w-[920px] px-5 py-7 md:px-7">
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 text-[10px] font-medium text-[#2868e8] hover:underline"
        >
          <ArrowLeft className="size-3" />
          Back to portfolio overview
        </Link>

        <h1 className="mt-3 text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">
          Unified Portfolio Health Model (v{HEALTH_MODEL_CONFIG.version})
        </h1>
        <p className="mt-1 text-[11px] text-[#71809a]">
          How PortfolioIQ computes Green, Amber, and Red project health across the dashboard, project list, and reports.
        </p>

        <section className="mt-5 rounded-xl border border-[#e8edf4] bg-white p-5 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
          <h2 className="text-[13px] font-semibold text-[#182d51]">
            1. Three Weighted Health Pillars (0 – 100 Scale)
          </h2>

          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-[#eef1f5] bg-[#fafbfd] p-3.5">
              <div className="text-[11px] font-semibold text-[#182d51]">
                Capacity Health · {capWeight}% Weight
              </div>
              <p className="mt-1.5 text-[10px] leading-relaxed text-[#61728b]">
                Evaluates average team utilization against the 100% weekly cap and penalizes sustained member overloads derived from bookings, approved leave, and public holidays.
              </p>
            </div>

            <div className="rounded-lg border border-[#eef1f5] bg-[#fafbfd] p-3.5">
              <div className="text-[11px] font-semibold text-[#182d51]">
                Cost Health · {costWeight}% Weight
              </div>
              <p className="mt-1.5 text-[10px] leading-relaxed text-[#61728b]">
                Compares projected spend (max of logged actual cost and committed allocation cost) against approved project budget. Projects without a configured budget are flagged as unknown (neutral {HEALTH_MODEL_CONFIG.neutralUnknownBudgetScore} score) instead of zero-masking variance.
              </p>
            </div>

            <div className="rounded-lg border border-[#eef1f5] bg-[#fafbfd] p-3.5">
              <div className="text-[11px] font-semibold text-[#182d51]">
                Delivery Risk Health · {riskWeight}% Weight
              </div>
              <p className="mt-1.5 text-[10px] leading-relaxed text-[#61728b]">
                Incorporates the ML-predicted delivery risk probability (or overdue demand requests and staffing overload signals when no ML snapshot has run yet).
              </p>
            </div>
          </div>
        </section>

        <section className="mt-4 rounded-xl border border-[#e8edf4] bg-white p-5 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
          <h2 className="text-[13px] font-semibold text-[#182d51]">
            2. Green / Amber / Red Classification Rules & Guardrails
          </h2>

          <div className="mt-3 space-y-2.5 text-[10px]">
            <div className="flex items-start gap-3 rounded-lg border border-[#bdecd8] bg-[#e8fbf2]/60 p-3">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#0e9366]" />
              <div>
                <div className="font-semibold text-[#0e9366]">Green · Healthy</div>
                <p className="mt-0.5 text-[#375148]">
                  Composite score ≥ {greenMin} AND every individual pillar (Capacity, Cost, Risk) is ≥ {amberPillarBelow}.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-lg border border-[#f5dca8] bg-[#fff7e8]/70 p-3">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#c77d0a]" />
              <div>
                <div className="font-semibold text-[#c77d0a]">Amber · Watch</div>
                <p className="mt-0.5 text-[#5c4824]">
                  Composite score between {amberMin} and {greenMin - 1}, OR any single pillar drops below {amberPillarBelow} (early warning even if other pillars are strong).
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-lg border border-[#f8c7ce] bg-[#fff1f3]/70 p-3">
              <XCircle className="mt-0.5 size-4 shrink-0 text-[#d63649]" />
              <div>
                <div className="font-semibold text-[#d63649]">Red · Critical</div>
                <p className="mt-0.5 text-[#5e2930]">
                  Composite score &lt; {amberMin}, OR any single pillar drops below {redPillarBelow} (guardrail prevents severe budget overrun or critical overload from being masked).
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </AppShell>
  )
}