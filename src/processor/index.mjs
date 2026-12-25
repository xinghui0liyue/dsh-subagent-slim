// dsh-subagent-slim 处理器模块：供 dsh-request-gateway 在 hooks.processors 里加载（强绑定网关，不自带代理）。
//
// 网关配置示例（$DSH_HOME/request-gateway/config.json）：
//   "hooks": { "processors": [ { "id": "subagent-slim",
//     "module": "E:/rpg/dsh/publish/dsh-subagent-slim/src/processor/index.mjs",
//     "config": { "configPath": "E:/rpg/dsh/dsh-home/subagent-slim/config.json" } } ] }
// 只有判定为子代理会话的请求才改（sid 不是 session- 开头；兜底看消息特征）；主会话请求原样放行。
// 改的是 body.messages 里 role=user 的文本块（见 src/trim/index.mjs）。
import { loadConfig } from '../config/index.mjs'
import { detectSubagent } from '../detect/index.mjs'
import { trimSubagentRequest } from '../trim/index.mjs'
import { readRules } from '../rules/index.mjs'

export function create({ config = {} } = {}) {
  const configPath = (config && config.configPath) || process.env.DSH_SUBAGENT_SLIM_CONFIG || ''
  let last = null
  const readCfg = () => {
    try { last = loadConfig(configPath || undefined); return last } catch { return last }
  }

  return {
    async onRequest({ sid, isCompact, body, log }) {
      if (!body || isCompact) return {}
      const cfg = readCfg()
      if (!cfg || cfg.enabled === false) return {}
      if (!cfg.trim || cfg.trim.enabled === false) return {}
      const det = detectSubagent({ sid, body, cfg })
      if (!det.isSubagent) return {}
      const rules = readRules(cfg)
      const r = trimSubagentRequest(body, { cfg, rules })
      if (!r.changed) return {}
      const s = r.stats
      if (typeof log === 'function') {
        let tail = ' agents=' + s.replacedAgents + ' autoMap=' + s.removedAutoMap + ' skills=' + s.removedSkills + ' session=' + s.trimmedSession
        if (cfg.debugLog === true && s.warnings.length) tail += ' warn=' + s.warnings.join('; ')
        log('[subagent-slim] applied sid=' + (sid || '?') + ' by=' + det.by + tail)
      }
      return { changed: true, meta: { slim: { by: det.by, ...s } } }
    },
  }
}

export default { create }
