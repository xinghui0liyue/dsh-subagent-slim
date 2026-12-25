// subagent_run 的请求组装（纯函数，便于测试）：把工具参数翻成 ctx.subagents.startActivation 的 spec。
//   feedback=true（默认）→ delivery: 'parent'（完成后完成通知投回父会话，与原生 subagent 一致）
//   feedback=false       → delivery: 'caller'（不发完成通知，静默；子代理会话日志照常落盘）
export function buildActivationSpec({ args, cfg, parent, signal, maxDepth }) {
  const a = args || {}
  const prompt = typeof a.prompt === 'string' ? a.prompt : ''
  if (!prompt) throw new Error('subagent_run: prompt 必填')
  const label = (typeof a.description === 'string' && a.description.trim()) ? a.description.trim() : 'subagent task'
  const name = (typeof a.name === 'string' && a.name.trim()) ? a.name.trim() : undefined
  const feedback = a.feedback !== false
  const t = (cfg && cfg.tool) || {}
  const spec = {
    provider: t.provider || 'spawn',
    label,
    prompt: [{ type: 'text', text: prompt }],
    parent,
    signal,
    delivery: feedback ? 'parent' : 'caller',
  }
  if (name) spec.name = name
  if (maxDepth !== undefined) spec.maxDepth = maxDepth
  return spec
}
