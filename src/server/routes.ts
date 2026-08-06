import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { Hono, type Context } from 'hono'

import type {
  CollectorSummary,
  ProviderId,
  SessionDetail,
  SessionEvent,
  SessionSummary,
  SyncRequest,
  SyncResult
} from '../shared/types'
import {
  endWebSession,
  hashSecret,
  issueCollectorToken,
  passwordMatches,
  requireCollectorAuth,
  requireWebAuth,
  startWebSession,
  type AuthVariables
} from './auth'
import { MAX_UPLOAD_BYTES, type AppConfig } from './config'
import type { AppDatabase } from './db'
import { parseSession } from './session-parser'

type Dependencies = { config: AppConfig; db: AppDatabase }

type CollectorRow = {
  id: string
  name: string
  created_at: number
  last_seen_at: number | null
  active_source_count: number
}

type SessionRow = {
  id: string
  provider: ProviderId
  title: string
  model: string | null
  native_session_id: string
  event_count: number
  updated_at: number
  collector_name: string
}

type DetailRow = SessionRow & {
  source_key: string
  content_sha256: string
  raw_size: number
}

type EventRow = {
  id: number
  sequence: number
  role: SessionEvent['role']
  kind: SessionEvent['kind']
  content: string | null
  raw_json: string
  start_offset: number
  end_offset: number
}

