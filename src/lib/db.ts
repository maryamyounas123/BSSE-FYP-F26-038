import { AsyncLocalStorage } from 'node:async_hooks'
import { Pool, PoolClient, QueryResult } from 'pg'

type TenantDbContext = {
  tenantId: number | null
  authLookup?: boolean
  tenantCreate?: boolean
}

const tenantStorage = new AsyncLocalStorage<TenantDbContext>()

export function getTenantDbContext(): TenantDbContext | undefined {
  return tenantStorage.getStore()
}

export function runWithTenantDbContext<T>(
  tenantId: number,
  callback: () => T,
): T {
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error('Invalid tenant ID')
  }

  return tenantStorage.run({ tenantId }, callback)
}

export function runWithAuthLookup<T>(callback: () => T): T {
  return tenantStorage.run(
    { tenantId: null, authLookup: true },
    callback,
  )
}

export function runWithTenantCreate<T>(callback: () => T): T {
  return tenantStorage.run(
    { tenantId: null, tenantCreate: true },
    callback,
  )
}

export function setTenantDbContext(tenantId: number): void {
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error('Invalid tenant ID')
  }

  tenantStorage.enterWith({ tenantId })
}

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  throw new Error('DATABASE_URL is not configured')
}

const globalForPool = globalThis as unknown as {
  portfolioPool?: Pool
}

const pool =
  globalForPool.portfolioPool ??
  new Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  })

if (process.env.NODE_ENV !== 'production') {
  globalForPool.portfolioPool = pool
}

function assertContext(context: TenantDbContext | undefined): TenantDbContext {
  if (!context) {
    throw new Error('Tenant DB context is missing')
  }

  const isAuthLookup = context.authLookup === true
  const isTenantCreate = context.tenantCreate === true

  if (isAuthLookup && isTenantCreate) {
    throw new Error('Invalid database context')
  }

  if (context.tenantId === null) {
    if (!isAuthLookup && !isTenantCreate) {
      throw new Error('Tenant DB context is missing')
    }

    return context
  }

  if (
    !Number.isInteger(context.tenantId) ||
    context.tenantId < 0 ||
    isAuthLookup ||
    isTenantCreate
  ) {
    throw new Error('Invalid tenant DB context')
  }

  return context
}

function sameContext(
  first: TenantDbContext,
  second: TenantDbContext,
): boolean {
  return (
    first.tenantId === second.tenantId &&
    first.authLookup === second.authLookup &&
    first.tenantCreate === second.tenantCreate
  )
}

async function applyTenantSettings(
  client: PoolClient,
  context: TenantDbContext,
): Promise<void> {
  await client.query(
    `SELECT
       set_config('app.tenant_id', $1, true),
       set_config('app.auth_lookup', $2, true),
       set_config('app.tenant_create', $3, true)`,
    [
      context.tenantId === null ? '' : String(context.tenantId),
      context.authLookup ? 'true' : 'false',
      context.tenantCreate ? 'true' : 'false',
    ],
  )
}

function getStatementText(
  query: string | { text?: string },
): string {
  return typeof query === 'string' ? query.trim() : (query.text ?? '').trim()
}

function isBeginStatement(statement: string): boolean {
  return /^(BEGIN|START\s+TRANSACTION)\b/i.test(statement)
}

function isCommitStatement(statement: string): boolean {
  return /^COMMIT(?:\s+(?:WORK|TRANSACTION))?\s*;?$/i.test(statement)
}

function isRollbackStatement(statement: string): boolean {
  return /^ROLLBACK(?:\s+(?:WORK|TRANSACTION))?\s*;?$/i.test(statement)
}

