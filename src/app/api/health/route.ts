
import { connection, NextResponse } from 'next/server'
import { pool, runWithPublicDbContext } from '@/lib/db'

export async function GET() {
  return runWithPublicDbContext(async () => {
  
  await connection()
  try {
    await pool.query('SELECT 1')

    return NextResponse.json({
      success: true,
      message: 'Database connected successfully',
    })
  } catch (error) {
    console.error('Database connection failed:', error)

    return NextResponse.json(
      {
        success: false,
        message: 'Database connection failed',
      },
      { status: 500 }
    )
  }

    })
}
