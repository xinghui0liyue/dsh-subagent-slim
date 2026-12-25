// dsh-subagent-slim 插件入口：
//   1) 注册子代理工具 subagent_run（多一个 feedback 布尔参数；feedback=false 静默，不把完成通知投回父会话）；
//   2) 请求精简不在插件进程里做：由 dsh-request-gateway 加载本插件的处理器模块 src/processor/index.mjs 完成（强绑定网关，不自带代理）。
import { loadConfig } from '../src/config/index.mjs'
import { buildSubagentTool } from '../src/subagent/tool.mjs'
import { buildPingTool } from '../src/subagent/ping.mjs'
import { ROUTE as STATUS_ROUTE, makeStateHandler } from '../src/status/index.mjs'

export const name = 'subagent-slim'
export const inject = ['agents', 'tools', 'subagents']

export function apply(ctx, config = {}) {
  const configPath = (config && config.configPath) || process.env.DSH_SUBAGENT_SLIM_CONFIG || ''
  const currentConfig = () => {
    try { return loadConfig(configPath || undefined) } catch { return loadConfig(undefined) }
  }

  // 按 agent 注册（同 dsh-capability-control / dsh-context-replace 的做法；重复 apply 先注销旧实例的工具）
  const mountedAgents = new Set()
  const MOUNT_KEY = Symbol.for('dsh-subagent-slim.mountedTools')
  const mountTools = (agent) => {
    try {
      if (!agent || mountedAgents.has(agent)) return
      const cfg = currentConfig()
      if (cfg.enabled === false || (cfg.tool && cfg.tool.enabled === false)) return
      mountedAgents.add(agent)
      const prev = agent[MOUNT_KEY]
      if (Array.isArray(prev)) {
        for (const d of prev) { try { if (typeof d === 'function') d() } catch {} }
      }
      const mine = []
      if (agent.ctx && agent.ctx.tools && typeof agent.ctx.tools.register === 'function') {
        for (const t of [buildPingTool(), buildSubagentTool({ ctx, getCfg: currentConfig })]) {
          try {
            const d = agent.ctx.tools.register(t)
            if (typeof d === 'function') mine.push(d)
          } catch (e) {
            ctx.logger?.warn?.('[subagent-slim] 注册工具 ' + (t && t.name) + ' 失败: ' + ((e && e.message) || e))
          }
        }
      }
      agent[MOUNT_KEY] = mine
    } catch (e) {
      ctx.logger?.warn?.('[subagent-slim] 挂工具失败: ' + ((e && e.message) || e))
    }
  }
  try {
    for (const a of (ctx.agents && typeof ctx.agents.list === 'function' ? ctx.agents.list() : []) || []) mountTools(a)
  } catch (e) {
    ctx.logger?.warn?.('[subagent-slim] 列 agent 失败: ' + ((e && e.message) || e))
  }
  try {
    ctx.on('agent/created', (payload) => { if (payload && payload.agent) mountTools(payload.agent) })
  } catch (e) {
    ctx.logger?.warn?.('[subagent-slim] 挂 agent/created 失败: ' + ((e && e.message) || e))
  }
  // 运行状态路由（浏览器半侧 lib/client.js 轮询它，在输入框下方显示运行中的子代理）
  try {
    ctx.inject(['webServer'], (webCtx) => {
      webCtx.effect(
        () => webCtx.webServer.register({ kind: 'exact', path: STATUS_ROUTE, handler: makeStateHandler(currentConfig) }),
        'dsh-subagent-slim: run state route',
      )
      ctx.logger?.info?.('[subagent-slim] route ready ' + STATUS_ROUTE)
    })
  } catch (e) {
    ctx.logger?.warn?.('[subagent-slim] 注册状态路由失败: ' + ((e && e.message) || e))
  }
  ctx.logger?.info?.('[subagent-slim] loaded config=' + (configPath || '(default)'))
}
