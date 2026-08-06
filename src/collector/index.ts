import { createHash } from 'node:crypto'
import { type Dirent, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { homedir } from 'node:os'

import { MAX_SESSION_BYTES, type ProviderId, type SyncRequest, type SyncResult } from '../shared/types'

type CollectorState = { acknowledged: Record<string, string> }

class TerminalSyncError extends Error {}

const serverUrl = requiredEnvironment('SESSION_COOKER_SERVER_URL')
const collectorToken = requiredEnvironment('SESSION_COOKER_COLLECTOR_TOKEN')
const statePath = process.env.SESSION_COOKER_STATE_PATH
  ?? join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'session-cooker', 'collector-state.json')
const scanIntervalSeconds = positiveNumber(process.env.SESSION_COOKER_SCAN_INTERVAL_SECONDS, 30)

async function main(): Promise<void> {
  if (Bun.argv.includes('--watch')) {
    for (;;) {
      await runOnce()
      await delay(scanIntervalSeconds * 1000)
    }
  }
  await runOnce()
}

async function runOnce(): Promise<void> {
  const state = loadState()
  let attempted = 0
  let uploaded = 0
  const roots: Array<{ provider: ProviderId; root: string | undefined }> = [
    { provider: 'codex', root: process.env.SESSION_COOKER_CODEX_ROOT ?? join(homedir(), '.codex', 'sessions') },
    { provider: 'claude', root: process.env.SESSION_COOKER_CLAUDE_ROOT ?? join(homedir(), '.claude', 'projects') }
  ]

  for (const { provider, root } of roots) {
    if (!root || !existsSync(root)) continue
    for (const path of findJsonlFiles(root)) {
      const sourceKey = `${provider}:${relative(root, path)}`
      const prepared = prepareSource(path)
      if (!prepared) continue
      if (state.acknowledged[sourceKey] === prepared.sha256) continue
      attempted += 1
      const request: SyncRequest = {
        requestId: digest(`${sourceKey}:${prepared.sha256}`),
        sourceKey,
        provider,
        displayName: basename(path),
        modifiedAt: prepared.modifiedAt,
        contentSha256: prepared.sha256,
        contentBase64: prepared.content.toString('base64')
      }
      await uploadWithRetry(request)
      state.acknowledged[sourceKey] = prepared.sha256
      saveState(state)
      uploaded += 1
    }
  }
  console.info(`session-cooker collector: ${uploaded}/${attempted} changed sources acknowledged`)
}

function findJsonlFiles(root: string): string[] {
  const files: string[] = []
  const visit = (directory: string): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(directory, { withFileTypes: true, encoding: 'utf8' }) as Dirent[]
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(path)
    }
  }
  visit(root)
  return files.sort()
}

function prepareSource(path: string): { content: Buffer; sha256: string; modifiedAt: number } | null {
  try {
    const stat = statSync(path)
    if (stat.size === 0 || stat.size > MAX_SESSION_BYTES) {
      console.warn(`Skipping ${basename(path)}: source is empty or exceeds ${MAX_SESSION_BYTES} bytes`)
      return null
    }
    const source = readFileSync(path)
    const lastNewline = source.lastIndexOf(10)
    if (lastNewline < 0) return null
    const content = source.subarray(0, lastNewline + 1)
    if (content.length === 0 || content.length > MAX_SESSION_BYTES) return null
    return { content, sha256: digest(content), modifiedAt: Math.round(stat.mtimeMs) }
  } catch {
    console.warn(`Skipping ${basename(path)}: the source could not be read safely`)
    return null
  }
}

async function uploadWithRetry(request: SyncRequest): Promise<SyncResult> {
  let lastError = 'request failed'
  for (const delayMilliseconds of [0, 1_000, 2_000, 4_000]) {
    if (delayMilliseconds > 0) await delay(delayMilliseconds)
    try {
      const response = await fetch(new URL('/api/collector/sync', serverUrl), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${collectorToken}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(30_000)
      })
      const body = await response.json() as SyncResult | { error?: string }
      if (response.ok) return body as SyncResult
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        throw new TerminalSyncError((body as { error?: string }).error ?? `request rejected (${response.status})`)
      }
      lastError = (body as { error?: string }).error ?? `server error (${response.status})`
    } catch (error) {
      if (error instanceof TerminalSyncError) throw error
      lastError = error instanceof Error ? error.message : 'network request failed'
    }
  }
  throw new Error(`Could not upload ${request.displayName}: ${lastError}`)
}

function loadState(): CollectorState {
  try {
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as Partial<CollectorState>
    return { acknowledged: state.acknowledged ?? {} }
  } catch {
    return { acknowledged: {} }
  }
}

function saveState(state: CollectorState): void {
  mkdirSync(dirname(statePath), { recursive: true })
  const temporaryPath = `${statePath}.tmp`
  writeFileSync(temporaryPath, JSON.stringify(state, null, 2), { mode: 0o600 })
  renameSync(temporaryPath, statePath)
}

function digest(value: Buffer | string): string {
  return createHash('sha256').update(value).digest('hex')
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required for collector synchronization`)
  return value
}

function positiveNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value ?? fallback)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds))
}

await main()
