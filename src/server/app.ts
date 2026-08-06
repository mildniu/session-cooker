import { Hono } from 'hono'

import { type AppConfig } from './config'
import { type AppDatabase, openDatabase } from './db'
import { createApi } from './routes'

export type SessionCookerApp = {
  app: Hono
  db: AppDatabase
  close: () => void
}

export function createApp(config: AppConfig): SessionCookerApp {
  const db = openDatabase(config.databasePath)
  const app = new Hono()
  app.get('/health', (context) => context.json({ ok: true }))
  app.route('/api', createApi({ config, db }))
  return { app, db, close: () => db.close() }
}
