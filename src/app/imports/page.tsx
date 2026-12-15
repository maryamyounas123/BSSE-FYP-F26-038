'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AppShell } from '@/components/app-shell'
import { parseCSV } from '@/components/onboarding/csv'
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  Link2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type DatasetKey = 'projects' | 'employees' | 'allocations'
type TabKey = 'csv' | 'jira' | 'quality' | 'history'

type FieldSpec = {
  key: string
  label: string
  required: boolean
  aliases: string[]
}

const DATASET_FIELDS: Record<DatasetKey, FieldSpec[]> = {
  projects: [
    { key: 'name', label: 'Project Name', required: true, aliases: ['name', 'project', 'projectname', 'title'] },
    { key: 'start_date', label: 'Start Date (YYYY-MM-DD)', required: false, aliases: ['startdate', 'start'] },
    { key: 'end_date', label: 'End Date (YYYY-MM-DD)', required: false, aliases: ['enddate', 'end'] },
    { key: 'budget', label: 'Planned Budget', required: false, aliases: ['budget', 'cost', 'plannedbudget'] },
    { key: 'status', label: 'Status (planning/active/completed/on-hold)', required: false, aliases: ['status', 'state'] },
  ],
  employees: [
    { key: 'name', label: 'Employee Name', required: true, aliases: ['name', 'employeename', 'fullname', 'person'] },
    { key: 'role', label: 'Role / Title', required: false, aliases: ['role', 'jobtitle', 'designation', 'position'] },
    { key: 'department', label: 'Department / Team', required: false, aliases: ['department', 'team'] },
    { key: 'weekly_capacity', label: 'Weekly Capacity (Hours)', required: false, aliases: ['weeklycapacity', 'capacity', 'weeklyhours'] },
  ],
  allocations: [
    { key: 'employee_name', label: 'Employee Name', required: true, aliases: ['employeename', 'employee', 'person', 'name'] },
    { key: 'project_name', label: 'Project Name', required: true, aliases: ['projectname', 'project'] },
    { key: 'week_start', label: 'Week Start (YYYY-MM-DD)', required: true, aliases: ['weekstart', 'week', 'date'] },
    { key: 'allocation_hours', label: 'Allocation Hours (0.25 - 40)', required: true, aliases: ['allocationhours', 'hours', 'allocatedhours'] },
  ],
}

const SAMPLE_CSVS: Record<DatasetKey, { filename: string; content: string }> = {
  projects: {
    filename: 'sample_projects_import.csv',
    content: [
      'name,start_date,end_date,budget,status',
      'Apex CRM,2026-11-01,2027-07-28,250000,active',
      'Nova Payment Gateway,2026-12-01,2027-05-30,180000,planning',
      'Orion Analytics Hub,2026-12-15,2027-06-30,145000,active',
    ].join('\n'),
  },
  employees: {
    filename: 'sample_employees_import.csv',
    content: [
      'name,role,department,weekly_capacity',
      'Ayesha Malik,Senior Frontend Developer,Engineering,40',
      'Zoya Tariq,Product Analyst,Product,32',
      'Kamran Siddiqui,Cloud Architect,Infrastructure,40',
    ].join('\n'),
  },
  allocations: {
    filename: 'sample_allocations_import.csv',
    content: [
      'employee_name,project_name,week_start,allocation_hours',
      'Hassan Riaz,Apex CRM,2026-12-07,16',
      'Hamza Iqbal,Beacon Customer Portal,2026-12-07,12',
    ].join('\n'),
  },
}

type IngestionResult = {
  runId: number | null
  sourceType: 'csv' | 'jira'
  dataset: string
  mode: 'dry_run' | 'commit'
  status: 'completed' | 'partial' | 'failed' | 'preview' | 'rolled_back'
  totalRows: number
  insertedCount: number
  updatedCount: number
  failedCount: number
  errors: Array<{ row: number; identifier: string; message: string }>
  previewRows: Array<Record<string, unknown>>
}

type ImportRunRow = {
  id: number
  source_type: string
  dataset: string
  mode: string
  file_name: string | null
  status: string
  total_rows: number
  inserted_count: number
  updated_count: number
  failed_count: number
  mapped_pct?: number
  rolled_back_at?: string | null
  actor_name: string | null
  created_at: string
  errors_json: Array<{ row: number; identifier: string; message: string }>
}

