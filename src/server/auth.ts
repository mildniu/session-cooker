import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { getCookie, setCookie } from 'hono/cookie'
import type { Context, MiddlewareHandler } from 'hono'

import type { AppDatabase } from './db'
import type { AppConfig } from './config'

export type AuthVariables = {
  collectorId: string
}

type SessionRow = { id: string }
type CollectorRow = { id: string }

export function hashSecret(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function issueCollectorToken(): string {
  return randomBytes(32).toString('base64url')
}

export function requireWebAuth(db: AppDatabase): MiddlewareHandler {
  return async (context, next) => {
    const sessionId = getCookie(context, 'session-cooker')
    const row = sessionId
      ? db.query('SELECT id FROM web_sessions WHERE id = ? AND expires_at > ?').get(sessionId, Date.now()) as SessionRow | null
      : null
    if (!row) return context.json({ error: 'Please sign in to continue.' }, 401)
    await next()
  }
}

export function requireCollectorAuth(db: AppDatabase): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (context, next) => {
    const authorization = context.req.header('authorization')
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null
    if (!token) return context.json({ error: 'Collector token is required.' }, 401)
    const row = db.query(
      'SELECT id FROM collectors WHERE token_hash = ? AND revoked_at IS NULL'
    ).get(hashSecret(token)) as CollectorRow | null
    if (!row) return context.json({ error: 'Collector token is invalid or revoked.' }, 401)
    context.set('collectorId', row.id)
    await next()
  }
}

export function passwordMatches(candidate: string, expected: string): boolean {
  const candidateBytes = Buffer.from(candidate)
  const expectedBytes = Buffer.from(expected)
  return candidateBytes.length === expectedBytes.length
    && timingSafeEqual(candidateBytes, expectedBytes)
}

export function startWebSession(context: Context, db: AppDatabase, config: AppConfig): void {
  const id = randomBytes(32).toString('base64url')
  db.query('INSERT INTO web_sessions (id, expires_at) VALUES (?, ?)').run(id, Date.now() + 2_592_000_000)
  setCookie(context, 'session-cooker', id, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: config.secureCookies,
    path: '/',
    maxAge: 2_592_000
  })
}

export function endWebSession(context: Context, db: AppDatabase): void {
  const id = getCookie(context, 'session-cooker')
  if (id) db.query('DELETE FROM web_sessions WHERE id = ?').run(id)
  setCookie(context, 'session-cooker', '', { httpOnly: true, path: '/', maxAge: 0 })
}
