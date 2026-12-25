// 子代理守则文件：$DSH_HOME/subagent-slim/subagent-rules.md（或配置里的 rulesFile），热读。
// 子代理请求里，全局设置（AGENTS.md）那段 system-reminder 会被换成这份守则。
import fs from 'node:fs'
import { defaultRulesPath } from '../config/index.mjs'

export function wrapRules(text) {
  const t = String(text || '').trim()
  if (!t) return ''
  return '<system-reminder>\n' + t + '\n</system-reminder>'
}

export function rulesFilePath(cfg) {
  return (cfg && cfg.rulesFile) ? cfg.rulesFile : defaultRulesPath()
}

export function readRules(cfg) {
  const p = rulesFilePath(cfg)
  try {
    const text = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '').trim()
    if (!text) return { ok: false, path: p, text: '', error: '守则文件为空: ' + p }
    return { ok: true, path: p, text }
  } catch (e) {
    return { ok: false, path: p, text: '', error: '守则文件读取失败: ' + p + ' (' + ((e && e.code) || e) + ')' }
  }
}
