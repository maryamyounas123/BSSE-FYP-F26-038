'use client'
import { useMemo, useState } from 'react'
import { Check, ChevronDown, FileSpreadsheet, Sparkles, UploadCloud } from 'lucide-react'
import { onboardingApi } from './api'
import { getIssues, guessMapping, mapRows, parseCSV } from './csv'
import { ErrorText, StepFooter, StepHeader, inputCls } from './ui'
import type { Dataset, Mapping, Row, StepProps } from './types'

type Source = 'jira' | 'demo'

export function BringInDataStep({ options, onNext, onBack }: StepProps) {
  const [source, setSource] = useState<Source>('jira')
  const [dataset, setDataset] = useState<Dataset>('projects')
  const [fileName, setFileName] = useState('')
  const [headers, setHeaders] = useState<string[]>([])
  const [rows, setRows] = useState<Row[]>([])
  const [mapping, setMapping] = useState<Mapping>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const fieldList = options.importFields[dataset]
  const mapped = useMemo(() => mapRows(rows, mapping, fieldList), [rows, mapping, fieldList])
  const issues = useMemo(() => (rows.length ? getIssues(dataset, mapped, mapping, fieldList) : []), [rows.length, dataset, mapped, mapping, fieldList])

  async function readFile(file?: File) {
    if (!file) return
    setError('')
    if (!file.name.toLowerCase().endsWith('.csv')) return setError('Please upload a CSV file.')
    try {
      const parsed = parseCSV(await file.text())
      setHeaders(parsed.headers); setRows(parsed.rows); setFileName(file.name)
      setMapping(guessMapping(parsed.headers, dataset, fieldList))
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not read this file.') }
  }

  function changeDataset(next: Dataset) { setDataset(next); setRows([]); setHeaders([]); setMapping({}); setFileName(''); setError('') }

  async function submit() {
    setError('')
    setBusy(true)
    try {
      if (source === 'demo') {
        await onboardingApi.seedDemoData()
        return onNext()
      }
      if (!rows.length) return setError('Upload a CSV file, choose demo data, or use "Skip for now".')
      if (issues.length) return setError('Fix the data issues listed below before continuing.')
      const result = await onboardingApi.importRecords(dataset, mapped)
      if (result.fail > 0) return setError(`${result.ok} imported, ${result.fail} failed. Check your data and try again.`)
      onNext()
    } catch (e) { setError(e instanceof Error ? e.message : 'Import failed.') }
    finally { setBusy(false) }
  }

  const cards = [
    { key: 'jira' as const, title: 'Import Jira data', text: 'Upload a CSV export to map your projects.', Icon: UploadCloud },
    { key: 'demo' as const, title: 'Load demo data', text: 'Explore PortfolioIQ with realistic sample data.', Icon: Sparkles },
  ]

  return (
    <>
      <StepHeader title="Bring in your data" subtitle="Start with sample data or connect a source." busy={busy} onContinue={submit} />
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {cards.map(({ key, title, text, Icon }) => (
          <button key={key} type="button" onClick={() => { setSource(key); setError('') }}
            className={`rounded-xl border p-5 text-left transition ${source === key ? 'border-[#2868e8] bg-[#f8faff] ring-1 ring-[#2868e8]' : 'border-slate-200 hover:border-slate-300'}`}>
            <Icon className="h-4 w-4 text-[#2868e8]" />
            <p className="mt-4 text-[13px] font-medium">{title}</p>
            <p className="mt-1.5 text-[12px] text-slate-500">{text}</p>
          </button>
        ))}
      </div>

      {source === 'jira' && (
        <div className="mt-5">
          <div className="flex gap-2">
            {(['projects', 'employees'] as Dataset[]).map(d => (
              <button key={d} type="button" onClick={() => changeDataset(d)} className={`rounded-lg border px-3 py-1.5 text-[12px] capitalize ${dataset === d ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600'}`}>{d}</button>
            ))}
          </div>
          <label className="mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 px-4 py-5 text-[12px] text-slate-600 hover:border-blue-400">
            <UploadCloud className="h-4 w-4 text-[#2868e8]" />{fileName ? 'Choose a different CSV' : 'Choose a CSV file'}
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={e => readFile(e.target.files?.[0])} />
          </label>
          {fileName && <p className="mt-2 flex items-center gap-2 text-[12px] text-emerald-700"><FileSpreadsheet className="h-4 w-4" />{fileName} · {rows.length} rows detected</p>}
          {rows.length > 0 && (
            <div className="mt-4 grid gap-2">
              {fieldList.map(f => (
                <div key={f.key} className="grid grid-cols-2 items-center gap-3 text-[12px]">
                  <span>{f.label}{f.required && <span className="ml-1 text-red-500">*</span>}</span>
                  <div className="relative">
                    <select value={mapping[f.key] ?? ''} onChange={e => setMapping(m => ({ ...m, [f.key]: e.target.value }))} className={`${inputCls} h-9 appearance-none pr-8`}>
                      <option value="">Select source column</option>
                      {headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                    <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  </div>
                </div>
              ))}
              {issues.length === 0
                ? <p className="mt-1 flex items-center gap-2 text-[12px] text-emerald-700"><Check className="h-4 w-4" />No blocking quality issues found.</p>
                : <ul className="mt-1 max-h-32 space-y-1 overflow-auto text-[12px] text-red-700">{issues.slice(0, 20).map((i, k) => <li key={k}>• {i}</li>)}</ul>}
            </div>
          )}
        </div>
      )}
      {source === 'demo' && <p className="mt-5 text-[12px] text-slate-500">Sample projects and employees will be added to your workspace when you continue.</p>}

      <ErrorText>{error}</ErrorText>
      <StepFooter onBack={onBack} onSkip={onNext} />
    </>
  )
}
