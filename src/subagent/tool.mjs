// subagent_run 工具定义：与原生 subagent 同一套 ctx.subagents.startActivation，
// 只多一个 feedback 布尔参数（true=完成通知投回父会话；false=静默不投）。
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import { buildActivationSpec } from './plan.mjs'
import { startRun, finishRun } from '../status/index.mjs'

const TOOL_DESCRIPTION = '把任务交给一个独立的子代理（子代理有自己的上下文和精简守则，不占用本会话的长前缀）。'
  + '简单、固定的活（写文件、改配置、单点调查）用 feedback=false 静默跑：跑完不投完成通知，父会话不被叫醒、不多走一步；'
  + '更复杂、需要确认完成状态的活，用 feedback=true（默认）：完成后自动把完成通知投回本会话，同原生 subagent。'
  + '静默的结果留在子代理的会话日志里，要查用 ctx_inspect。'
  + '立刻返回子代理名字，不阻塞。'

export function buildSubagentTool({ ctx, getCfg }) {
  const cfg0 = getCfg()
  const toolName = (cfg0 && cfg0.tool && cfg0.tool.name) || 'subagent_run'
  return defineTool({
    name: toolName,
    description: TOOL_DESCRIPTION,
    parameters: {
      description: {
        type: 'string',
        required: true,
        description: '简短的任务描述（3-5 个词，显示用）。用用户当前请求的语言。',
      },
      prompt: {
        type: 'string',
        required: true,
        description: '完整、自包含的任务说明：子代理看不到本会话的上下文，该给它的都要写进去（路径、要做什么、怎么算完成）。',
      },
      name: {
        type: 'string',
        description: '可选：给子代理起个短名（小写字母/数字/连字符，字母开头，最多 32 字符，同级唯一）。不填默认 agent-1、agent-2……',
      },
      feedback: {
        type: 'boolean',
        description: '可选，默认 true。简单固定的活传 false（静默，不投完成通知、省一步）；需要知道结果或确认完成状态的传 true。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', required: true, const: 'activation' },
          name: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `started subagent ${value.name}` }],
      presentationMeta: (_args, value) => ({ kind: value.kind, name: value.name }),
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const cfg = getCfg()
      const parent = exec && exec.agent
      if (!parent) {
        throw new ToolContextUnavailableError(toolName + ' requires a calling agent (exec.agent was undefined)')
      }
      let maxDepth
      try {
        if (ctx.subagents && typeof ctx.subagents.resolveMaxDepth === 'function') {
          maxDepth = ctx.subagents.resolveMaxDepth(cfg.tool && cfg.tool.maxDepth)
        }
      } catch {}
      const spec = buildActivationSpec({ args, cfg, parent, signal: exec.signal, maxDepth })
      const started = await ctx.subagents.startActivation(spec)
      // 运行状态表：界面输入框下方显示「子代理 N 个运行中」（配置 runStatus.enabled=false 可关）
      let runId = ''
      try {
        const rsOn = !(cfg.runStatus && cfg.runStatus.enabled === false) && cfg.enabled !== false
        if (rsOn) {
          const parentSid = String((parent && parent.session && parent.session.id) || (parent && parent.id) || '')
          runId = startRun({
            session: parentSid,
            name: (started && started.name) || '',
            label: spec.label,
            feedback: spec.delivery !== 'caller',
          })
        }
      } catch { /* 状态表出错不影响工具本身 */ }
      {
        const done = () => { try { finishRun(runId) } catch {} }
        try {
          // 不 await 结果（工具立刻返回）；挂 then/end 用来把条目从状态表移除并发（静默模式也接住 rejection）
          const p = Promise.resolve(started && started.result)
          p.then(done, done)
          if (spec.delivery === 'caller') p.catch(() => {})
        } catch {
          done()
        }
      }
      return { kind: 'activation', name: started.name }
    },
  })
}
