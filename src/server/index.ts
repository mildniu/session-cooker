import { Hono } from 'hono'
import { serveStatic } from 'hono/bun'
import { configFromEnvironment } from './config'
import { createApp } from './app'

const config = configFromEnvironment()
const { app: api } = createApp(config)
const app = new Hono()

app.route('/', api)

app.use('/*', serveStatic({ root: './dist/client' }))
app.use('/*', serveStatic({ path: './dist/client/index.html' }))

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch: app.fetch
})
console.log(`Session Cooker listening at http://${server.hostname}:${server.port}`)
