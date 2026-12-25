# dsh-subagent-slim

给 DSH 的子代理（subagent）减负：把子代理请求里用不上的注入裁掉，并提供一个带 `feedback` 开关的子代理工具 `subagent_run`。

## 它做什么

1. **子代理请求精简**（网关处理器 `src/processor/index.mjs`）：只有判定为**子代理会话**的请求才改，主会话/鱼的会话原样放行。
   - 判定：会话 sid 不是 `session-` 开头（DSH 子代理会话 sid 是 UUID，如 `0f3ea447-…`；主会话是 `session-…`）；sid 缺失时兜底看消息里有没有 `Agent lead sent a message:` / `You are a delegated subagent`。
   - 改写 `body.messages` 里 `role=user` 的文本块（wire 格式里连续 user 消息会合并成一条，逐块判断）：

   | 注入块 | 处理 |
   |---|---|
   | 全局设置（AGENTS.md）那段 system-reminder（约 9,800 字） | 整段换成子代理守则（约 400–600 字） |
   | Auto map（项目文件清单，约 1,400 字） | 删 |
   | skills 列表（约 3,100 字） | 删 |
   | current session 快照（约 2,000 字） | 只留 `Current working directory: …` 一行 |
   | time-context、任务 prompt、result delivery guidance、tool_result 等 | 不动 |

2. **子代理守则文件**：`$DSH_HOME/subagent-slim/subagent-rules.md`（热读，改完下一轮生效）。样例见 `config/subagent-rules.example.md`。
3. **工具 `subagent_run`**：和原生 `subagent` 同一套 `ctx.subagents.startActivation`，只多一个 `feedback` 布尔参数：
   - `feedback: true`（默认）→ `delivery: 'parent'`，完成后自动把完成通知投回本会话（与原生一致）；
   - `feedback: false` → `delivery: 'caller'`，**静默**：跑完不发完成通知，父会话不会被叫醒、不多走一步；结果留在子代理的会话日志里（要用 `ctx_inspect` 或读日志查）。
   - 与原生一样可并行（同一条 assistant 消息里连发多个，受 `ctx.subagents.maxActiveSubagents` 上限限制）。

## 目录结构

```
lib/index.js                      插件入口（按 agent 注册 subagent_run；读配置；不自带代理）
lib/client.js                     浏览器半侧：输入框下方的「运行中子代理」列表（conversation.composer.dock 插槽）
src/config/index.mjs              配置层：读 $DSH_HOME/subagent-slim/config.json（热读，支持注释）
src/rules/index.mjs               子代理守则文件读取（热读）+ <system-reminder> 包装
src/detect/index.mjs              子代理会话判定（sid 不以 session- 开头；兜底看消息特征）
src/trim/index.mjs                请求精简：按文本块认 AGENTS / Auto map / skills / current session 并改写
src/processor/index.mjs           网关处理器（hooks.processors 加载）：detect → trim → changed/meta/日志
src/status/index.mjs              subagent_run 运行状态（内存表）+ GET /subagent-slim/state 路由给界面轮询
src/subagent/plan.mjs             subagent_run 参数 → ctx.subagents.startActivation 的 spec（feedback → delivery）
src/subagent/tool.mjs             subagent_run 的工具定义（defineTool）
config/config.example.json        配置示例（带注释）
config/subagent-rules.example.md  子代理守则示例（拷到 $DSH_HOME/subagent-slim/subagent-rules.md）
test/run.mjs                      自测：node test/run.mjs
```

## 为什么做

- 实测（2026-12-24，一个原生子代理）：一次请求约 19,077 input token，其中约 17,200 字符是各种注入，大半用不上；精简后子代理一次请求约 12,198 token。
- 原生子代理跑完一定把完成通知投回父会话，父会话要多走一步；`feedback: false` 取消这条通知，父会话不被叫醒、也不多走一步。
- 但静默不等于划算：简单固定的活（一两个工具就能做完）自己做最省——静默不会少主会话那两步，反而多出子代理的请求（约 1.2 万 token 前缀）。适合静默子代理的是：执行过程长、产出大（把执行轨迹从主会话挪走），或者不想让完成通知叫醒主会话。
- 并行不是静默的卖点：原生 `subagent` 与 `subagent_run` 都能并行（同一条消息连发多个，受并发上限限制）。
- 隐藏名单、tools 裁剪不做子代理专属设置：与主会话一致（`dsh-capability-control` 的隐藏名单本来对所有会话生效，包括子代理）。

## 依赖

请求精简由 **dsh-request-gateway** 加载本插件的处理器模块完成（`hooks.processors`）。只装本插件：请求精简不生效，只有 `subagent_run` 工具可用。不自带代理。