function wrapClient(client: PoolClient): PoolClient {
  const target = client
  let transactionOpen = false
  let transactionContext: TenantDbContext | undefined

  const wrapped = new Proxy(target, {
    get(original, property) {
      if (property === 'query') {
        return async (...args: unknown[]) => {
          const context = assertContext(tenantStorage.getStore())
          const query = args[0] as string | { text?: string }
          const statement = getStatementText(query)

          if (transactionOpen) {
            if (
              !transactionContext ||
              !sameContext(context, transactionContext)
            ) {
              throw new Error(
                'Tenant DB context cannot change during an active transaction',
              )
            }

            if (isBeginStatement(statement)) {
              throw new Error('A transaction is already active')
            }

            if (isCommitStatement(statement)) {
              try {
                const result = await (original.query as (...a: unknown[]) => Promise<unknown>)(...args)
                transactionOpen = false
                transactionContext = undefined
                return result
              } catch (error) {
                throw error
              }
            }

            if (isRollbackStatement(statement)) {
              try {
                const result = await (original.query as (...a: unknown[]) => Promise<unknown>)(...args)
                transactionOpen = false
                transactionContext = undefined
                return result
              } catch (error) {
                throw error
              }
            }

            return (original.query as (...a: unknown[]) => Promise<unknown>)(...args)
          }

          if (isCommitStatement(statement) || isRollbackStatement(statement)) {
            throw new Error('No active transaction')
          }

          if (isBeginStatement(statement)) {
            const result = await (original.query as (...a: unknown[]) => Promise<unknown>)(...args)

            transactionOpen = true
            transactionContext = context

            try {
              await applyTenantSettings(target, context)
              return result
            } catch (error) {
              try {
                await original.query('ROLLBACK')
              } catch {
                // Preserve the original error.
              }

              transactionOpen = false
              transactionContext = undefined
              throw error
            }
          }

          await original.query('BEGIN')

          try {
            await applyTenantSettings(target, context)
            const result = await (original.query as (...a: unknown[]) => Promise<unknown>)(...args)
            await original.query('COMMIT')
            return result
          } catch (error) {
            try {
              await original.query('ROLLBACK')
            } catch {
              // Preserve the original error.
            }

            throw error
          }
        }
      }

      if (property === 'release') {
        return (...args: unknown[]) => {
          if (transactionOpen) {
            transactionOpen = false
            transactionContext = undefined
            return target.release(new Error('Client released with an active transaction'))
          }

          return target.release(args[0] as Error | boolean | undefined)
        }
      }

      const value = Reflect.get(original, property, original)

      return typeof value === 'function'
        ? value.bind(original)
        : value
    },
  })

  return wrapped
}

async function queryWithTenantContext(
  text: string,
  values?: unknown[],
): Promise<QueryResult> {
  const context = assertContext(tenantStorage.getStore())
  const client = await pool.connect()

  try {
    await client.query('BEGIN')
    await applyTenantSettings(client, context)

    const result = await client.query(text, values)

    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // Preserve the original error.
    }

    throw error
  } finally {
    client.release()
  }
}

const tenantAwarePool = new Proxy(pool, {
  get(target, property) {
    if (property === 'query') {
      return (
        text: string | { text?: string },
        values?: unknown[],
      ) => {
        const statement = getStatementText(text)

        if (isBeginStatement(statement) || isCommitStatement(statement) || isRollbackStatement(statement)) {
          throw new Error(
            'Explicit transaction statements must use a connected client',
          )
        }

        return queryWithTenantContext(
          typeof text === 'string' ? text : text.text ?? '',
          values,
        )
      }
    }

    if (property === 'connect') {
      return async (...args: unknown[]) => {
        const client = await (target.connect as (...a: unknown[]) => Promise<PoolClient>)(...args)
        return wrapClient(client)
      }
    }

    const value = Reflect.get(target, property, target)

    return typeof value === 'function'
      ? value.bind(target)
      : value
  },
}) as Pool

export { tenantAwarePool as pool }

/** Raw (non-tenant-scoped) pool for administrative/schema queries only. */
export { pool as rawPool }

export function runWithPublicDbContext<T>(callback: () => T): T {
  return tenantStorage.run({ tenantId: 0 }, callback)
}