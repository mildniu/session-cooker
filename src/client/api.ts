import type { CollectorSummary, SessionDetail, SessionSummary } from '../shared/types'

export class ApiClientError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    ...init
  })
  const body = await response.json().catch(() => ({})) as T | { error?: string }
  if (!response.ok) throw new ApiClientError(response.status, (body as { error?: string }).error ?? 'The request failed.')
  return body as T
}

export const api = {
  me: () => request<{ authenticated: true }>('/api/auth/me'),
  login: (password: string) => request<{ ok: true }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ password }) }),
  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST', body: '{}' }),
  sessions: (provider: string, query: string) => request<SessionSummary[]>(`/api/sessions?${new URLSearchParams({ provider, q: query })}`),
  session: (id: string) => request<SessionDetail>(`/api/sessions/${id}`),
  collectors: () => request<CollectorSummary[]>('/api/collectors'),
  createCollector: (name: string) => request<{ id: string; name: string; token: string }>('/api/collectors', { method: 'POST', body: JSON.stringify({ name }) }),
  rotateCollectorToken: (id: string) => request<{ token: string }>(`/api/collectors/${id}/token`, { method: 'POST', body: '{}' }),
  revokeCollector: (id: string) => request<{ ok: true }>(`/api/collectors/${id}`, { method: 'DELETE' })
}
