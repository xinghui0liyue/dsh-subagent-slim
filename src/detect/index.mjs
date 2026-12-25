// 判定一条请求是否来自子代理会话。
// 主判据：会话 sid 不是 session- 开头（DSH 的子代理会话 sid 是纯 UUID，如 0f3ea447-...；主/普通鱼会话都是 session-<uuid>）。
// 兜底：sid 缺失时看 messages 里有没有子代理特有的文本（「Agent lead sent a message:」「You are a delegated subagent」）。
export function isSubagentSid(sid, cfg) {
  const s = String(sid || '').trim()
  if (!s) return null
  const prefix = (cfg && cfg.sessionSidPrefix) || 'session-'
  return !s.startsWith(prefix)
}

function blockTexts(msg) {
  const c = msg && msg.content
  if (typeof c === 'string') return [c]
  if (!Array.isArray(c)) return []
  return c.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text)
}

export function looksLikeSubagentBody(body) {
  const msgs = (body && Array.isArray(body.messages)) ? body.messages : []
  for (const m of msgs) {
    if (!m || m.role !== 'user') continue
    for (const t of blockTexts(m)) {
      if (t.includes('Agent lead sent a message:') || t.includes('You are a delegated subagent')) return true
    }
  }
  return false
}

export function detectSubagent({ sid, body, cfg }) {
  const bySid = isSubagentSid(sid, cfg)
  if (bySid === true) return { isSubagent: true, by: 'sid' }
  if (bySid === false) return { isSubagent: false, by: 'sid' }
  if (looksLikeSubagentBody(body)) return { isSubagent: true, by: 'body' }
  return { isSubagent: false, by: 'none' }
}
