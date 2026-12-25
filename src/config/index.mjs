// dsh-subagent-slim 配置层：读 $DSH_HOME/subagent-slim/config.json（热读，支持 // 与 /* */ 注释）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DEFAULTS = {
  enabled: true,
  rulesFile: '',                          // 空 = $DSH_HOME/subagent-slim/subagent-rules.md
  trim: {
    enabled: true,
    agentsInstructions: true,             // 全局设置（AGENTS.md）的 system-reminder → 换成子代理守则
    autoMap: true,                        // 删 Auto map（项目文件清单）
    skills: true,                         // 删 skills 列表
    sessionSnapshot: true,                // current session 快照只留 Current working directory
  },
  sessionSidPrefix: 'session-',           // 会话 sid 不以这个开头 → 判定为子代理会话（子代理 sid 是 UUID）
  tool: {
    enabled: true,                        // 注册 subagent_run 工具
    name: 'subagent_run',
    provider: 'spawn',                   // ctx.subagents 的 provider 名（原生 subagent 用的就是 spawn）
  },
  runStatus: {
    enabled: true,                        // 在输入框下方显示 subagent_run 运行中的子代理（类似长任务的「后台任务」条）
  },
  debugLog: false,
}

export function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

export function defaultConfigPath() {
  return path.join(dshHome(), 'subagent-slim', 'config.json')
}

export function defaultRulesPath() {
  return path.join(dshHome(), 'subagent-slim', 'subagent-rules.md')
}

export function stripJsonComments(text) {
  let out = ''
  let inStr = false
  let esc = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const n = text[i + 1]
    if (inStr) {
      out += c
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; out += c; continue }
    if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
      continue
    }
    if (c === '/' && n === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++
      i++
      continue
    }
    out += c
  }
  return out
}

export function mergeConfig(base, over) {
  const out = { ...base, ...(over || {}) }
  out.trim = { ...(base.trim || {}), ...((over && over.trim) || {}) }
  out.tool = { ...(base.tool || {}), ...((over && over.tool) || {}) }
  out.runStatus = { ...(base.runStatus || {}), ...((over && over.runStatus) || {}) }
  return out
}

export function loadConfig(configPath) {
  const p = configPath || defaultConfigPath()
  let over = {}
  let configError = ''
  try {
    const raw = fs.readFileSync(p, 'utf8')
    try {
      over = JSON.parse(stripJsonComments(raw.replace(/^\uFEFF/, '')))
      if (!over || typeof over !== 'object' || Array.isArray(over)) {
        over = {}
        configError = '配置文件解析失败（' + p + '）：顶层不是 JSON 对象；已回退默认值'
      }
    } catch (e) {
      over = {}
      configError = '配置文件解析失败（' + p + '）：' + ((e && e.message) || e) + '；已回退默认值'
    }
  } catch (e) {
    over = {}
    if (e && e.code !== 'ENOENT') configError = '配置文件读取失败（' + p + '）：' + ((e && e.message) || e) + '；已回退默认值'
  }
  const cfg = mergeConfig(DEFAULTS, over)
  if (configError) cfg.configError = configError
  return cfg
}