## 安装（与本机 profile 一致）

1. `package.json` 的 dependencies 加 `"dsh-subagent-slim": "link:<路径>/publish/dsh-subagent-slim"`，bundles 加 `"dsh-subagent-slim"`，`node_modules` 里建同名 junction。
2. 建数据目录 `$DSH_HOME/subagent-slim/`：拷 `config/config.example.json` → `config.json`（可省略），拷 `config/subagent-rules.example.md` → `subagent-rules.md` 并按需改正文。
3. 网关配置 `$DSH_HOME/request-gateway/config.json` 的 `hooks.processors` 加一条：

   ```json
   { "id": "subagent-slim",
     "module": "<路径>/publish/dsh-subagent-slim/src/processor/index.mjs",
     "enabled": true,
     "config": { "configPath": "$DSH_HOME/subagent-slim/config.json" } }
   ```

4. 重启 DSH（新工具要重启）；网关处理器模块改动后要杀掉网关 proxy 让 watchdog 重新拉起（与其它网关处理器一样）。

## 配置（`$DSH_HOME/subagent-slim/config.json`，热读，支持注释）

| 字段 | 默认 | 说明 |
|---|---|---|
| enabled | true | 总开关（处理器与工具都看它） |
| rulesFile | 空 | 空 = `$DSH_HOME/subagent-slim/subagent-rules.md`；守则文件缺失时保留原 AGENTS 段不替换，并在 debugLog 下记警告 |
| trim.enabled | true | 子代理请求精简总开关 |
| trim.agentsInstructions | true | AGENTS.md system-reminder → 换守则 |
| trim.autoMap | true | 删 Auto map |
| trim.skills | true | 删 skills 列表 |
| trim.sessionSnapshot | true | current session 快照只留 cwd |
| sessionSidPrefix | `session-` | sid 不以它开头 → 子代理会话 |
| tool.enabled | true | 注册 `subagent_run` 工具 |
| tool.name | `subagent_run` | 工具名；改它要重启 |
| tool.provider | `spawn` | `ctx.subagents` 的 provider 名 |
| runStatus.enabled | true | 在输入框下方显示 `subagent_run` 运行中的子代理（同 dsh-talk 的「后台任务」条）；false = 不显示。热读（路由返回空列表） |
| debugLog | false | 日志里附守则文件缺失等警告 |

## subagent_run 参数

- `description`（必填）：3–5 词的简短任务描述，显示用。
- `prompt`（必填）：自包含的完整任务说明（子代理看不到本会话）。
- `name`（可选）：子代理短名（小写字母/数字/连字符，字母开头，≤32 字符，同级唯一）。
- `feedback`（可选，默认 true）：true = 完成后把完成通知投回本会话；false = 静默，不发通知。简单小活自己做更省；静默适合执行过程长、产出大或不想被通知叫醒的活。

返回值与原生一致：`started subagent <name>`（立刻返回，不阻塞）。

## 运行状态显示

- `subagent_run` 启动的子代理运行期间，会在会话输入框下方出现一条「🐟 子代理 N 个运行中：<description> · 已跑 X 秒」的按钮；点开可看每个子代理的名字、已跑时长、完成后是否回报（`feedback` true/false）。子代理结束时条目自动消失。
- 数据在 DSH 宿主进程内存里（`src/status/index.mjs`），通过 `GET /subagent-slim/state?session=<父会话sid>` 给浏览器半侧 `lib/client.js` 轮询；DSH 重启即清空（子代理也随宿主结束，不会留幽灵条目）。
- 关掉显示：配置 `runStatus.enabled: false`（热读，下一轮界面轮询就返回空）；总开关 `enabled: false` 同样返回空。改 `lib/client.js` 或路由本身要重启 DSH 才生效。
- 只看 `subagent_run` 启动的子代理；原生 `subagent` / `subagent_fork` 不在这条里（它们仍由 DSH 原生通知）。

## 已知限制

- 处理器只对 Anthropic Messages 形状的请求生效（与 dsh-request-gateway 一致）。
- 精简按文本特征认块（`The following workspace instructions may be relevant…`、`Auto map:`、`A skill is a reusable…`、`The following information describes your current session:`）——DSH 改了注入文案就认不出，会原样放行（不会删错东西）；看网关日志 `[subagent-slim] applied …` 确认是否生效。
- 原生 `subagent` 工具仍在运行层注册（可被 dsh-capability-control 隐藏）；本插件不隐藏它，只用 `subagent_run` 提供静默能力。
- 静默子代理的结果不主动送回父会话；要看结果用 `ctx_inspect` 读该子代理会话日志。

## 测试

```
node test/run.mjs
```

## License

MIT
