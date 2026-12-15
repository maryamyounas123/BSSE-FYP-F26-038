type DatabaseErrorFields = {
  code?: unknown
  column?: unknown
  table?: unknown
  detail?: unknown
  hint?: unknown
}

export function logApiError(context: string, error: unknown): void {
  const fields = (
    typeof error === 'object' && error !== null ? error : {}
  ) as DatabaseErrorFields
  const message =
    error instanceof Error ? error.message : String(error)

  console.error(context, {
    message,
    code: typeof fields.code === 'string' ? fields.code : null,
    column: typeof fields.column === 'string' ? fields.column : null,
    table: typeof fields.table === 'string' ? fields.table : null,
    detail: typeof fields.detail === 'string' ? fields.detail : null,
    hint: typeof fields.hint === 'string' ? fields.hint : null,
  })
}
