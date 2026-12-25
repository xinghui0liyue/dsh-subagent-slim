// 验证工具 slim_ping：插件更新/重启后用它确认新工具是否按 DSH 原有逻辑进入已有会话（无业务功能）。
import { defineTool } from '@deepseek-ai/dsh-tools'

export function buildPingTool() {
  return defineTool({
    name: 'slim_ping',
    description: '验证工具：返回 pong。用来确认 dsh-subagent-slim 更新后新注册的工具已进入当前会话。',
    parameters: {},
    output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: String(v) }] },
    isConcurrencySafe: () => true,
    execute: async () => 'pong from subagent-slim',
  })
}
