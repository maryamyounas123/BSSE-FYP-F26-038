
import { withRequestTenant } from '@/lib/auth'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { runCsvIngestion, type ImportDataset, type ImportMode } from '@/lib/ingestion'
import { z } from 'zod'

const MAX_REQUEST_BYTES = 2 * 1024 * 1024

const cellSchema = z.union([
  z.string().max(5000),
  z.number().finite(),
  z.boolean(),
  z.null(),
])

const rowSchema = z.record(z.string().max(100), cellSchema).superRefine((row, ctx) => {
  if (Object.keys(row).length > 30) {
    ctx.addIssue({
      code: 'custom',
      message: 'Each CSV row cannot contain more than 30 columns.',
    })
  }
})

const csvSchema = z.object({
  dataset: z.enum(['projects', 'employees', 'allocations']),
  mode: z.enum(['dry_run', 'commit']),
  fileName: z.string().max(255).optional(),
  rows: z.array(rowSchema).min(1).max(1000),
}).strict()

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const authError = await authorizeApiRequest(request, 'workspace.manage')
    if (authError) return authError

    if (!hasSameOrigin(request)) {
      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
    }

    const user = await getAuthUser(request)
    if (!user) {
      return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    }

    try {
      const contentLength = Number(request.headers.get('content-length') ?? 0)
      if (contentLength > MAX_REQUEST_BYTES) {
        return NextResponse.json(
          { success: false, message: 'CSV import payload exceeds the 2 MB limit.' },
          { status: 413 },
        )
      }

      const rawBody = await request.text()
      const actualBytes = new TextEncoder().encode(rawBody).byteLength

      if (actualBytes > MAX_REQUEST_BYTES) {
        return NextResponse.json(
          { success: false, message: 'CSV import payload exceeds the 2 MB limit.' },
          { status: 413 },
        )
      }

      let body: unknown
      try {
        body = JSON.parse(rawBody)
      } catch {
        return NextResponse.json(
          { success: false, message: 'Invalid JSON request body.' },
          { status: 400 },
        )
      }

      const parsed = csvSchema.safeParse(body)
      if (!parsed.success) {
        return NextResponse.json(
          {
            success: false,
            message: 'Invalid CSV import payload. Check the file size, columns, and row values.',
            errors: parsed.error.flatten(),
          },
          { status: 400 },
        )
      }

      const result = await runCsvIngestion({
        tenantId: user.tenantId,
        actorId: user.id,
        dataset: parsed.data.dataset as ImportDataset,
        mode: parsed.data.mode as ImportMode,
        fileName: parsed.data.fileName,
        rows: parsed.data.rows,
      })

      return NextResponse.json({ success: true, result })
    } catch (error) {
      console.error('CSV import failed.')
      return NextResponse.json(
        { success: false, message: 'CSV import failed. Check the file and try again.' },
        { status: 500 },
      )
    }
  })
}
