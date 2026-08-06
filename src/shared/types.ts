export type ProviderId = 'codex' | 'claude'

// A 32 MiB ceiling covers long coding sessions while keeping one-user uploads bounded.
export const MAX_SESSION_BYTES = 32 * 1024 * 1024

export type SessionEvent = {
  id: number
  sequence: number
  role: 'user' | 'assistant' | 'tool' | 'system' | 'unknown'
  kind: 'message' | 'tool_call' | 'tool_result' | 'metadata' | 'unknown'
  content: string | null
  rawJson: string
  startOffset: number
  endOffset: number
}

export type SessionSummary = {
  id: string
  provider: ProviderId
  title: string
  model: string | null
  nativeSessionId: string
  eventCount: number
  updatedAt: number
  collectorName: string
}

export type SessionDetail = SessionSummary & {
  sourceKey: string
  rawDigest: string
  rawSize: number
  events: SessionEvent[]
}

export type CollectorSummary = {
  id: string
  name: string
  createdAt: number
  lastSeenAt: number | null
  activeSourceCount: number
}

export type ApiError = {
  error: string
}

export type SyncRequest = {
  requestId: string
  sourceKey: string
  provider: ProviderId
  displayName: string
  modifiedAt: number
  contentSha256: string
  contentBase64: string
}

export type SyncResult = {
  sessionId: string
  duplicate: boolean
  eventCount: number
}