export default function DataImportsPage() {
  const [tab, setTab] = useState<TabKey>('csv')

  // CSV state
  const [dataset, setDataset] = useState<DatasetKey>('projects')
  const [fileName, setFileName] = useState('')
  const [headers, setHeaders] = useState<string[]>([])
  const [rawRows, setRawRows] = useState<Array<Record<string, string>>>([])
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [csvBusy, setCsvBusy] = useState(false)
  const [csvError, setCsvError] = useState<string | null>(null)
  const [csvResult, setCsvResult] = useState<IngestionResult | null>(null)

  // Jira state
  const [baseUrl, setBaseUrl] = useState('')
  const [userEmail, setUserEmail] = useState('')
  const [apiToken, setApiToken] = useState('')
  const [hasSavedJira, setHasSavedJira] = useState(false)
  const [projectKeys, setProjectKeys] = useState('')
  const [defaultWeeklyHours, setDefaultWeeklyHours] = useState('16')
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null)
  const [jiraBusy, setJiraBusy] = useState(false)
  const [jiraBanner, setJiraBanner] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [jiraResult, setJiraResult] = useState<IngestionResult | null>(null)

  // History & Rollback state
  const [runs, setRuns] = useState<ImportRunRow[]>([])
  const [loadingMeta, setLoadingMeta] = useState(true)
  const [rollingBackId, setRollingBackId] = useState<number | null>(null)
  const [historyBanner, setHistoryBanner] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  const loadMeta = useCallback(async () => {
    setLoadingMeta(true)
    try {
      const res = await fetch('/api/imports', { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      setRuns(Array.isArray(data.runs) ? data.runs : [])
      if (data.jiraConnection) {
        setHasSavedJira(true)
        setBaseUrl(data.jiraConnection.base_url ?? '')
        setUserEmail(data.jiraConnection.user_email ?? '')
        setProjectKeys(data.jiraConnection.project_keys ?? '')
        setDefaultWeeklyHours(String(data.jiraConnection.default_weekly_hours ?? '16'))
        setLastSyncedAt(data.jiraConnection.last_synced_at ?? null)
      }
    } finally {
      setLoadingMeta(false)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadMeta()
  }, [loadMeta])

  const fields = DATASET_FIELDS[dataset]

  function autoMap(csvHeaders: string[], targetDataset: DatasetKey) {
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
    const next: Record<string, string> = {}
    for (const f of DATASET_FIELDS[targetDataset]) {
      const hit = csvHeaders.find((h) => f.aliases.includes(norm(h)))
      if (hit) next[f.key] = hit
    }
    return next
  }

  function handleDatasetChange(next: DatasetKey) {
    setDataset(next)
    setCsvResult(null)
    setCsvError(null)
    if (headers.length) {
      setMapping(autoMap(headers, next))
    }
  }

  async function handleFileUpload(file?: File) {
    if (!file) return
    setCsvError(null)
    setCsvResult(null)
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setCsvError('Please upload a valid .csv file.')
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      setCsvError('CSV file is too large. Maximum allowed size is 2 MB.')
      return
    }
    try {
      const text = await file.text()
      const parsed = parseCSV(text)
      setFileName(file.name)
      setHeaders(parsed.headers)
      setRawRows(parsed.rows)
      setMapping(autoMap(parsed.headers, dataset))
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : 'Unable to parse CSV file.')
    }
  }

  function downloadTemplate(ds: DatasetKey) {
    const sample = SAMPLE_CSVS[ds]
    const blob = new Blob([sample.content], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = sample.filename
    a.click()
    URL.revokeObjectURL(url)
  }

  function downloadErrorCsv(errors: Array<{ row: number; identifier: string; message: string }>) {
    const safeCsvCell = (value: string | number) => {
      let text = String(value)
      if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) {
        text = `'${text}`
      }
      return `"${text.replace(/"/g, '""')}"`
    }

    const lines = [
      'row,identifier,error_message',
      ...errors.map((e) => `${e.row},${safeCsvCell(e.identifier)},${safeCsvCell(e.message)}`),
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `import_errors_${dataset}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const mappedPayload = useMemo(() => {
    return rawRows.map((row) => {
      const out: Record<string, string> = {}
      for (const f of fields) {
        const col = mapping[f.key]
        out[f.key] = col ? (row[col] ?? '') : ''
      }
      return out
    })
  }, [rawRows, fields, mapping])

  async function runCsv(mode: 'dry_run' | 'commit') {
    setCsvError(null)
    if (!mappedPayload.length) {
      setCsvError('Upload a CSV file first.')
      return
    }
    const missingReq = fields.filter((f) => f.required && !mapping[f.key])
    if (missingReq.length) {
      setCsvError(`Map required column(s): ${missingReq.map((f) => f.label).join(', ')}`)
      return
    }

    setCsvBusy(true)
    try {
      const res = await fetch('/api/imports/csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataset,
          mode,
          fileName,
          rows: mappedPayload,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'CSV ingestion failed.')
      }
      setCsvResult(data.result)
      if (mode === 'commit') {
        await loadMeta()
      }
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : 'CSV ingestion failed.')
    } finally {
      setCsvBusy(false)
    }
  }

  async function handleJiraAction(action: 'save_and_test' | 'sync' | 'demo_sync') {
    setJiraBanner(null)
    setJiraResult(null)
    setJiraBusy(true)
    try {
      const res = await fetch('/api/imports/jira', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          ...(action === 'save_and_test'
            ? {
                base_url: baseUrl.trim(),
                user_email: userEmail.trim(),
                ...(apiToken.trim() ? { api_token: apiToken.trim() } : {}),
                project_keys: projectKeys.trim(),
                default_weekly_hours: Number(defaultWeeklyHours) || 16,
              }
            : {}),
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Jira action failed.')
      }
      if (action === 'save_and_test') {
        setHasSavedJira(true)
        setApiToken('')
        setJiraBanner({ tone: 'success', text: data.message })
      } else {
        setJiraResult(data.result)
        setJiraBanner({
          tone: 'success',
          text: `${action === 'demo_sync' ? 'Demo Jira sync' : 'Jira Cloud sync'} completed: ${data.result.insertedCount} inserted, ${data.result.updatedCount} updated.`,
        })
      }
      await loadMeta()
    } catch (err) {
      setJiraBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Jira operation failed.',
      })
    } finally {
      setJiraBusy(false)
    }
  }

  async function rollbackRun(runId: number) {
    if (!window.confirm(`Roll back Import Run #${runId}? Newly inserted records from this run will be deleted.`)) {
      return
    }
    setRollingBackId(runId)
    setHistoryBanner(null)
    try {
      const res = await fetch('/api/imports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rollback', runId }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Rollback failed.')
      }
      setHistoryBanner({ tone: 'success', text: data.message })
      await loadMeta()
    } catch (err) {
      setHistoryBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Rollback failed.',
      })
    } finally {
      setRollingBackId(null)
    }
  }

  const qualityMetrics = useMemo(() => {
    const activeRuns = runs.filter((r) => r.status !== 'rolled_back')
    const totalRows = activeRuns.reduce((s, r) => s + Number(r.total_rows ?? 0), 0)
    const failedRows = activeRuns.reduce((s, r) => s + Number(r.failed_count ?? 0), 0)
    const validRows = Math.max(0, totalRows - failedRows)
    const mappedPct = totalRows > 0 ? Number(((validRows / totalRows) * 100).toFixed(1)) : 100
    const allErrors = activeRuns.flatMap((r) =>
      (Array.isArray(r.errors_json) ? r.errors_json : []).map((err) => ({
        runId: r.id,
        dataset: r.dataset,
        source: r.source_type,
        ...err,
      })),
    )
    return { totalRows, validRows, failedRows, mappedPct, allErrors }
  }, [runs])

  const csvMappedPct =
    csvResult && csvResult.totalRows > 0
      ? Number((((csvResult.totalRows - csvResult.failedCount) / csvResult.totalRows) * 100).toFixed(1))
      : 100

  return (
    <AppShell active="Data Imports">
      <div className="mx-auto max-w-[1140px] px-4 py-6 md:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[18px] font-semibold tracking-[-.02em] text-[#102a55]">
              Data Imports &amp; Integrations
            </h1>
            <p className="mt-1 text-[11px] text-[#71809a]">
              Ingest projects, team members, and weekly allocations from CSV files or Jira Cloud with validation, data quality gates, and rollback protection.
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mt-5 flex flex-wrap gap-2 border-b border-[#e8edf4] pb-3">
          <button
            type="button"
            onClick={() => setTab('csv')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-medium transition',
              tab === 'csv'
                ? 'bg-[#2868e8] text-white'
                : 'border border-[#e8edf4] bg-white text-[#3b4f70] hover:bg-[#f5f7fb]',
            )}
          >
            <FileSpreadsheet className="size-3.5" />
            CSV Import
          </button>

          <button
            type="button"
            onClick={() => setTab('jira')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-medium transition',
              tab === 'jira'
                ? 'bg-[#2868e8] text-white'
                : 'border border-[#e8edf4] bg-white text-[#3b4f70] hover:bg-[#f5f7fb]',
            )}
          >
            <Link2 className="size-3.5" />
            Jira Cloud Sync
          </button>

          <button
            type="button"
            onClick={() => setTab('quality')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-medium transition',
              tab === 'quality'
                ? 'bg-[#2868e8] text-white'
                : 'border border-[#e8edf4] bg-white text-[#3b4f70] hover:bg-[#f5f7fb]',
            )}
          >
            <ShieldCheck className="size-3.5" />
            Data Quality ({qualityMetrics.mappedPct}%)
          </button>

          <button
            type="button"
            onClick={() => setTab('history')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-medium transition',
              tab === 'history'
                ? 'bg-[#2868e8] text-white'
                : 'border border-[#e8edf4] bg-white text-[#3b4f70] hover:bg-[#f5f7fb]',
            )}
          >
            <History className="size-3.5" />
            Import History ({runs.length})
          </button>
        </div>

        {/* TAB 1: CSV IMPORT */}
        {tab === 'csv' && (
          <div className="mt-5 space-y-5">
            <div className="rounded-xl border border-[#e8edf4] bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[13px] font-semibold text-[#102a55]">1. Choose Dataset &amp; Upload CSV</h2>
                  <p className="mt-0.5 text-[10px] text-[#71809a]">
                    Existing records matching the same name (or employee + project + week) are safely updated instead of duplicated.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => downloadTemplate(dataset)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#d6e2f5] bg-[#f7faff] px-3 py-1.5 text-[10px] font-medium text-[#2868e8] hover:bg-[#edf4ff]"
                >
                  <Download className="size-3.5" />
                  Download {dataset} CSV template
                </button>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {(['projects', 'employees', 'allocations'] as DatasetKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleDatasetChange(key)}
                    className={cn(
                      'rounded-md border px-3 py-1.5 text-[11px] font-medium capitalize transition',
                      dataset === key
                        ? 'border-[#2868e8] bg-[#edf4ff] text-[#2868e8]'
                        : 'border-[#e8edf4] bg-white text-[#3b4f70] hover:bg-[#f7f9fc]',
                    )}
                  >
                    {key}
                  </button>
                ))}
              </div>

              <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#d5dfee] bg-[#fafcff] px-4 py-7 text-center transition hover:border-[#2868e8]">
                <UploadCloud className="size-6 text-[#2868e8]" />
                <span className="mt-2 text-[11px] font-medium text-[#102a55]">
                  {fileName ? `Loaded: ${fileName} (${rawRows.length} rows)` : 'Click to choose a CSV file'}
                </span>
                <span className="mt-0.5 text-[10px] text-[#8290a5]">
                  UTF-8 CSV with header row · Up to 1,000 rows per batch
                </span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="sr-only"
                  onChange={(e) => void handleFileUpload(e.target.files?.[0])}
                />
              </label>

              {headers.length > 0 && (
                <div className="mt-5 border-t border-[#e8edf4] pt-4">
                  <h3 className="text-[12px] font-semibold text-[#102a55]">2. Verify Column Mapping</h3>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {fields.map((field) => (
                      <div key={field.key} className="flex flex-col gap-1">
                        <label className="text-[10px] font-medium text-[#3b4f70]">
                          {field.label} {field.required && <span className="text-[#ea5263]">*</span>}
                        </label>
                        <select
                          value={mapping[field.key] ?? ''}
                          onChange={(e) => {
                            setMapping((prev) => ({ ...prev, [field.key]: e.target.value }))
                            setCsvResult(null)
                          }}
                          className="h-8 rounded-md border border-[#d6dfec] bg-white px-2.5 text-[11px] text-[#102a55] outline-none focus:border-[#2868e8]"
                        >
                          <option value="">— Ignore / Not mapped —</option>
                          {headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={csvBusy}
                      onClick={() => void runCsv('dry_run')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#2868e8] bg-white px-3.5 py-2 text-[11px] font-medium text-[#2868e8] hover:bg-[#edf4ff] disabled:opacity-50"
                    >
                      <Play className="size-3.5" />
                      {csvBusy ? 'Validating…' : 'Run Dry-Run Validation'}
                    </button>

                    <button
                      type="button"
                      disabled={csvBusy}
                      onClick={() => void runCsv('commit')}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#2868e8] px-4 py-2 text-[11px] font-medium text-white hover:bg-[#1e56c8] disabled:opacity-50"
                    >
                      <CheckCircle2 className="size-3.5" />
                      {csvBusy ? 'Importing…' : 'Commit Import'}
                    </button>
                  </div>
                </div>
              )}

              {csvError && (
                <div className="mt-4 flex items-start gap-2 rounded-lg border border-[#f4c7cc] bg-[#fff1f2] p-3 text-[11px] text-[#a72838]">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <span>{csvError}</span>
                </div>
              )}
            </div>

            {csvResult && (
              <div className="rounded-xl border border-[#e8edf4] bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[#edf4ff] px-2.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#2868e8]">
                        {csvResult.mode === 'dry_run' ? 'Dry-Run Preview' : `Committed · Run #${csvResult.runId}`}
                      </span>
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-[9px] font-semibold',
                          csvMappedPct >= 95
                            ? 'bg-[#effbf5] text-[#08764f]'
                            : 'bg-[#fff8e9] text-[#8b5a08]',
                        )}
                      >
                        Mapped rows: {csvMappedPct}% {csvMappedPct >= 95 ? '(Target ≥ 95% met)' : '(Below 95% target)'}
                      </span>
                    </div>
                    <h3 className="mt-1.5 text-[13px] font-semibold text-[#102a55]">
                      {csvResult.totalRows} rows processed · {csvResult.insertedCount} to insert · {csvResult.updatedCount} to update · {csvResult.failedCount} errors
                    </h3>
                  </div>

                  {csvResult.errors.length > 0 && (
                    <button
                      type="button"
                      onClick={() => downloadErrorCsv(csvResult.errors)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#f4c7cc] bg-[#fff1f2] px-3 py-1.5 text-[10px] font-medium text-[#a72838] hover:bg-[#ffe4e6]"
                    >
                      <Download className="size-3.5" />
                      Download Error CSV ({csvResult.errors.length})
                    </button>
                  )}
                </div>

                {csvResult.errors.length > 0 && (
                  <div className="mt-4 rounded-lg border border-[#f4c7cc] bg-[#fff8f8] p-3">
                    <p className="text-[10px] font-semibold text-[#a72838]">Validation Issues</p>
                    <ul className="mt-1.5 max-h-36 space-y-1 overflow-y-auto text-[10px] text-[#a72838]">
                      {csvResult.errors.map((e, idx) => (
                        <li key={idx}>
                          <strong>Row {e.row}</strong> ({e.identifier}): {e.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {csvResult.previewRows.length > 0 && (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-[10px]">
                      <thead>
                        <tr className="border-b border-[#e8edf4] text-[#8290a5]">
                          {Object.keys(csvResult.previewRows[0]).map((col) => (
                            <th key={col} className="px-2.5 py-2 font-semibold uppercase">
                              {col.replace(/_/g, ' ')}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {csvResult.previewRows.map((r, idx) => (
                          <tr key={idx} className="border-b border-[#f1f5fb]">
                            {Object.entries(r).map(([k, val]) => (
                              <td key={k} className="px-2.5 py-2 text-[#19315b]">
                                {k === 'action' ? (
                                  <span
                                    className={cn(
                                      'rounded-full px-2 py-0.5 text-[9px] font-medium uppercase',
                                      val === 'insert'
                                        ? 'bg-[#effbf5] text-[#08764f]'
                                        : 'bg-[#fff8e9] text-[#8b5a08]',
                                    )}
                                  >
                                    {String(val)}
                                  </span>
                                ) : (
                                  String(val ?? '—')
                                )}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: JIRA INTEGRATION */}
        {tab === 'jira' && (
          <div className="mt-5 grid gap-5 lg:grid-cols-3">
            <div className="rounded-xl border border-[#e8edf4] bg-white p-5 lg:col-span-2">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[13px] font-semibold text-[#102a55]">Jira Cloud Connection</h2>
                  <p className="mt-0.5 text-[10px] text-[#71809a]">
                    Sync Jira projects, assignees, and active sprint workload directly into PortfolioIQ.
                  </p>
                </div>
                {hasSavedJira && (
                  <span className="rounded-full bg-[#effbf5] px-2.5 py-0.5 text-[9px] font-semibold text-[#08764f]">
                    Configured
                  </span>
                )}
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[10px] font-medium text-[#3b4f70]">Jira Cloud Base URL *</label>
                  <input
                    type="url"
                    placeholder="https://your-org.atlassian.net"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    className="mt-1 h-8 w-full rounded-md border border-[#d6dfec] px-2.5 text-[11px] outline-none focus:border-[#2868e8]"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-medium text-[#3b4f70]">Atlassian Account Email *</label>
                  <input
                    type="email"
                    placeholder="admin@company.com"
                    value={userEmail}
                    onChange={(e) => setUserEmail(e.target.value)}
                    className="mt-1 h-8 w-full rounded-md border border-[#d6dfec] px-2.5 text-[11px] outline-none focus:border-[#2868e8]"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-medium text-[#3b4f70]">
                    Jira API Token {hasSavedJira ? '(leave blank to keep saved token)' : '*'}
                  </label>
                  <input
                    type="password"
                    placeholder="ATATT3xFfGF0..."
                    value={apiToken}
                    onChange={(e) => setApiToken(e.target.value)}
                    className="mt-1 h-8 w-full rounded-md border border-[#d6dfec] px-2.5 text-[11px] outline-none focus:border-[#2868e8]"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-medium text-[#3b4f70]">Project Keys Filter (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. CRM, MOB, FIN"
                    value={projectKeys}
                    onChange={(e) => setProjectKeys(e.target.value)}
                    className="mt-1 h-8 w-full rounded-md border border-[#d6dfec] px-2.5 text-[11px] outline-none focus:border-[#2868e8]"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-medium text-[#3b4f70]">Default Weekly Hours per Issue</label>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={defaultWeeklyHours}
                    onChange={(e) => setDefaultWeeklyHours(e.target.value)}
                    className="mt-1 h-8 w-full rounded-md border border-[#d6dfec] px-2.5 text-[11px] outline-none focus:border-[#2868e8]"
                  />
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={jiraBusy}
                  onClick={() => void handleJiraAction('save_and_test')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2868e8] bg-white px-3.5 py-2 text-[11px] font-medium text-[#2868e8] hover:bg-[#edf4ff] disabled:opacity-50"
                >
                  <Link2 className="size-3.5" />
                  Save &amp; Test Connection
                </button>

                <button
                  type="button"
                  disabled={jiraBusy || !hasSavedJira}
                  onClick={() => void handleJiraAction('sync')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#2868e8] px-4 py-2 text-[11px] font-medium text-white hover:bg-[#1e56c8] disabled:opacity-50"
                >
                  <RefreshCw className={cn('size-3.5', jiraBusy && 'animate-spin')} />
                  Sync from Jira Cloud
                </button>
              </div>

              {lastSyncedAt && (
                <p className="mt-3 text-[10px] text-[#8290a5]">
                  Last synced: {new Date(lastSyncedAt).toLocaleString()}
                </p>
              )}

              {jiraBanner && (
                <div
                  className={cn(
                    'mt-4 rounded-lg border p-3 text-[11px]',
                    jiraBanner.tone === 'success'
                      ? 'border-[#bfead7] bg-[#effbf5] text-[#08764f]'
                      : 'border-[#f4c7cc] bg-[#fff1f2] text-[#a72838]',
                  )}
                >
                  {jiraBanner.text}
                </div>
              )}

              {jiraResult && jiraResult.previewRows.length > 0 && (
                <div className="mt-4 overflow-x-auto border-t border-[#e8edf4] pt-3">
                  <p className="mb-2 text-[11px] font-semibold text-[#102a55]">Synced Jira Records</p>
                  <table className="w-full border-collapse text-left text-[10px]">
                    <thead>
                      <tr className="border-b border-[#e8edf4] text-[#8290a5]">
                        {Object.keys(jiraResult.previewRows[0]).map((col) => (
                          <th key={col} className="px-2.5 py-1.5 font-semibold uppercase">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {jiraResult.previewRows.map((row, idx) => (
                        <tr key={idx} className="border-b border-[#f1f5fb]">
                          {Object.values(row).map((val, cIdx) => (
                            <td key={cIdx} className="px-2.5 py-1.5 text-[#19315b]">
                              {String(val ?? '—')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Sandbox / Demo Jira Sync Card */}
            <div className="rounded-xl border border-[#e8edf4] bg-white p-5">
              <div className="inline-flex size-8 items-center justify-center rounded-lg bg-[#edf4ff] text-[#2868e8]">
                <Sparkles className="size-4" />
              </div>
              <h3 className="mt-3 text-[13px] font-semibold text-[#102a55]">Sandbox Jira Sync</h3>
              <p className="mt-1 text-[10px] leading-4 text-[#71809a]">
                Do not have an Atlassian API token handy? Run a simulated Jira Cloud payload sync to test project and sprint allocation ingestion end-to-end.
              </p>
              <button
                type="button"
                disabled={jiraBusy}
                onClick={() => void handleJiraAction('demo_sync')}
                className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#d6e2f5] bg-[#f7faff] px-3 py-2 text-[11px] font-medium text-[#2868e8] hover:bg-[#edf4ff] disabled:opacity-50"
              >
                <Sparkles className="size-3.5" />
                {jiraBusy ? 'Syncing…' : 'Run Demo Jira Sync'}
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: DATA QUALITY SCREEN */}
        {tab === 'quality' && (
          <div className="mt-5 space-y-5">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-[#e8edf4] bg-white p-4">
                <p className="text-[9px] font-bold uppercase tracking-wider text-[#8290a5]">Mapped Rows Rate</p>
                <p className="mt-1 text-[20px] font-semibold text-[#102a55]">{qualityMetrics.mappedPct}%</p>
                <p className="mt-0.5 text-[9px] text-[#08764f]">
                  {qualityMetrics.mappedPct >= 95 ? 'Meets ≥ 95% quality target' : 'Needs row cleanup (< 95%)'}
                </p>
              </div>
              <div className="rounded-xl border border-[#e8edf4] bg-white p-4">
                <p className="text-[9px] font-bold uppercase tracking-wider text-[#8290a5]">Total Rows Processed</p>
                <p className="mt-1 text-[20px] font-semibold text-[#102a55]">{qualityMetrics.totalRows}</p>
                <p className="mt-0.5 text-[9px] text-[#71809a]">Across {runs.length} ingestion runs</p>
              </div>
              <div className="rounded-xl border border-[#e8edf4] bg-white p-4">
                <p className="text-[9px] font-bold uppercase tracking-wider text-[#8290a5]">Clean Validated Rows</p>
                <p className="mt-1 text-[20px] font-semibold text-[#08764f]">{qualityMetrics.validRows}</p>
                <p className="mt-0.5 text-[9px] text-[#71809a]">Passed schema &amp; FK rules</p>
              </div>
              <div className="rounded-xl border border-[#e8edf4] bg-white p-4">
                <p className="text-[9px] font-bold uppercase tracking-wider text-[#8290a5]">Rejected / Failed Rows</p>
                <p className="mt-1 text-[20px] font-semibold text-[#a72838]">{qualityMetrics.failedRows}</p>
                <p className="mt-0.5 text-[9px] text-[#71809a]">Quarantined with row diagnostics</p>
              </div>
            </div>

            <div className="rounded-xl border border-[#e8edf4] bg-white p-5">
              <h2 className="text-[13px] font-semibold text-[#102a55]">Row-Level Data Quality Diagnostics</h2>
              <p className="mt-0.5 text-[10px] text-[#71809a]">
                Detailed breakdown of validation failures caught during CSV and Jira ingestion runs.
              </p>

              {qualityMetrics.allErrors.length === 0 ? (
                <p className="py-8 text-center text-[11px] text-[#08764f]">
                  Zero row-level validation errors across active ingestion runs.
                </p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-[10px]">
                    <thead>
                      <tr className="border-b border-[#e8edf4] text-[#8290a5]">
                        <th className="px-2.5 py-2 font-semibold uppercase">Run</th>
                        <th className="px-2.5 py-2 font-semibold uppercase">Source</th>
                        <th className="px-2.5 py-2 font-semibold uppercase">Dataset</th>
                        <th className="px-2.5 py-2 font-semibold uppercase">Row #</th>
                        <th className="px-2.5 py-2 font-semibold uppercase">Record Identifier</th>
                        <th className="px-2.5 py-2 font-semibold uppercase">Validation Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {qualityMetrics.allErrors.map((err, idx) => (
                        <tr key={idx} className="border-b border-[#f1f5fb]">
                          <td className="px-2.5 py-2 font-medium text-[#102a55]">#{err.runId}</td>
                          <td className="px-2.5 py-2 uppercase text-[#3b4f70]">{err.source}</td>
                          <td className="px-2.5 py-2 capitalize text-[#3b4f70]">{err.dataset}</td>
                          <td className="px-2.5 py-2 text-[#19315b]">{err.row}</td>
                          <td className="px-2.5 py-2 font-medium text-[#19315b]">{err.identifier}</td>
                          <td className="px-2.5 py-2 text-[#a72838]">{err.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: IMPORT HISTORY */}
        {tab === 'history' && (
          <div className="mt-5 rounded-xl border border-[#e8edf4] bg-white p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[13px] font-semibold text-[#102a55]">Import Run Audit History</h2>
                <p className="mt-0.5 text-[10px] text-[#71809a]">
                  Tenant-isolated log of all committed CSV and Jira ingestion runs with one-click rollback.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadMeta()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#e8edf4] px-2.5 py-1.5 text-[10px] text-[#3b4f70] hover:bg-[#f5f7fb]"
              >
                <RefreshCw className="size-3" />
                Refresh
              </button>
            </div>

            {historyBanner && (
              <div
                className={cn(
                  'mt-4 rounded-lg border p-3 text-[11px]',
                  historyBanner.tone === 'success'
                    ? 'border-[#bfead7] bg-[#effbf5] text-[#08764f]'
                    : 'border-[#f4c7cc] bg-[#fff1f2] text-[#a72838]',
                )}
              >
                {historyBanner.text}
              </div>
            )}

            {loadingMeta ? (
              <p className="py-8 text-center text-[11px] text-[#8290a5]">Loading import history…</p>
            ) : runs.length === 0 ? (
              <p className="py-8 text-center text-[11px] text-[#8290a5]">
                No imports recorded yet. Upload a CSV or run a Jira sync to see history here.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full border-collapse text-left text-[10px]">
                  <thead>
                    <tr className="border-b border-[#e8edf4] text-[#8290a5]">
                      <th className="px-2.5 py-2 font-semibold uppercase">Run</th>
                      <th className="px-2.5 py-2 font-semibold uppercase">Source</th>
                      <th className="px-2.5 py-2 font-semibold uppercase">Dataset</th>
                      <th className="px-2.5 py-2 font-semibold uppercase">File / Origin</th>
                      <th className="px-2.5 py-2 font-semibold uppercase">Mapped %</th>
                      <th className="px-2.5 py-2 font-semibold uppercase">Inserted</th>
                      <th className="px-2.5 py-2 font-semibold uppercase">Updated</th>
                      <th className="px-2.5 py-2 font-semibold uppercase">Failed</th>
                      <th className="px-2.5 py-2 font-semibold uppercase">Status</th>
                      <th className="px-2.5 py-2 font-semibold uppercase">Timestamp</th>
                      <th className="px-2.5 py-2 text-right font-semibold uppercase">Rollback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((run) => {
                      const canRollback =
                        run.status !== 'rolled_back' &&
                        !run.rolled_back_at &&
                        run.inserted_count > 0 &&
                        run.updated_count === 0
                      return (
                        <tr key={run.id} className="border-b border-[#f1f5fb]">
                          <td className="px-2.5 py-2 font-medium text-[#102a55]">#{run.id}</td>
                          <td className="px-2.5 py-2 uppercase text-[#3b4f70]">{run.source_type}</td>
                          <td className="px-2.5 py-2 capitalize text-[#3b4f70]">{run.dataset.replace('_', ' ')}</td>
                          <td className="px-2.5 py-2 text-[#19315b]">{run.file_name || '—'}</td>
                          <td className="px-2.5 py-2 font-medium text-[#102a55]">{run.mapped_pct ?? 100}%</td>
                          <td className="px-2.5 py-2 font-medium text-[#08764f]">{run.inserted_count}</td>
                          <td className="px-2.5 py-2 font-medium text-[#8b5a08]">{run.updated_count}</td>
                          <td className="px-2.5 py-2 font-medium text-[#a72838]">{run.failed_count}</td>
                          <td className="px-2.5 py-2">
                            <span
                              className={cn(
                                'rounded-full px-2 py-0.5 text-[9px] font-medium capitalize',
                                run.status === 'completed'
                                  ? 'bg-[#effbf5] text-[#08764f]'
                                  : run.status === 'rolled_back'
                                    ? 'bg-[#f1f4f8] text-[#71809a]'
                                    : run.status === 'partial'
                                      ? 'bg-[#fff8e9] text-[#8b5a08]'
                                      : 'bg-[#fff1f2] text-[#a72838]',
                              )}
                            >
                              {run.status.replace('_', ' ')}
                            </span>
                          </td>
                          <td className="px-2.5 py-2 text-[#8290a5]">
                            {new Date(run.created_at).toLocaleString()}
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            {canRollback ? (
                              <button
                                type="button"
                                disabled={rollingBackId === run.id}
                                onClick={() => void rollbackRun(run.id)}
                                className="inline-flex items-center gap-1 rounded border border-[#f4c7cc] bg-[#fff5f6] px-2 py-1 text-[9px] font-medium text-[#a72838] hover:bg-[#ffe4e6] disabled:opacity-50"
                              >
                                <RotateCcw className="size-2.5" />
                                {rollingBackId === run.id ? 'Undoing…' : 'Rollback'}
                              </button>
                            ) : (
                              <span className="text-[9px] text-[#9aa6b8]">—</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </AppShell>
  )
}