export function createApi({ config, db }: Dependencies): Hono<{ Variables: AuthVariables }> {
  const api = new Hono<{ Variables: AuthVariables }>()

  api.post('/auth/login', async (context) => {
    const input = await jsonBody<{ password?: unknown }>(context)
    if (!input || typeof input.password !== 'string' || !passwordMatches(input.password, config.password)) {
      return context.json({ error: 'Password is incorrect.' }, 401)
    }
    startWebSession(context, db, config)
    return context.json({ ok: true })
  })

  api.post('/auth/logout', (context) => {
    endWebSession(context, db)
    return context.json({ ok: true })
  })

  api.get('/auth/me', requireWebAuth(db), (context) => context.json({ authenticated: true }))

  api.use('/sessions', requireWebAuth(db))
  api.use('/sessions/*', requireWebAuth(db))
  api.use('/collectors', requireWebAuth(db))
  api.use('/collectors/*', requireWebAuth(db))

  api.get('/sessions', (context) => {
    const provider = context.req.query('provider')
    const search = context.req.query('q')?.trim().toLowerCase() ?? ''
    const validProvider = provider === 'codex' || provider === 'claude' ? provider : ''
    const rows = db.query(`
      SELECT sessions.id, sessions.provider, sessions.title, sessions.model,
        sessions.native_session_id, sessions.event_count, sessions.updated_at,
        collectors.name AS collector_name
      FROM sessions
      JOIN session_sources ON session_sources.id = sessions.source_id
      JOIN collectors ON collectors.id = session_sources.collector_id
      WHERE (? = '' OR sessions.provider = ?)
        AND (? = '' OR lower(sessions.title) LIKE '%' || ? || '%')
      ORDER BY sessions.updated_at DESC
      LIMIT 200
    `).all(validProvider, validProvider, search, search) as SessionRow[]
    return context.json(rows.map(sessionSummary))
  })

  api.get('/sessions/:id', (context) => {
    const row = db.query(`
      SELECT sessions.id, sessions.provider, sessions.title, sessions.model,
        sessions.native_session_id, sessions.event_count, sessions.updated_at,
        collectors.name AS collector_name, session_sources.source_key,
        session_sources.content_sha256, session_sources.raw_size
      FROM sessions
      JOIN session_sources ON session_sources.id = sessions.source_id
      JOIN collectors ON collectors.id = session_sources.collector_id
      WHERE sessions.id = ?
    `).get(context.req.param('id')) as DetailRow | null
    if (!row) return context.json({ error: 'Session was not found.' }, 404)
    const events = db.query(`
      SELECT id, sequence, role, kind, content, raw_json, start_offset, end_offset
      FROM session_events WHERE session_id = ? ORDER BY sequence
    `).all(row.id) as EventRow[]
    const detail: SessionDetail = {
      ...sessionSummary(row),
      sourceKey: row.source_key,
      rawDigest: row.content_sha256,
      rawSize: row.raw_size,
      events: events.map((event) => ({
        id: event.id,
        sequence: event.sequence,
        role: event.role,
        kind: event.kind,
        content: event.content,
        rawJson: event.raw_json,
        startOffset: event.start_offset,
        endOffset: event.end_offset
      }))
    }
    return context.json(detail)
  })

  api.get('/collectors', (context) => {
    const rows = db.query(`
      SELECT collectors.id, collectors.name, collectors.created_at, collectors.last_seen_at,
        COUNT(session_sources.id) AS active_source_count
      FROM collectors
      LEFT JOIN session_sources ON session_sources.collector_id = collectors.id
      WHERE collectors.revoked_at IS NULL
      GROUP BY collectors.id
      ORDER BY collectors.created_at DESC
    `).all() as CollectorRow[]
    const collectors: CollectorSummary[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
      activeSourceCount: row.active_source_count
    }))
    return context.json(collectors)
  })

  api.post('/collectors', async (context) => {
    const input = await jsonBody<{ name?: unknown }>(context)
    const name = typeof input?.name === 'string' ? input.name.trim() : ''
    if (name.length < 2 || name.length > 80) {
      return context.json({ error: 'Collector name must contain 2 to 80 characters.' }, 400)
    }
    const token = issueCollectorToken()
    try {
      const id = randomUUID()
      db.query('INSERT INTO collectors (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)')
        .run(id, name, hashSecret(token), Date.now())
      return context.json({ id, name, token }, 201)
    } catch {
      return context.json({ error: 'A collector with that name already exists.' }, 409)
    }
  })

  api.post('/collectors/:id/token', (context) => {
    const id = context.req.param('id')
    const token = issueCollectorToken()
    const result = db.query('UPDATE collectors SET token_hash = ? WHERE id = ? AND revoked_at IS NULL')
      .run(hashSecret(token), id)
    if (result.changes === 0) return context.json({ error: 'Collector was not found.' }, 404)
    return context.json({ token })
  })

  api.delete('/collectors/:id', (context) => {
    const result = db.query('UPDATE collectors SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(Date.now(), context.req.param('id'))
    if (result.changes === 0) return context.json({ error: 'Collector was not found.' }, 404)
    return context.json({ ok: true })
  })

  api.post('/collector/sync', requireCollectorAuth(db), async (context) => {
    const contentLength = Number(context.req.header('content-length') ?? '0')
    if (contentLength > MAX_UPLOAD_BYTES * 2) {
      return context.json({ error: 'Upload body exceeds the configured limit.' }, 413)
    }
    const input = await jsonBody<SyncRequest>(context)
    const validation = validateSyncRequest(input)
    if (!validation.ok) return context.json({ error: validation.error }, 400)
    if (!input) return context.json({ error: 'A JSON sync request is required.' }, 400)
    const request = input

    const collectorId = context.get('collectorId')
    const existing = db.query(`
      SELECT source_key, content_sha256, session_id FROM sync_requests
      WHERE collector_id = ? AND request_id = ?
    `).get(collectorId, request.requestId) as { source_key: string; content_sha256: string; session_id: string } | null
    if (existing) {
      if (existing.source_key !== request.sourceKey || existing.content_sha256 !== request.contentSha256) {
        return context.json({ error: 'Request identity was reused for different content.' }, 409)
      }
      return context.json({ sessionId: existing.session_id, duplicate: true, eventCount: eventCount(db, existing.session_id) } satisfies SyncResult)
    }

    const raw = Buffer.from(request.contentBase64, 'base64')
    const digest = createHash('sha256').update(raw).digest('hex')
    if (digest !== request.contentSha256) return context.json({ error: 'Content digest does not match upload bytes.' }, 400)
    if (raw.length === 0 || raw.length > MAX_UPLOAD_BYTES) {
      return context.json({ error: 'Raw session content exceeds the configured limit.' }, 413)
    }
    if (raw.at(-1) !== 10) {
      return context.json({ error: 'The upload must end at a complete newline boundary.' }, 400)
    }

    const rawPath = await persistRaw(config, digest, raw)
    const source = db.query('SELECT id, session_id FROM session_sources WHERE collector_id = ? AND source_key = ?')
      .get(collectorId, request.sourceKey) as { id: string; session_id: string } | null
    const sourceId = source?.id ?? randomUUID()
    const sessionId = source?.session_id ?? randomUUID()
    const parsed = parseSession(request.provider, raw, digest.slice(0, 16), request.displayName)
    persistSync(db, {
      collectorId,
      sourceId,
      sessionId,
      request,
      rawPath,
      rawSize: raw.length,
      parsed
    })
    return context.json({ sessionId, duplicate: false, eventCount: parsed.events.length } satisfies SyncResult, 201)
  })

  return api
}

function sessionSummary(row: SessionRow): SessionSummary {
  return {
    id: row.id,
    provider: row.provider,
    title: row.title,
    model: row.model,
    nativeSessionId: row.native_session_id,
    eventCount: row.event_count,
    updatedAt: row.updated_at,
    collectorName: row.collector_name
  }
}

