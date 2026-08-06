import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

import { MAX_SESSION_BYTES } from '../shared/types'

export const MAX_UPLOAD_BYTES = MAX_SESSION_BYTES
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

export type AppConfig = {
  dataDir: string
  rawDir: string
  databasePath: string
  password: string
  host: string
  port: number
  secureCookies: boolean
}

export function configFromEnvironment(environment = process.env): AppConfig {
  const password = environment.SESSION_COOKER_PASSWORD
  if (!password || password.length < 12) {
    throw new Error('SESSION_COOKER_PASSWORD must contain at least 12 characters')
  }

  const dataDir = resolve(environment.SESSION_COOKER_DATA_DIR ?? 'data')
  const port = Number(environment.PORT ?? '3000')
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a valid TCP port')
  }

  mkdirSync(dataDir, { recursive: true })
  return {
    dataDir,
    rawDir: resolve(dataDir, 'raw'),
    databasePath: resolve(dataDir, 'session-cooker.sqlite'),
    password,
    host: environment.HOST ?? '127.0.0.1',
    port,
    secureCookies: environment.SESSION_COOKER_SECURE_COOKIES === 'true'
  }
}
