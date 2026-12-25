// subagent_run 运行状态：内存表 + 下发路由（GET /subagent-slim/state?session=<父会话sid>）。
// 浏览器半侧 lib/client.js 轮询这个路由，在输入框下方显示运行中的子代理（和 dsh-talk 的「后台任务」条同款位置）。
// 表在 DSH 宿主进程内存里：DSH 重启即清空（子代理本身也随宿主进程结束，不会留下幽灵条目）。
import { randomUUID } from 'node:crypto'

export const ROUTE = '/subagent-slim/state'

const runs = new Map() // id -> { id, session, name, label, feedback, startedAt }

export function startRun({ session = '', name = '', label = '', feedback = true } = {}) {
  const id = randomUUID()
  runs.set(id, {
    id,
    session: String(session || ''),
    name: String(name || ''),
    label: String(label || name || 'subagent'),
    feedback: feedback !== false,
    startedAt: new Date().toISOString(),
  })
  return id
}

export function finishRun(id) {
  if (id) runs.delete(id)
}

export function clearRuns() {
  runs.clear()
}

export function listRunning(sessionId = '') {
  const want = String(sessionId || '')
  const out = []
  for (const r of runs.values()) {
    if (want && r.session !== want) continue
    out.push({ ...r })
  }
  out.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)))
  return out
}

function statusEnabled(cfg) {
  if (!cfg) return true
  if (cfg.enabled === false) return false
  const rs = cfg.runStatus
  if (rs && rs.enabled === false) return false
  return true
}

export function makeStateHandler(getCfg = () => null) {
  return async (req, res) => {
    const send = (status, payload) => {
      const body = JSON.stringify(payload) + '\n'
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      })
      res.end(body)
    }
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(405, { ok: false, error: 'method not allowed' })
        return
      }
      let cfg = null
      try { cfg = getCfg() } catch { cfg = null }
      if (!statusEnabled(cfg)) {
        send(200, { ok: true, now: Date.now(), tasks: [] })
        return
      }
      const u = new URL(req.url || ROUTE, 'http://localhost')
      const sessionId = u.searchParams.get('session') || ''
      send(200, { ok: true, now: Date.now(), tasks: listRunning(sessionId) })
    } catch (e) {
      try { send(500, { ok: false, error: String((e && e.message) || e) }) } catch { /* 响应已开始 */ }
    }
  }
}
