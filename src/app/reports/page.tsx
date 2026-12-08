'use client'

import { useEffect, useMemo, useState } from 'react'
import { FileText, Plus, Search } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'
import { Modal, Toast, cardCls, inputCls, labelCls, primaryBtn, secondaryBtn } from '@/components/modal'
import { downloadFile, toCsv } from '@/lib/download'
import { cn } from '@/lib/utils'

type Format = 'csv' | 'print'
type Project = { id: number; name: string }
type Report = {
  id: string
  report_type: string
  project_name: string | null
  generated_by_name: string
  created_at: string
  output_format: Format
}
type ReportType =
  | 'Weekly portfolio status'
  | 'Monthly executive summary'
  | 'Capacity forecast'
  | 'Project cost summary'
  | 'Demand ranking'
  | 'Delivery risk summary'

const reportTypes: ReportType[] = [
  'Weekly portfolio status',
  'Monthly executive summary',
  'Capacity forecast',
  'Project cost summary',
  'Demand ranking',
  'Delivery risk summary',
]

function defaultRange() {
  const end = new Date()
  const start = new Date(end)
  start.setDate(end.getDate() - 6)
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) }
}

function snapshotRows(snapshot: Record<string, unknown>): (string | number)[][] {
  const rows: (string | number)[][] = [
    ['Report', String(snapshot.report_type ?? '')],
    ['Period start', String(snapshot.period_start ?? '')],
    ['Period end', String(snapshot.period_end ?? '')],
    [],
    ['Project', 'Status', 'Health Status', 'Health Score (%)', 'Budget (PKR)', 'Planned hours', 'Approved actual hours', 'Health Notes'],
  ]
  const projects = Array.isArray(snapshot.projects) ? snapshot.projects as Record<string, unknown>[] : []
  for (const project of projects) {
    rows.push([
      String(project.name ?? ''),
      String(project.status ?? ''),
      String(project.health_status ?? 'green').toUpperCase(),
      Number(project.health_score ?? 100),
      Number(project.budget ?? 0),
      Number(project.planned_hours ?? 0),
      Number(project.actual_hours ?? 0),
      String(project.health_reasons ?? ''),
    ])
  }
  rows.push([], ['Demand ranking'], ['Request', 'Priority score', 'Status'])
  const demands = Array.isArray(snapshot.demand_ranking) ? snapshot.demand_ranking as Record<string, unknown>[] : []
  for (const demand of demands) {
    rows.push([String(demand.title ?? ''), Number(demand.priority_score ?? 0), String(demand.status ?? '')])
  }
  rows.push([], ['Budget change status'], ['Status', 'Requests', 'Requested amount (PKR)'])
  const changes = Array.isArray(snapshot.budget_changes) ? snapshot.budget_changes as Record<string, unknown>[] : []
  for (const change of changes) {
    rows.push([String(change.status ?? ''), Number(change.count ?? 0), Number(change.requested_amount ?? 0)])
  }
  if (typeof snapshot.note === 'string') rows.push([], ['Note', snapshot.note])
  return rows
}

