// 子代理请求精简：按块改写 body.messages 里的注入文本块。
// wire 格式里连续 user 消息会合并成一条（content 是块数组），所以逐块判断：
//   - 全局设置 system-reminder（AGENTS.md）→ 换成子代理守则
//   - Auto map 块 → 删
//   - skills 列表块 → 删
//   - current session 快照块 → 只留 Current working directory 一行
//   - time-context、任务 prompt、tool_result、其它块 → 原样不动
import { wrapRules } from '../rules/index.mjs'

const K_AGENTS = 'The following workspace instructions may be relevant to your work'
const K_AUTOMAP = 'Auto map:'
const K_SKILLS = 'A skill is a reusable set of task-specific instructions.'
const K_SESSION = 'The following information describes your current session:'

export function classifyBlock(text) {
  if (typeof text !== 'string' || !text) return null
  if (text.includes(K_AGENTS)) return 'agents'
  if (text.startsWith(K_AUTOMAP)) return 'autoMap'
  if (text.includes(K_SKILLS)) return 'skills'
  if (text.includes(K_SESSION)) return 'session'
  return null
}

export function sessionSnapshotCwdOnly(text) {
  const m = /^Current working directory:.*$/m.exec(text)
  if (!m) return null
  return '<system-reminder>\nThe following information describes your current session:\n\n' + m[0].trim() + '\n</system-reminder>'
}

// rules: readRules(cfg) 的结果 { ok, text, error }
export function trimSubagentRequest(body, { cfg, rules }) {
  const t = (cfg && cfg.trim) || {}
  const stats = { replacedAgents: 0, removedAutoMap: 0, removedSkills: 0, trimmedSession: 0, warnings: [] }
  if (!body || !Array.isArray(body.messages)) return { changed: false, stats }
  const rulesWrapped = (rules && rules.ok) ? wrapRules(rules.text) : ''
  if (!rulesWrapped && t.agentsInstructions) stats.warnings.push(rules && rules.error ? rules.error : '守则不可用')
  let changed = false
  const out = []
  for (const msg of body.messages) {
    if (!msg || msg.role !== 'user') { out.push(msg); continue }
    const c = msg.content
    if (typeof c === 'string') {
      const kind = classifyBlock(c)
      if (kind === 'agents' && t.agentsInstructions && rulesWrapped) {
        msg.content = rulesWrapped; stats.replacedAgents++; changed = true; out.push(msg); continue
      }
      if (kind === 'autoMap' && t.autoMap) { stats.removedAutoMap++; changed = true; continue }
      if (kind === 'skills' && t.skills) { stats.removedSkills++; changed = true; continue }
      if (kind === 'session' && t.sessionSnapshot) {
        const s = sessionSnapshotCwdOnly(c)
        if (s) { msg.content = s; stats.trimmedSession++; changed = true }
      }
      out.push(msg); continue
    }
    if (!Array.isArray(c)) { out.push(msg); continue }
    let msgChanged = false
    const kept = []
    for (const b of c) {
      if (!b || b.type !== 'text' || typeof b.text !== 'string') { kept.push(b); continue }
      const kind = classifyBlock(b.text)
      if (kind === 'agents' && t.agentsInstructions && rulesWrapped) {
        kept.push({ ...b, text: rulesWrapped }); stats.replacedAgents++; msgChanged = true; continue
      }
      if (kind === 'autoMap' && t.autoMap) { stats.removedAutoMap++; msgChanged = true; continue }
      if (kind === 'skills' && t.skills) { stats.removedSkills++; msgChanged = true; continue }
      if (kind === 'session' && t.sessionSnapshot) {
        const s = sessionSnapshotCwdOnly(b.text)
        if (s) { kept.push({ ...b, text: s }); stats.trimmedSession++; msgChanged = true; continue }
      }
      kept.push(b)
    }
    if (msgChanged) changed = true
    if (kept.length === 0) { changed = true; continue }   // 整条消息空了，丢弃
    if (msgChanged) msg.content = kept
    out.push(msg)
  }
  if (changed) body.messages = out
  return { changed, stats }
}
