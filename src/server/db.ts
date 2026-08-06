import { Database } from 'bun:sqlite'
import { dirname } from 'node:path'
import { mkdirSync } from 'node:fs'

export type AppDatabase = Database

export function openDatabase(path: string): AppDatabase {
  mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path, { create: true })
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec(`
    CREATE TABLE IF NOT EXISTS web_sessions (
      id TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collectors (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      token_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER,
      revoked_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS session_sources (
      id TEXT PRIMARY KEY,
      collector_id TEXT NOT NULL REFERENCES collectors(id),
      source_key TEXT NOT NULL,
      provider TEXT NOT NULL,
      display_name TEXT NOT NULL,
      content_sha256 TEXT NOT NULL,
      raw_path TEXT NOT NULL,
      raw_size INTEGER NOT NULL,
      modified_at INTEGER NOT NULL,
      received_at INTEGER NOT NULL,
      session_id TEXT NOT NULL,
      UNIQUE(collector_id, source_key)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL UNIQUE REFERENCES session_sources(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      native_session_id TEXT NOT NULL,
      title TEXT NOT NULL,
      model TEXT,
      started_at INTEGER,
      updated_at INTEGER NOT NULL,
      event_count INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS session_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      sequence INTEGER NOT NULL,
      role TEXT NOT NULL,
      kind TEXT NOT NULL,
      content TEXT,
      raw_json TEXT NOT NULL,
      start_offset INTEGER NOT NULL,
      end_offset INTEGER NOT NULL,
      UNIQUE(session_id, sequence)
    );

    CREATE TABLE IF NOT EXISTS sync_requests (
      collector_id TEXT NOT NULL REFERENCES collectors(id),
      request_id TEXT NOT NULL,
      source_key TEXT NOT NULL,
      content_sha256 TEXT NOT NULL,
      session_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(collector_id, request_id)
    );

    CREATE INDEX IF NOT EXISTS sessions_updated_at ON sessions(updated_at DESC);
    CREATE INDEX IF NOT EXISTS session_events_session_id ON session_events(session_id, sequence);
  `)
  return db
}
