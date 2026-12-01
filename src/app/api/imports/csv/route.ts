import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { runCsvIngestion, type ImportDataset, type ImportMode } from '@/lib/ingestion'
import { z } from 'zod'

const csvSchema = z.object({
  dataset: z.enum(['projects', 'employees', 'allocations']),
  mode: z.enum(['dry_run', 'commit']),
  fileName: z.string().max(255).optional(),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(1000),
})

export async function POST(request: NextRequest) {
  const authError = await authorizeApiRequest(request, 'workspace.manage')
  if (authError) return authError
  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })

  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })

  try {
    const body = await request.json()
    const parsed = csvSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ message: 'Invalid CSV import payload', errors: parsed.error.flatten() }, { status: 400 })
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
    console.error('CSV import error:', error)
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : 'CSV import failed.' },
      { status: 500 },
    )
  }
}
