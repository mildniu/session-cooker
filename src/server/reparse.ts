import { readFileSync } from 'node:fs'

import type { ProviderId } from '../shared/types'
import { configFromEnvironment } from './config'
import { openDatabase } from './db'
import { parseSession } from './session-parser'

type StoredSource = {
  sessionId: string
  provider: ProviderId
  rawPath: string
  contentSha256: string
}

const config = configFromEnvironment()
const db = openDatabase(config.databasePath)
const sources = db.query(`
  SELECT sessions.id AS sessionId, session_sources.provider, session_sources.raw_path AS rawPath,
    session_sources.content_sha256 AS contentSha256, session_sources.modified_at AS modifiedAt
  FROM sessions
  JOIN session_sources ON session_sources.id = sessions.source_id
`).all() as StoredSource[]

let refreshed = 0
let untitled = 0
let missing = 0
const reparse = db.transaction((source: StoredSource, raw: Buffer) => {
  const parsed = parseSession(source.provider, raw, source.contentSha256.slice(0, 16), '')
  db.query(`
    UPDATE sessions
    SET native_session_id = ?, title = ?, model = ?, started_at = ?, event_count = ?
    WHERE id = ?
  `).run(
    parsed.nativeSessionId, parsed.title, parsed.model, parsed.startedAt,
    parsed.events.length, source.sessionId
  )
  db.query('DELETE FROM session_events WHERE session_id = ?').run(source.sessionId)
  const insertEvent = db.query(`
    INSERT INTO session_events (session_id, sequence, role, kind, content, raw_json, start_offset, end_offset)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const event of parsed.events) insertEvent.run(
    source.sessionId, event.sequence, event.role, event.kind, event.content,
    event.rawJson, event.startOffset, event.endOffset
  )
  return parsed
})

for (const source of sources) {
  try {
    const parsed = reparse(source, readFileSync(source.rawPath))
    refreshed += 1
    if (parsed.title === '未命名会话') untitled += 1
  } catch {
    missing += 1
  }
}

console.log(`Reparsed ${refreshed} sessions; ${untitled} remain untitled; ${missing} sources could not be read.`)
db.close()
