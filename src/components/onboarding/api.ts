// Every network call of the onboarding flow lives here. Screens never call fetch() themselves.
import type { Dataset, Invite, Options, Row, Settings } from './types'
import { normalizeDate } from './csv'

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.message || 'Request failed')
  return body as T
}
const json = (method: string, data: unknown): RequestInit => ({ method, body: JSON.stringify(data) })

export const onboardingApi = {
  getOptions: () => request<{ options: Options }>('/api/onboarding/options').then(r => r.options),

  signup: (data: { companyName: string; name: string; email: string; password: string }) =>
    request<{ success: boolean; workspaceSlug: string }>('/api/auth/signup', json('POST', data)),
  login: (email: string, password: string, workspaceSlug?: string) =>
    request('/api/auth/login', json('POST', { email, password, role: 'Admin', rememberMe: true, workspaceSlug })),
  seedDemoData: () => request<{ success: boolean; counts: { people: number; projects: number; allocations: number } }>('/api/onboarding/demo-data', json('POST', {})),

  getSettings: () => request<{ settings: Settings }>('/api/onboarding/settings').then(r => r.settings),
  saveSettings: (data: Partial<Settings>) => request('/api/onboarding/settings', json('PUT', data)),

  getDemoData: () => request<{ demo: Record<Dataset, Row[]> }>('/api/onboarding/demo-data').then(r => r.demo),

  listInvites: () => request<{ invites: Invite[] }>('/api/onboarding/invites').then(r => r.invites),
  addInvite: (email: string, role: string) =>
    request<{ invite: Invite; inviteUrl: string; emailSent: boolean }>('/api/onboarding/invites', json('POST', { email, role })).then(r => ({ ...r.invite, inviteUrl: r.inviteUrl, emailSent: r.emailSent })),
  removeInvite: (id: number) => request(`/api/onboarding/invites?id=${id}`, { method: 'DELETE' }),

  // Uses your existing /api/projects and /api/employees routes
  async importRecords(dataset: Dataset, rows: Row[]) {
    let ok = 0, fail = 0
    for (const row of rows) {
      const payload = dataset === 'projects' ? {
        name: String(row.name).trim(), start_date: normalizeDate(String(row.start_date ?? '')), end_date: normalizeDate(String(row.end_date ?? '')),
        budget: row.budget ? Number(row.budget) : null, status: row.status ? String(row.status).toLowerCase() : 'planning',
      } : {
        name: String(row.name).trim(), role: String(row.role).trim(), department: String(row.department).trim(), weekly_capacity: Number(row.weekly_capacity),
      }
      try { await request(dataset === 'projects' ? '/api/projects' : '/api/employees', json('POST', payload)); ok++ } catch { fail++ }
    }
    return { ok, fail }
  },
}