async function jsonBody<T>(context: Context): Promise<T | null> {
  try {
    return await context.req.json<T>()
  } catch {
    return null
  }
}

function validateSyncRequest(input: SyncRequest | null): { ok: true } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: 'A JSON sync request is required.' }
  if (typeof input.requestId !== 'string' || !/^[a-f0-9]{64}$/.test(input.requestId)) return { ok: false, error: 'Request ID is invalid.' }
  if (typeof input.sourceKey !== 'string' || input.sourceKey.length < 1 || input.sourceKey.length > 500) return { ok: false, error: 'Source key is invalid.' }
  if (input.provider !== 'codex' && input.provider !== 'claude') return { ok: false, error: 'Provider is invalid.' }
  if (typeof input.displayName !== 'string' || input.displayName.length < 1 || input.displayName.length > 200) return { ok: false, error: 'Display name is invalid.' }
  if (!Number.isFinite(input.modifiedAt) || input.modifiedAt < 0) return { ok: false, error: 'Modified time is invalid.' }
  if (typeof input.contentSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.contentSha256)) return { ok: false, error: 'Content digest is invalid.' }
  if (typeof input.contentBase64 !== 'string' || input.contentBase64.length > MAX_UPLOAD_BYTES * 2) return { ok: false, error: 'Upload body is invalid.' }
  return { ok: true }
}

async function persistRaw(config: AppConfig, digest: string, raw: Buffer): Promise<string> {
  mkdirSync(config.rawDir, { recursive: true })
  const path = join(config.rawDir, `${digest}.jsonl`)
  if (existsSync(path)) return path
  const temporaryPath = join(config.rawDir, `.${digest}.${randomUUID()}.tmp`)
  await Bun.write(temporaryPath, raw)
  try {
    renameSync(temporaryPath, path)
  } catch (error) {
    if (!existsSync(path)) throw error
  }
  return path
}

function persistSync(
  db: AppDatabase,
  input: {
    collectorId: string
    sourceId: string
    sessionId: string
    request: SyncRequest
    rawPath: string
    rawSize: number
    parsed: ReturnType<typeof parseSession>
  }
): void {
  const now = Date.now()
  const write = db.transaction(() => {
    db.query(`
      INSERT INTO session_sources (
        id, collector_id, source_key, provider, display_name, content_sha256,
        raw_path, raw_size, modified_at, received_at, session_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(collector_id, source_key) DO UPDATE SET
        provider = excluded.provider, display_name = excluded.display_name,
        content_sha256 = excluded.content_sha256, raw_path = excluded.raw_path,
        raw_size = excluded.raw_size, modified_at = excluded.modified_at,
        received_at = excluded.received_at
    `).run(
      input.sourceId, input.collectorId, input.request.sourceKey, input.request.provider,
      input.request.displayName, input.request.contentSha256, input.rawPath, input.rawSize,
      input.request.modifiedAt, now, input.sessionId
    )
    db.query(`
      INSERT INTO sessions (id, source_id, provider, native_session_id, title, model, started_at, updated_at, event_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        provider = excluded.provider, native_session_id = excluded.native_session_id,
        title = excluded.title, model = excluded.model, started_at = excluded.started_at,
        updated_at = excluded.updated_at, event_count = excluded.event_count
    `).run(
      input.sessionId, input.sourceId, input.request.provider, input.parsed.nativeSessionId,
      input.parsed.title, input.parsed.model, input.parsed.startedAt,
      input.request.modifiedAt, input.parsed.events.length
    )
    db.query('DELETE FROM session_events WHERE session_id = ?').run(input.sessionId)
    const insertEvent = db.query(`
      INSERT INTO session_events (session_id, sequence, role, kind, content, raw_json, start_offset, end_offset)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const event of input.parsed.events) {
      insertEvent.run(
        input.sessionId, event.sequence, event.role, event.kind, event.content,
        event.rawJson, event.startOffset, event.endOffset
      )
    }
    db.query(`
      INSERT INTO sync_requests (collector_id, request_id, source_key, content_sha256, session_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(input.collectorId, input.request.requestId, input.request.sourceKey, input.request.contentSha256, input.sessionId, now)
    db.query('UPDATE collectors SET last_seen_at = ? WHERE id = ?').run(now, input.collectorId)
  })
  write()
}

function eventCount(db: AppDatabase, sessionId: string): number {
  const row = db.query('SELECT COUNT(*) AS count FROM session_events WHERE session_id = ?').get(sessionId) as { count: number }
  return row.count
}
