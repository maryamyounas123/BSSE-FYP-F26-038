import { AsyncLocalStorage } from 'node:async_hooks'
import { Pool, type PoolClient, type QueryResult } from 'pg'

type TenantDbContext = {
  tenantId: number | null
  authLookup?: boolean
  tenantCreate?: boolean
}

const tenantDbContext = new AsyncLocalStorage<TenantDbContext>()

export function setTenantDbContext(tenantId: number): void {
  tenantDbContext.enterWith({ tenantId })
}

export function runWithTenantDbContext<T>(tenantId: number, callback: () => Promise<T>): Promise<T> {
  return tenantDbContext.run({ tenantId }, callback)
}

export function runWithAuthLookup<T>(callback: () => Promise<T>): Promise<T> {
  return tenantDbContext.run({ tenantId: null, authLookup: true }, callback)
}

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL is missing in environment variables')

const globalForPg = globalThis as unknown as { pgPool?: Pool }
const rawPool = globalForPg.pgPool ?? new Pool({
  connectionString,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  application_name: 'portfolioiq-web',
})

if (process.env.NODE_ENV !== 'production') globalForPg.pgPool = rawPool

async function applyTenantSettings(client: PoolClient, context: TenantDbContext): Promise<void> {
  if (context.tenantId !== null) {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [String(context.tenantId)])
  }
  await client.query("SELECT set_config('app.auth_lookup', $1, true)", [context.authLookup ? 'true' : 'false'])
  await client.query("SELECT set_config('app.tenant_create', $1, true)", [context.tenantCreate ? 'true' : 'false'])
}

function statementText(args: unknown[]): string {
  const first = args[0]
  if (typeof first === 'string') return first.trim().toUpperCase()
  if (first && typeof first === 'object' && 'text' in first && typeof first.text === 'string') {
    return first.text.trim().toUpperCase()
  }
  return ''
}

function wrapClient(client: PoolClient): PoolClient {
  let transactionOpen = false
  return new Proxy(client, {
    get(target, property) {
      if (property === 'query') {
        return async (...args: unknown[]): Promise<QueryResult> => {
          const context = tenantDbContext.getStore()
          if (!context) return (target.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)

          const statement = statementText(args)
          if (statement.startsWith('BEGIN')) {
            const result = await (target.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)
            await applyTenantSettings(target, context)
            transactionOpen = true
            return result
          }
          if (statement.startsWith('COMMIT') || statement.startsWith('ROLLBACK')) {
            const result = await (target.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)
            transactionOpen = false
            return result
          }
          if (transactionOpen) {
            return (target.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)
          }

          await target.query('BEGIN')
          try {
            await applyTenantSettings(target, context)
            const result = await (target.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)
            await target.query('COMMIT')
            return result
          } catch (error) {
            await target.query('ROLLBACK').catch(() => undefined)
            throw error
          }
        }
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  }) as PoolClient
}

async function queryWithTenantContext(...args: unknown[]): Promise<QueryResult> {
  const context = tenantDbContext.getStore()
  if (!context) return (rawPool.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)
  const client = await rawPool.connect()
  try {
    await client.query('BEGIN')
    await applyTenantSettings(client, context)
    const result = await (client.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export const pool = new Proxy(rawPool, {
  get(target, property) {
    if (property === 'query') return queryWithTenantContext
    if (property === 'connect') {
      return async (...args: unknown[]) => {
        const client = await (target.connect as (...connectArgs: unknown[]) => Promise<PoolClient>)(...args)
        return wrapClient(client)
      }
    }
    const value = Reflect.get(target, property, target)
    return typeof value === 'function' ? value.bind(target) : value
  },
}) as Pool
