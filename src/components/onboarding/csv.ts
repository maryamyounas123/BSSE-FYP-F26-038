// Pure CSV helpers (no React, no network)
import type { Dataset, ImportField, Mapping, Row } from './types'

export function parseCSV(text: string): { headers: string[]; rows: Row[] } {
  const records: string[][] = []
  let record: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++ } else quoted = !quoted
    } else if (char === ',' && !quoted) { record.push(cell.trim()); cell = '' }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i++
      record.push(cell.trim()); cell = ''
      if (record.some(v => v !== '')) records.push(record)
      record = []
    } else cell += char
  }
  record.push(cell.trim())
  if (record.some(v => v !== '')) records.push(record)
  if (records.length < 2) throw new Error('CSV must contain a header row and at least one data row.')
  const headers = records[0].map((v, i) => v || `Column ${i + 1}`)
  return { headers, rows: records.slice(1).map(values => Object.fromEntries(headers.map((h, i) => [h, values[i] ?? '']))) }
}

export function normalizeDate(value: string): string | null {
  if (!value.trim()) return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return null
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function guessMapping(headers: string[], dataset: Dataset, fieldList: ImportField[]): Mapping {
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '')
  const aliases: Record<string, string[]> = dataset === 'projects' ? {
    name: ['name', 'project', 'projectname', 'title'], start_date: ['startdate', 'start'], end_date: ['enddate', 'end'], budget: ['budget', 'cost'], status: ['status', 'state'],
  } : {
    name: ['name', 'employeename', 'fullname', 'person'], role: ['role', 'jobtitle', 'designation', 'position'], department: ['department', 'team'], weekly_capacity: ['weeklycapacity', 'capacity', 'hoursperweek', 'weeklyhours'],
  }
  const result: Mapping = {}
  for (const f of fieldList) {
    const found = headers.find(h => (aliases[f.key] ?? []).includes(norm(h)))
    if (found) result[f.key] = found
  }
  return result
}

export function mapRows(rows: Row[], mapping: Mapping, fieldList: ImportField[]): Row[] {
  return rows.map(row => Object.fromEntries(fieldList.map(f => [f.key, mapping[f.key] ? row[mapping[f.key]] ?? '' : ''])))
}

export function getIssues(dataset: Dataset, mapped: Row[], mapping: Mapping, fieldList: ImportField[]): string[] {
  const issues: string[] = []
  fieldList.filter(f => f.required && !mapping[f.key]).forEach(f => issues.push(`Map the required field: ${f.label}`))
  mapped.forEach((row, index) => {
    const n = index + 2
    fieldList.filter(f => f.required).forEach(f => { if (!String(row[f.key] ?? '').trim()) issues.push(`Row ${n}: ${f.label} is missing`) })
    if (dataset === 'projects') {
      for (const key of ['start_date', 'end_date']) if (row[key] && !normalizeDate(String(row[key]))) issues.push(`Row ${n}: ${key.replace('_', ' ')} is not a valid date`)
      const s = normalizeDate(String(row.start_date ?? '')), e = normalizeDate(String(row.end_date ?? ''))
      if (s && e && e < s) issues.push(`Row ${n}: end date is before start date`)
      if (row.budget && (!Number.isFinite(Number(row.budget)) || Number(row.budget) < 0)) issues.push(`Row ${n}: budget must be a non-negative number`)
      if (row.status && !['planning', 'active', 'completed', 'on-hold'].includes(String(row.status).toLowerCase())) issues.push(`Row ${n}: status must be planning, active, completed or on-hold`)
    } else if (row.weekly_capacity && (!Number.isFinite(Number(row.weekly_capacity)) || Number(row.weekly_capacity) <= 0 || Number(row.weekly_capacity) > 168)) {
      issues.push(`Row ${n}: weekly capacity must be between 1 and 168`)
    }
  })
  return [...new Set(issues)]
}
