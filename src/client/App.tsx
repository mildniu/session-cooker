import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, KeyRound, LogOut, RefreshCw, Search, Server, ShieldCheck } from 'lucide-react'

import type { CollectorSummary, SessionDetail, SessionSummary } from '../shared/types'
import { ApiClientError, api } from './api'

type View = 'sessions' | 'collectors'

export default function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null)
  const [view, setView] = useState<View>('sessions')
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [collectors, setCollectors] = useState<CollectorSummary[]>([])
  const [selected, setSelected] = useState<SessionDetail | null>(null)
  const [provider, setProvider] = useState('')
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [nextSessions, nextCollectors] = await Promise.all([api.sessions(provider, query), api.collectors()])
      setSessions(nextSessions)
      setCollectors(nextCollectors)
      const selectedId = new URLSearchParams(window.location.search).get('session')
      if (selectedId) setSelected(await api.session(selectedId))
    } catch (reason) {
      if (reason instanceof ApiClientError && reason.status === 401) setAuthenticated(false)
      else setError(messageFor(reason))
    } finally {
      setLoading(false)
    }
  }, [provider, query])

  useEffect(() => {
    api.me().then(() => setAuthenticated(true)).catch(() => setAuthenticated(false))
  }, [])

  useEffect(() => {
    if (authenticated) void loadDashboard()
  }, [authenticated, loadDashboard])

  useEffect(() => {
    const onPopState = () => {
      const id = new URLSearchParams(window.location.search).get('session')
      if (!id) setSelected(null)
      else void api.session(id).then(setSelected).catch(() => setSelected(null))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const selectSession = async (id: string) => {
    try {
      setLoading(true)
      const detail = await api.session(id)
      window.history.pushState({}, '', `/?session=${encodeURIComponent(id)}`)
      setSelected(detail)
      setView('sessions')
    } catch (reason) {
      setError(messageFor(reason))
    } finally {
      setLoading(false)
    }
  }

  const closeSession = () => {
    window.history.pushState({}, '', '/')
    setSelected(null)
  }

  const signOut = async () => {
    await api.logout()
    setSelected(null)
    setAuthenticated(false)
  }

  if (authenticated === null) return <div className="screen-center" aria-live="polite">正在打开会话归档...</div>
  if (!authenticated) return <LoginScreen onSuccess={() => setAuthenticated(true)} />

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">跳至会话列表</a>
      <header className="topbar">
        <div className="brand"><Server aria-hidden="true" size={20} /><span>会话归档</span></div>
        <div className="connection"><ShieldCheck aria-hidden="true" size={16} /> 个人同步中心</div>
        <button className="button quiet" type="button" onClick={() => void signOut()}><LogOut aria-hidden="true" size={16} /> 退出登录</button>
      </header>
      <nav className="navigation" aria-label="主导航">
        <button className={view === 'sessions' ? 'nav-button active' : 'nav-button'} onClick={() => setView('sessions')} type="button">会话</button>
        <button className={view === 'collectors' ? 'nav-button active' : 'nav-button'} onClick={() => setView('collectors')} type="button">采集端 <span>{collectors.length}</span></button>
      </nav>
      <main id="main-content" className="workspace" tabIndex={-1}>
        {error && <div className="notice error" role="alert">{error}<button type="button" onClick={() => void loadDashboard()}>重试</button></div>}
        {view === 'sessions'
          ? <SessionsView sessions={sessions} selected={selected} provider={provider} query={query} loading={loading} onProvider={setProvider} onQuery={setQuery} onSelect={selectSession} onClose={closeSession} onRefresh={loadDashboard} />
          : <CollectorsView collectors={collectors} onChanged={loadDashboard} />}
      </main>
    </div>
  )
}

function LoginScreen({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setPending(true)
    setError(null)
    try {
      await api.login(password)
      onSuccess()
    } catch (reason) {
      setError(messageFor(reason))
    } finally {
      setPending(false)
    }
  }
  return <main className="login-layout"><form className="login-panel" onSubmit={submit}>
    <div className="brand"><Server aria-hidden="true" size={22} /><span>会话归档</span></div>
    <h1>你的会话归档</h1><p>登录后查看已同步的编程助手会话。</p>
    <label htmlFor="password">访问密码</label>
    <input id="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={12} />
    {error && <p className="field-error" role="alert">{error}</p>}
    <button className="button primary" type="submit" disabled={pending}>{pending ? '正在登录...' : '登录'}</button>
  </form></main>
}

type SessionsViewProps = {
  sessions: SessionSummary[]; selected: SessionDetail | null; provider: string; query: string; loading: boolean
  onProvider: (value: string) => void; onQuery: (value: string) => void; onSelect: (id: string) => Promise<void>
  onClose: () => void; onRefresh: () => Promise<void>
}

function SessionsView(props: SessionsViewProps) {
  return <section className="sessions-layout" aria-label="会话">
    <div className="sessions-pane">
      <div className="page-heading"><div><p className="eyebrow">归档</p><h1>会话</h1></div><button className="icon-button" type="button" title="刷新会话" aria-label="刷新会话" onClick={() => void props.onRefresh()}><RefreshCw aria-hidden="true" size={18} /></button></div>
      <div className="filters" role="search"><label className="search-input"><Search aria-hidden="true" size={17} /><span className="sr-only">搜索会话</span><input value={props.query} onChange={(event) => props.onQuery(event.target.value)} placeholder="搜索会话标题" /></label><label><span className="sr-only">提供方</span><select value={props.provider} onChange={(event) => props.onProvider(event.target.value)}><option value="">全部提供方</option><option value="codex">Codex</option><option value="claude">Claude Code</option></select></label></div>
      {props.loading && <div className="loading-row" aria-live="polite">正在更新归档...</div>}
      {!props.loading && props.sessions.length === 0 && <div className="empty-state"><h2>暂无已同步会话</h2><p>创建采集端令牌，在设备上运行采集端后刷新此页面。</p></div>}
      {props.sessions.length > 0 && <div className="table-wrap"><table><thead><tr><th>会话</th><th>提供方</th><th>设备</th><th>更新时间</th><th>事件数</th></tr></thead><tbody>{props.sessions.map((session) => <tr key={session.id} className={props.selected?.id === session.id ? 'selected-row' : ''}><td><button className="table-link" type="button" onClick={() => void props.onSelect(session.id)}>{session.title}</button>{session.model && <span className="subline">{session.model}</span>}</td><td><span className="provider-tag">{session.provider}</span></td><td>{session.collectorName}</td><td>{formatTime(session.updatedAt)}</td><td className="numeric">{session.eventCount}</td></tr>)}</tbody></table></div>}
    </div>
    {props.selected && <SessionDetailView session={props.selected} onClose={props.onClose} />}
  </section>
}

function SessionDetailView({ session, onClose }: { session: SessionDetail; onClose: () => void }) {
  return <aside className="detail-pane" aria-label="会话详情"><div className="detail-heading"><div><p className="eyebrow">{session.provider} / {session.collectorName}</p><h2>{session.title}</h2></div><button className="button quiet" type="button" onClick={onClose}>关闭</button></div><dl className="metadata"><div><dt>更新时间</dt><dd>{formatTime(session.updatedAt)}</dd></div><div><dt>来源</dt><dd>{session.sourceKey}</dd></div><div><dt>原始摘要</dt><dd><code>{session.rawDigest.slice(0, 16)}...</code></dd></div></dl><div className="event-list">{session.events.map((event) => <article className={`event event-${event.role}`} key={event.id}><header><span>{roleLabel(event.role)}</span><span>{kindLabel(event.kind)}</span><span>#{event.sequence}</span></header>{event.content && <p>{event.content}</p>}<details><summary>原始记录与来源范围</summary><code>{event.startOffset}..{event.endOffset}</code><pre>{event.rawJson}</pre></details></article>)}</div></aside>
}

function CollectorsView({ collectors, onChanged }: { collectors: CollectorSummary[]; onChanged: () => Promise<void> }) {
  const [name, setName] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const create = async (event: FormEvent) => { event.preventDefault(); setPending(true); setError(null); try { const issued = await api.createCollector(name); setToken(issued.token); setName(''); await onChanged() } catch (reason) { setError(messageFor(reason)) } finally { setPending(false) } }
  const rotate = async (id: string) => { if (!window.confirm('要更换此采集端令牌吗？旧令牌将立即失效。')) return; try { const issued = await api.rotateCollectorToken(id); setToken(issued.token) } catch (reason) { setError(messageFor(reason)) } }
  const revoke = async (id: string) => { if (!window.confirm('要撤销此采集端吗？它将无法继续同步。')) return; try { await api.revokeCollector(id); await onChanged() } catch (reason) { setError(messageFor(reason)) } }
  return <section className="collectors-page"><div className="page-heading"><div><p className="eyebrow">采集</p><h1>采集端</h1></div></div>{error && <div className="notice error" role="alert">{error}</div>}<form className="enroll-form" onSubmit={create}><div><label htmlFor="collector-name">采集端名称</label><input id="collector-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：办公笔记本" required minLength={2} maxLength={80} /><p>使用稳定的设备名称。令牌只显示一次。</p></div><button className="button primary" type="submit" disabled={pending}><KeyRound aria-hidden="true" size={17} />{pending ? '正在签发...' : '创建令牌'}</button></form>{token && <TokenNotice token={token} onDismiss={() => setToken(null)} />}<div className="table-wrap"><table><thead><tr><th>名称</th><th>最近在线</th><th>来源数</th><th>操作</th></tr></thead><tbody>{collectors.map((collector) => <tr key={collector.id}><td>{collector.name}</td><td>{collector.lastSeenAt ? formatTime(collector.lastSeenAt) : '从未连接'}</td><td className="numeric">{collector.activeSourceCount}</td><td className="actions"><button className="button quiet" type="button" onClick={() => void rotate(collector.id)}>更换令牌</button><button className="button danger" type="button" onClick={() => void revoke(collector.id)}>撤销</button></td></tr>)}</tbody></table></div></section>
}

function TokenNotice({ token, onDismiss }: { token: string; onDismiss: () => void }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { await navigator.clipboard.writeText(token); setCopied(true) }
  return <div className="notice token" role="status"><div><strong>采集端令牌</strong><code>{token}</code><p>请保存到采集端环境变量中；关闭后将无法再次查看。</p></div><div className="notice-actions"><button className="button quiet" type="button" onClick={() => void copy()}><Copy aria-hidden="true" size={16} />{copied ? '已复制' : '复制'}</button><button className="button quiet" type="button" onClick={onDismiss}>关闭</button></div></div>
}

function formatTime(timestamp: number): string { return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp)) }
function roleLabel(role: string): string { return ({ user: '用户', assistant: '助手', tool: '工具', system: '系统', unknown: '未知' } as Record<string, string>)[role] ?? role }
function kindLabel(kind: string): string { return ({ message: '消息', tool_call: '工具调用', tool_result: '工具结果', metadata: '元数据', unknown: '未知' } as Record<string, string>)[kind] ?? kind }
function messageFor(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : ''
  const translations: Record<string, string> = {
    'Password is incorrect.': '密码不正确。',
    'Please sign in to continue.': '请先登录。',
    'Session was not found.': '未找到该会话。',
    'Collector was not found.': '未找到该采集端。',
    'Collector name must contain 2 to 80 characters.': '采集端名称长度应为 2 至 80 个字符。',
    'A collector with that name already exists.': '该采集端名称已存在。',
    'The request failed.': '请求未能完成。'
  }
  return translations[message] ?? (message || '请求未能完成。')
}
