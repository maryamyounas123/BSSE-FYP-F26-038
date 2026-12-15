
// Pure CSV helpers (no React, no network)
import type { Dataset, ImportField, Mapping, Row } from './types'

const MAX_CSV_CHARS = 2 * 1024 * 1024
const MAX_CSV_ROWS = 1000
const MAX_CSV_COLUMNS = 30

export function parseCSV(text: string): { headers: string[]; rows: Row[] } {
  if (text.length > MAX_CSV_CHARS) {
    throw new Error('CSV file is too large. Maximum allowed size is 2 MB.')
  }

  const input = text.replace(/^\uFEFF/, '')
  const records: string[][] = []
  let record: string[] = []
  let cell = ''
  let quoted = false
  let closedQuote = false

  for (let i = 0; i < input.length; i++) {
    const char = input[i]

    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          quoted = false
          closedQuote = true
        }
      } else {
        cell += char
      }
      continue
    }

    if (char === '"') {
      if (cell.length > 0 || closedQuote) {
        throw new Error('Invalid CSV: unexpected quote in an unquoted field.')
      }
      quoted = true
      continue
    }

    if (char === ',' || char === '\n' || char === '\r') {
      record.push(cell.trim())
      cell = ''
      closedQuote = false

      if (record.length > MAX_CSV_COLUMNS) {
        throw new Error(`CSV cannot contain more than ${MAX_CSV_COLUMNS} columns.`)
      }

      if (char === ',' ) continue

      if (record.some((value) => value !== '')) {
        records.push(record)
        if (records.length > MAX_CSV_ROWS + 1) {
          throw new Error(`CSV cannot contain more than ${MAX_CSV_ROWS} data rows.`)
        }
      }

      record = []
      if (char === '\r' && input[i + 1] === '\n') i++
      continue
    }

    if (closedQuote) {
      throw new Error('Invalid CSV: unexpected characters after a closing quote.')
    }

    cell += char
  }

  if (quoted) {
    throw new Error('Invalid CSV: a quoted field was not closed.')
  }

  record.push(cell.trim())

  if (record.length > MAX_CSV_COLUMNS) {
    throw new Error(`CSV cannot contain more than ${MAX_CSV_COLUMNS} columns.`)
  }

  if (record.some((value) => value !== '')) {
    records.push(record)
  }

  if (records.length < 2) {
    throw new Error('CSV must contain a header row and at least one data row.')
  }

  const headers = records[0].map((value, index) => value || `Column ${index + 1}`)
  const normalizedHeaders = headers.map((header) => header.toLowerCase())

  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    throw new Error('CSV contains duplicate column headers. Rename duplicate columns and upload again.')
  }

  const rows = records.slice(1).map((values, index) => {
    if (values.length > headers.length) {
      throw new Error(`CSV row ${index + 2} contains more values than the header row.`)
    }

    return Object.fromEntries(
      headers.map((header, columnIndex) => [header, values[columnIndex] ?? '']),
    )
  })

  return { headers, rows }
}

export function normalizeDate(value: string): string | null {
  const raw = value.trim()
  if (!raw) return null

  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (iso) {
    const year = Number(iso[1])
    const month = Number(iso[2])
    const day = Number(iso[3])
    const date = new Date(Date.UTC(year, month - 1, day))

    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null
    }

    return raw
  }

  const slash = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (slash) {
    const month = Number(slash[1])
    const day = Number(slash[2])
    const year = Number(slash[3])
    const date = new Date(Date.UTC(year, month - 1, day))

    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null
    }

    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }

  return null
}

export function guessMapping(headers: string[], dataset: Dataset, fieldList: ImportField[]): Mapping {
  const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')

  const aliases: Record<string, string[]> = dataset === 'projects'
    ? {
        name: ['name', 'project', 'projectname', 'title'],
        start_date: ['startdate', 'start'],
        end_date: ['enddate', 'end'],
        budget: ['budget', 'cost'],
        status: ['status', 'state'],
      }
    : {
        name: ['name', 'employeename', 'fullname', 'person'],
        role: ['role', 'jobtitle', 'designation', 'position'],
        department: ['department', 'team'],
        weekly_capacity: ['weeklycapacity', 'capacity', 'hoursperweek', 'weeklyhours'],
      }

  const result: Mapping = {}

  for (const field of fieldList) {
    const found = headers.find((header) => (aliases[field.key] ?? []).includes(norm(header)))
    if (found) result[field.key] = found
  }

  return result
}

export function mapRows(rows: Row[], mapping: Mapping, fieldList: ImportField[]): Row[] {
  return rows.map((row) =>
    Object.fromEntries(
      fieldList.map((field) => [
        field.key,
        mapping[field.key] ? row[mapping[field.key]] ?? '' : '',
      ]),
    ),
  )
}

export function getIssues(dataset: Dataset, mapped: Row[], mapping: Mapping, fieldList: ImportField[]): string[] {
  const issues: string[] = []

  fieldList
    .filter((field) => field.required && !mapping[field.key])
    .forEach((field) => issues.push(`Map the required field: ${field.label}`))

  mapped.forEach((row, index) => {
    const rowNumber = index + 2

    fieldList
      .filter((field) => field.required)
      .forEach((field) => {
        if (!String(row[field.key] ?? '').trim()) {
          issues.push(`Row ${rowNumber}: ${field.label} is missing`)
        }
      })

    if (dataset === 'projects') {
      for (const key of ['start_date', 'end_date']) {
        if (row[key] && !normalizeDate(String(row[key]))) {
          issues.push(`Row ${rowNumber}: ${key.replace('_', ' ')} is not a valid date`)
        }
      }

      const start = normalizeDate(String(row.start_date ?? ''))
      const end = normalizeDate(String(row.end_date ?? ''))

      if (start && end && end < start) {
        issues.push(`Row ${rowNumber}: end date is before start date`)
      }

      if (row.budget && (!Number.isFinite(Number(row.budget)) || Number(row.budget) < 0)) {
        issues.push(`Row ${rowNumber}: budget must be a non-negative number`)
      }

      if (
        row.status &&
        !['planning', 'active', 'completed', 'on-hold'].includes(String(row.status).toLowerCase())
      ) {
        issues.push(`Row ${rowNumber}: status must be planning, active, completed or on-hold`)
      }
    } else if (
      row.weekly_capacity &&
      (!Number.isInteger(Number(row.weekly_capacity)) ||
        Number(row.weekly_capacity) < 1 ||
        Number(row.weekly_capacity) > 168)
    ) {
      issues.push(`Row ${rowNumber}: weekly capacity must be between 1 and 168`)
    }
  })

  return [...new Set(issues)]
}
