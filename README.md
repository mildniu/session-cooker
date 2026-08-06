# Session Cooker

Session Cooker is a lightweight personal archive for Codex and Claude Code session
files. One Bun process provides the Hono API and React Web UI; SQLite stores the
catalog and a local content-addressed directory retains the original JSONL bytes.

## What is included

- Single-password Web login with server-side, revocable browser sessions.
- One issued token per Collector, separate from the Web password.
- Idempotent session sync: the Collector keeps a local acknowledgement file and
  retries unchanged request identities until the server acknowledges them.
- A content SHA-256 check before raw files are atomically published, followed by
  an SQLite transaction for the source, session, events, and acknowledgement.
- A compact session catalog, event detail, raw JSON visibility, and Collector
  token rotation/revocation.

## Development

The repository carries a project-local Bun runtime in `.bun/` for this workspace.

```bash
export PATH="$PWD/.bun/bin:$PATH"
cp .env.example .env
export SESSION_COOKER_PASSWORD='use-a-long-unique-password'
bun install
bun run dev
```

Open `http://127.0.0.1:5173` during development. The Bun server listens on 3000;
Vite proxies `/api` to it.

For LAN access, set `HOST=0.0.0.0` and use `http://<this-machine-ip>:3000` after a
production build. Keep the service behind a trusted LAN or HTTPS reverse proxy;
the single password is authentication, not transport encryption.

## First Collector

1. Sign in and open **Collectors**.
2. Create a named Collector and save the displayed token.
3. On the Collector machine, set the following environment variables:

```bash
export SESSION_COOKER_SERVER_URL='http://server-host:3000'
export SESSION_COOKER_COLLECTOR_TOKEN='the-issued-token'
export SESSION_COOKER_CODEX_ROOT="$HOME/.codex/sessions"
export SESSION_COOKER_CLAUDE_ROOT="$HOME/.claude/projects"
export PATH="/path/to/session-cooker/.bun/bin:$PATH"
bun run collector:run
```

`bun run collector:watch` repeats the scan every 30 seconds. The Collector only
acknowledges a source after a successful server response; interrupted work is
retried on the next invocation. It uploads complete JSONL lines only and skips a
source above the 32 MiB first-release limit.

## Build

```bash
bun run build
bun run compile
bun run compile:collector
```

The server binary, `dist/client/`, and the `data/` directory are deployed together.
Back up SQLite using its online backup API or `sqlite3 data/session-cooker.sqlite
".backup /safe/location/session-cooker-$(date +%F).sqlite"`; copy the `data/raw/`
directory in the same backup job.

The Collector can be cross-compiled with `compile:collector:linux-x64`,
`compile:collector:darwin-arm64`, or `compile:collector:windows-x64`. The current
build and runtime are verified on Linux x86_64 only. The Collector is a CLI rather
than a native service installer; macOS and Windows need their own runtime/package
and filesystem-permission verification before they are advertised as supported.
