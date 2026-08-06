import type { ProviderId, SessionEvent } from '../shared/types'

type ParsedSession = {
  nativeSessionId: string
  title: string
  model: string | null
  startedAt: number | null
  events: Omit<SessionEvent, 'id'>[]
}

type JsonRecord = Record<string, unknown>

export function parseSession(
  provider: ProviderId,
  source: Buffer,
  fallbackId: string,
  fallbackTitle: string
): ParsedSession {
  const events: Omit<SessionEvent, 'id'>[] = []
  let nativeSessionId: string | null = null
  let model: string | null = null
  let startedAt: number | null = null
  let generatedTitle: string | null = null
  let conversationTitle: string | null = null
  let offset = 0

  for (const line of source.toString('utf8').split('\n')) {
    const lineBytes = Buffer.byteLength(line)
    const hasNewline = offset + lineBytes < source.length
    const endOffset = offset + lineBytes + (hasNewline ? 1 : 0)
    if (!line.trim()) {
      offset = endOffset
      continue
    }

    try {
      const record = asRecord(JSON.parse(line))
      nativeSessionId ??= findString(record, ['sessionId', 'session_id', 'id'])
        ?? findString(asRecord(record.payload), ['sessionId', 'session_id', 'id'])
      model ??= findString(record, ['model'])
        ?? findString(asRecord(record.message), ['model'])
        ?? findString(asRecord(record.payload), ['model'])
      startedAt ??= findTimestamp(record)
      const content = extractContent(record)
      const role = eventRole(record)
      const kind = eventKind(record, role)
      const explicitTitle = findTitle(record)
      if (explicitTitle) {
        generatedTitle = explicitTitle
      }
      if (!conversationTitle && role === 'user' && content) {
        conversationTitle = normaliseTitle(content)
      }
      events.push({
        sequence: events.length + 1,
        role,
        kind,
        content,
        rawJson: line,
        startOffset: offset,
        endOffset
      })
    } catch {
      events.push({
        sequence: events.length + 1,
        role: 'unknown',
        kind: 'unknown',
        content: null,
        rawJson: line,
        startOffset: offset,
        endOffset
      })
    }
    offset = endOffset
  }

  return {
    nativeSessionId: nativeSessionId ?? `${provider}-${fallbackId}`,
    // An explicit provider title is more useful than a JSONL filename. The first
    // meaningful user message is retained as the provider-neutral fallback.
    title: generatedTitle ?? conversationTitle ?? '未命名会话',
    model,
    startedAt,
    events
  }
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : {}
}

function findString(record: JsonRecord, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return null
}

function findTimestamp(record: JsonRecord): number | null {
  for (const key of ['timestamp', 'createdAt', 'created_at']) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value < 10_000_000_000 ? value * 1000 : value
    }
    if (typeof value === 'string') {
      const timestamp = Date.parse(value)
      if (!Number.isNaN(timestamp)) return timestamp
    }
  }
  return null
}

function extractContent(record: JsonRecord): string | null {
  const payload = asRecord(record.payload)
  const message = asRecord(record.message)
  const payloadMessage = asRecord(payload.message)
  const direct = readContent(record.content)
    ?? readContent(record.text)
    ?? readContent(message.content)
    ?? readContent(payload.content)
    ?? readContent(payload.text)
    ?? readContent(payloadMessage.content)
  if (direct) return direct
  return null
}

function readContent(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value
  if (!Array.isArray(value)) return null
  return value
    .map((part) => {
      if (typeof part === 'string') return part
      const item = asRecord(part)
      return typeof item.text === 'string'
        ? item.text
        : typeof item.content === 'string'
          ? item.content
          : ''
    })
    .join('')
    .trim() || null
}

function eventRole(record: JsonRecord): SessionEvent['role'] {
  const payload = asRecord(record.payload)
  const message = asRecord(record.message)
  const candidates = [record.type, record.role, message.role, payload.role, asRecord(payload.message).role]
    .map((value) => String(value ?? '').toLowerCase())
  if (candidates.some((value) => value.includes('user') || value === 'human')) return 'user'
  if (candidates.some((value) => value.includes('assistant'))) return 'assistant'
  if (candidates.some((value) => value.includes('tool'))) return 'tool'
  if (candidates.some((value) => value.includes('system') || value.includes('meta'))) return 'system'
  return 'unknown'
}

function findTitle(record: JsonRecord): string | null {
  const title = findString(record, ['customTitle', 'custom_title', 'aiTitle', 'ai_title', 'title'])
    ?? findString(asRecord(record.payload), ['customTitle', 'custom_title', 'aiTitle', 'ai_title', 'title'])
  return title ? normaliseTitle(title) : null
}

function normaliseTitle(value: string): string | null {
  const title = value.replaceAll(/\s+/g, ' ').trim().slice(0, 120)
  return title || null
}

function eventKind(record: JsonRecord, role: SessionEvent['role']): SessionEvent['kind'] {
  const type = String(record.type ?? '').toLowerCase()
  if (type.includes('tool_result') || type.includes('toolresult')) return 'tool_result'
  if (type.includes('tool') && role === 'assistant') return 'tool_call'
  if (role === 'user' || role === 'assistant') return 'message'
  if (role === 'system') return 'metadata'
  return 'unknown'
}