function escapeHtml(value: string | number) {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }
  return String(value).replace(/[&<>"']/g, (character) => entities[character] ?? character)
}

export default function ReportsPage() {
  const { can } = useWorkspacePermissions()
  const [reports, setReports] = useState<Report[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [query, setQuery] = useState('')
  const [formatFilter, setFormatFilter] = useState<'all' | Format>('all')
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [form, setForm] = useState({
    type: reportTypes[0],
    projectId: '',
    from: '',
    to: '',
    format: 'csv' as Format,
  })

  const openGenerate = () => {
    const range = defaultRange()
    setForm((current) => ({ ...current, from: range.from, to: range.to }))
    setOpen(true)
  }

  useEffect(() => {
    let active = true
    Promise.all([
      fetch('/api/reports').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load reports.')
        return body.reports as Report[]
      }),
      fetch('/api/projects').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load projects.')
        return body.projects as Project[]
      }),
    ])
      .then(([loadedReports, loadedProjects]) => {
        if (active) {
          setReports(loadedReports)
          setProjects(loadedProjects)
        }
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load reports.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const filtered = useMemo(
    () => reports.filter((report) =>
      (formatFilter === 'all' || report.output_format === formatFilter) &&
      `${report.report_type} ${report.project_name ?? ''}`.toLowerCase().includes(query.toLowerCase()),
    ),
    [reports, query, formatFilter],
  )

  const generate = async () => {
    setError(null)
    setSaving(true)
    try {
      const response = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report_type: form.type,
          scope_project_id: form.projectId ? Number(form.projectId) : null,
          period_start: form.from,
          period_end: form.to,
          output_format: form.format,
        }),
      })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not generate report.')
      setReports((current) => [{
        id: body.report.id,
        report_type: form.type,
        project_name: projects.find((project) => String(project.id) === form.projectId)?.name ?? null,
        generated_by_name: 'You',
        created_at: body.report.created_at,
        output_format: form.format,
      }, ...current])
      setOpen(false)
      setToast('Report generated from live tenant data.')
    } catch (generateError) {
      setError(generateError instanceof Error ? generateError.message : 'Could not generate report.')
    } finally {
      setSaving(false)
    }
  }

  const download = async (report: Report) => {
    setError(null)
    try {
      const response = await fetch(`/api/reports/${report.id}`)
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not download report.')
      const slug = report.report_type.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      const rows = snapshotRows(body.report.snapshot)
      if (report.output_format === 'print') {
        const tableRows = rows.map((row) => row.length
          ? `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`
          : '<tr class="spacer"><td colspan="8"></td></tr>',
        ).join('')
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(report.report_type)}</title><style>body{font:14px Arial,sans-serif;color:#102a55;margin:40px}h1{font-size:22px}table{border-collapse:collapse;width:100%;margin-top:24px}td{border:1px solid #dce3ed;padding:8px;text-align:left}.spacer td{border:0;height:12px;padding:0}@media print{body{margin:16mm}}</style></head><body><h1>${escapeHtml(report.report_type)}</h1><p>Generated ${escapeHtml(new Date(report.created_at).toLocaleString())}</p><table><tbody>${tableRows}</tbody></table></body></html>`
        downloadFile(`${slug}-${report.id}.html`, html, 'text/html;charset=utf-8')
      } else {
        downloadFile(`${slug}-${report.id}.csv`, toCsv(rows))
      }
      setToast(`${report.report_type} export downloaded`)
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : 'Could not download report.')
    }
  }

  return (
    <AppShell active="Reports and Exports">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">Reports and exports</h1>
            <p className="mt-1 text-[11px] text-[#71809a]">Generate tenant-scoped snapshots and download their actual data as CSV.</p>
          </div>
          {can('reports.create') && <button className={primaryBtn} onClick={openGenerate}><Plus className="size-3.5" /> Generate report</button>}
        </div>
        {error && <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">{error}</p>}

        <section className={cn(cardCls, 'mt-6 p-0')}>
          <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <label className="relative w-full sm:max-w-[260px]">
              <span className="sr-only">Search reports</span>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#8290a5]" />
              <input className={cn(inputCls, 'pl-8')} placeholder="Search reports" value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            <select aria-label="Format" className={inputCls} value={formatFilter} onChange={(event) => setFormatFilter(event.target.value as 'all' | Format)}>
              <option value="all">All formats</option><option value="csv">CSV</option><option value="print">Print-ready</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left">
              <thead className="bg-[#f7f9fc]"><tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#8290a5]">
                <th className="px-4 py-2.5">Report</th><th className="px-4 py-2.5">Generated</th><th className="px-4 py-2.5">Format</th><th className="px-4 py-2.5">Owner</th><th className="px-4 py-2.5">Action</th>
              </tr></thead>
              <tbody className="divide-y divide-[#e8edf4]">
                {filtered.map((report) => (
                  <tr key={report.id} className="text-[10px] hover:bg-[#f5f7fb]">
                    <td className="px-4 py-3 font-semibold text-[#102a55]">{report.report_type}{report.project_name ? ` · ${report.project_name}` : ''}</td>
                    <td className="px-4 py-3 text-[#3b4f70]">{new Date(report.created_at).toLocaleString()}</td>
                    <td className="px-4 py-3 text-[#3b4f70]">{report.output_format.toUpperCase()}</td>
                    <td className="px-4 py-3 text-[#3b4f70]">{report.generated_by_name}</td>
                    <td className="px-4 py-3"><button onClick={() => void download(report)} className="font-medium text-[#2868e8] hover:underline">Download {report.output_format === 'print' ? 'print view' : 'CSV'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && filtered.length === 0 && <div className="flex flex-col items-center gap-2 px-4 py-10 text-center"><FileText className="size-5 text-[#a7b1c1]" /><p className="text-[11px] font-medium text-[#102a55]">No reports found</p><p className="text-[10px] text-[#71809a]">Generate a report using live project, request, and approved-hours data.</p></div>}
            {loading && <p className="px-4 py-8 text-center text-[10px] text-[#71809a]">Loading reports…</p>}
          </div>
        </section>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Generate new report"
        description="Create a persisted snapshot from current tenant data."
        width="max-w-[480px]"
        footer={<><button className={secondaryBtn} onClick={() => setOpen(false)}>Cancel</button><button className={primaryBtn} onClick={() => void generate()} disabled={saving || form.from > form.to}>{saving ? 'Generating…' : 'Generate report'}</button></>}
      >
        <div className="space-y-3">
          <div><label htmlFor="r-type" className={labelCls}>Report type</label><select id="r-type" className={inputCls} value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value as ReportType })}>{reportTypes.map((type) => <option key={type}>{type}</option>)}</select></div>
          <div><label htmlFor="r-scope" className={labelCls}>Scope</label><select id="r-scope" className={inputCls} value={form.projectId} onChange={(event) => setForm({ ...form, projectId: event.target.value })}><option value="">All projects</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></div>
          <div className="grid grid-cols-2 gap-2">
            <div><label htmlFor="r-from" className={labelCls}>From</label><input id="r-from" type="date" className={inputCls} value={form.from} onChange={(event) => setForm({ ...form, from: event.target.value })} /></div>
            <div><label htmlFor="r-to" className={labelCls}>To</label><input id="r-to" type="date" min={form.from} className={inputCls} value={form.to} onChange={(event) => setForm({ ...form, to: event.target.value })} /></div>
          </div>
          {form.from > form.to && <p className="text-[9px] text-[#ea5263]">End date must be after start date.</p>}
          <div><label htmlFor="r-format" className={labelCls}>Export format</label><select id="r-format" className={inputCls} value={form.format} onChange={(event) => setForm({ ...form, format: event.target.value as Format })}><option value="csv">CSV</option><option value="print">Print-ready snapshot</option></select></div>
        </div>
      </Modal>
      <Toast message={toast} onClose={() => setToast(null)} />
    </AppShell>
  )
}