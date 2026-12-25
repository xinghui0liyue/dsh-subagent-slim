// dsh-subagent-slim 自测：node test/run.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadConfig, defaultRulesPath } from '../src/config/index.mjs'
import { readRules, wrapRules } from '../src/rules/index.mjs'
import { detectSubagent, isSubagentSid } from '../src/detect/index.mjs'
import { trimSubagentRequest, classifyBlock, sessionSnapshotCwdOnly } from '../src/trim/index.mjs'
import { create as createProcessor } from '../src/processor/index.mjs'
import { buildActivationSpec } from '../src/subagent/plan.mjs'
import { startRun, finishRun, listRunning, clearRuns, makeStateHandler, ROUTE as STATUS_ROUTE } from '../src/status/index.mjs'

let pass = 0
let fail = 0
const cases = []
const test = (name, fn) => cases.push({ name, fn })

function tmpDir(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ss-' + tag + '-'))
}

const AGENTS = '<system-reminder>\nThe following workspace instructions may be relevant to your work. Use them as guidance when applicable. More specific instructions take precedence over broader ones.\n\n# 用户全局偏好\n…一大段 AGENTS.md…\n</system-reminder>'
const AUTOMAP = 'Auto map: one inventory of E:\\rpg\\dsh\\dafeiyu so you do not need a discovery round trip.\nEntries (depth <= 2):\n- _classes/\n- _work/'
const SKILLS = '<system-reminder>\nA skill is a reusable set of task-specific instructions. The following skills are available in this session:\n\n<available_skills>\n- `diagnose`\n</available_skills>\n</system-reminder>'
const SESSION = '<system-reminder>\nThe following information describes your current session:\n\nCurrent working directory: "E:\\\\rpg\\\\dsh\\\\dafeiyu".\n\nCurrent DSH file policy: danger-full-access.\n\nCurrent DeepSeek Harness Web GUI URL: "http://127.0.0.1:64124".\n</system-reminder>'
const TIME = '<system-reminder>\nTime sampled while preparing turn 1, step 1: 2026-12-24T20:52:45+08:00[Asia/Shanghai]\nBrowser time zone for this request: unavailable.\n</system-reminder>'

function subagentBody() {
  return {
    system: 'You are an AI agent powered by DeepSeek Harness.',
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'SYS SECTION' }] },
      { role: 'user', content: [
        { type: 'text', text: 'Agent lead sent a message: ' },
        { type: 'text', text: '请把文本 111 保存到文件里' },
        { type: 'text', text: 'Your final answer is delivered automatically if your parent is still online.' },
        { type: 'text', text: AUTOMAP },
        { type: 'text', text: AGENTS },
        { type: 'text', text: SESSION },
        { type: 'text', text: SKILLS },
        { type: 'text', text: TIME },
      ] },
      { role: 'assistant', content: [{ type: 'text', text: '好的' }] },
      { role: 'user', content: [
        { type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'ok' }] },
        { type: 'text', text: 'Auto map: from a later user message' },
      ] },
    ],
  }
}

function rulesOk(text = '你是子代理，只做交代的事。') {
  return { ok: true, path: 'x', text }
}

test('config: 默认值', () => {
  const c = loadConfig(path.join(tmpDir('cfg'), 'nope.json'))
  if (c.enabled !== true || c.trim.enabled !== true || c.tool.name !== 'subagent_run' || c.sessionSidPrefix !== 'session-') throw new Error('默认值不对')
  if (defaultRulesPath().replace(/\\/g, '/').endsWith('subagent-slim/subagent-rules.md') === false) throw new Error('默认守则路径不对: ' + defaultRulesPath())
})

test('config: 带注释的 JSON + 嵌套合并', () => {
  const dir = tmpDir('cfg2')
  const p = path.join(dir, 'config.json')
  fs.writeFileSync(p, '{\n  // 注释\n  "tools": 1,\n  "trim": { "autoMap": false },\n  "tool": { "provider": "acp" } /* 块注释 */\n}\n', 'utf8')
  const c = loadConfig(p)
  if (c.trim.autoMap !== false || c.trim.skills !== true) throw new Error('trim 合并不对')
  if (c.tool.provider !== 'acp' || c.tool.name !== 'subagent_run') throw new Error('tool 合并不对')
})

test('config: 坏文件回退默认并带 configError', () => {
  const dir = tmpDir('cfg3')
  const p = path.join(dir, 'config.json')
  fs.writeFileSync(p, '{ 坏 json', 'utf8')
  const c = loadConfig(p)
  if (!c.configError || c.enabled !== true) throw new Error('应回退默认并记 configError')
})

test('rules: 读文件 + wrap + 缺失', () => {
  const dir = tmpDir('rules')
  const p = path.join(dir, 'r.md')
  fs.writeFileSync(p, '\uFEFF你是子代理。\n', 'utf8')
  const r = readRules({ rulesFile: p })
  if (!r.ok || r.text !== '你是子代理。') throw new Error('读守则不对: ' + JSON.stringify(r))
  if (wrapRules(r.text) !== '<system-reminder>\n你是子代理。\n</system-reminder>') throw new Error('wrap 不对')
  const miss = readRules({ rulesFile: path.join(dir, 'nope.md') })
  if (miss.ok || !miss.error) throw new Error('缺文件应报错')
})

test('detect: sid 判子代理', () => {
  if (isSubagentSid('session-00c9239d-fe93-41ed-892e-a15e47d5d234') !== false) throw new Error('主会话不该判子代理')
  if (isSubagentSid('0f3ea447-5665-471f-a46c-ee1e6e774f45') !== true) throw new Error('uuid 应判子代理')
  if (detectSubagent({ sid: '0f3ea447-5665-471f-a46c-ee1e6e774f45', body: {}, cfg: {} }).by !== 'sid') throw new Error('by 应为 sid')
  if (detectSubagent({ sid: 'session-xx', body: subagentBody(), cfg: {} }).isSubagent !== false) throw new Error('session- 开头就是主会话，不看 body')
})

test('detect: 无 sid 时看消息特征', () => {
  if (detectSubagent({ sid: '', body: subagentBody(), cfg: {} }).isSubagent !== true) throw new Error('应凭消息判定')
  if (detectSubagent({ sid: '', body: { messages: [{ role: 'user', content: '普通消息' }] }, cfg: {} }).isSubagent !== false) throw new Error('普通消息不该判子代理')
})

test('trim: 四个注入块按规则处理', () => {
  const body = subagentBody()
  const cfg = loadConfig(path.join(tmpDir('t1'), 'nope.json'))
  const r = trimSubagentRequest(body, { cfg, rules: rulesOk('守则正文') })
  if (!r.changed) throw new Error('应 changed')
  const s = r.stats
  if (s.replacedAgents !== 1 || s.removedAutoMap !== 2 || s.removedSkills !== 1 || s.trimmedSession !== 1) throw new Error('stats=' + JSON.stringify(s))
  const firstUser = body.messages.find((m) => m.role === 'user' && Array.isArray(m.content) && m.content.some((b) => b.text && b.text.includes('Agent lead')))
  const texts = firstUser.content.map((b) => b.text || '')
  if (texts.some((t) => t.includes('用户全局偏好'))) throw new Error('AGENTS 段没换掉')
  if (!texts.some((t) => t.includes('守则正文'))) throw new Error('守则没写进去')
  if (texts.some((t) => t.startsWith('Auto map:'))) throw new Error('auto map 没删')
  if (texts.some((t) => t.includes('A skill is a reusable'))) throw new Error('skills 没删')
  const sess = texts.find((t) => t.includes('describes your current session'))
  if (!sess || !sess.includes('Current working directory: ') || sess.includes('file policy') || sess.includes('Web GUI')) throw new Error('session 快照没裁成只留 cwd: ' + sess)
  if (!texts.some((t) => t.includes('请把文本 111 保存到文件里'))) throw new Error('prompt 被误删')
  if (!texts.some((t) => t.includes('Time sampled while preparing'))) throw new Error('time-context 被误删')
  const last = body.messages[body.messages.length - 1]
  if (!last.content.some((b) => b.type === 'tool_result')) throw new Error('tool_result 被误删')
  if (last.content.some((b) => b.type === 'text' && b.text.startsWith('Auto map:'))) throw new Error('后续消息里的 auto map 没删')
})

test('trim: 空消息整条丢弃，tool_result 留着', () => {
  const body = { messages: [{ role: 'user', content: [{ type: 'text', text: SKILLS }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'x' }] }] }] }
  const cfg = loadConfig(path.join(tmpDir('t2'), 'nope.json'))
  const r = trimSubagentRequest(body, { cfg, rules: rulesOk() })
  if (!r.changed || body.messages.length !== 1 || body.messages[0].content[0].type !== 'tool_result') throw new Error('空消息没丢或 tool_result 被删')
})

test('trim: 字符串 content 也能处理', () => {
  const body = { messages: [{ role: 'user', content: SKILLS }, { role: 'user', content: AGENTS }, { role: 'user', content: 'hello' }] }
  const cfg = loadConfig(path.join(tmpDir('t3'), 'nope.json'))
  const r = trimSubagentRequest(body, { cfg, rules: rulesOk('守则') })
  if (!r.changed || body.messages.length !== 2) throw new Error('长度=' + body.messages.length)
  if (!body.messages[0].content.includes('守则') || body.messages[1].content !== 'hello') throw new Error('字符串处理不对')
})

test('trim: 守则缺失时不动 AGENTS 段并留 warning', () => {
  const body = subagentBody()
  const cfg = loadConfig(path.join(tmpDir('t4'), 'nope.json'))
  const r = trimSubagentRequest(body, { cfg, rules: { ok: false, text: '', error: '守则文件读取失败: x' } })
  if (r.stats.replacedAgents !== 0 || !r.stats.warnings.length) throw new Error('应留警告且不替换')
  const all = JSON.stringify(body)
  if (!all.includes('用户全局偏好')) throw new Error('AGENTS 原段应保留')
})

test('trim: 开关可单关（autoMap=false 不删）', () => {
  const dir = tmpDir('t5')
  const p = path.join(dir, 'config.json')
  fs.writeFileSync(p, JSON.stringify({ trim: { autoMap: false, skills: false } }), 'utf8')
  const cfg = loadConfig(p)
  const body = subagentBody()
  const r = trimSubagentRequest(body, { cfg, rules: rulesOk() })
  if (r.stats.removedAutoMap !== 0 || r.stats.removedSkills !== 0) throw new Error('关掉的开关仍生效了')
  if (r.stats.replacedAgents !== 1 || r.stats.trimmedSession !== 1) throw new Error('其它开关应仍生效')
})

test('classifyBlock / sessionSnapshotCwdOnly', () => {
  if (classifyBlock(AGENTS) !== 'agents' || classifyBlock(AUTOMAP) !== 'autoMap' || classifyBlock(SKILLS) !== 'skills' || classifyBlock(SESSION) !== 'session' || classifyBlock(TIME) !== null) throw new Error('分类不对')
  const s = sessionSnapshotCwdOnly(SESSION)
  if (!s || !s.includes('Current working directory: ') || s.includes('Web GUI')) throw new Error('snapshot 不对')
  if (sessionSnapshotCwdOnly('<system-reminder>Current session</system-reminder>') !== null) throw new Error('没有 cwd 行应返回 null')
})

test('processor: 主会话不动，子代理才精简', async () => {
  const dir = tmpDir('proc')
  const cfgPath = path.join(dir, 'config.json')
  const rulesPath = path.join(dir, 'rules.md')
  fs.writeFileSync(rulesPath, '你是子代理守则', 'utf8')
  fs.writeFileSync(cfgPath, JSON.stringify({ rulesFile: rulesPath }), 'utf8')
  const proc = createProcessor({ config: { configPath: cfgPath } })
  const main = subagentBody()
  const r1 = await proc.onRequest({ sid: 'session-00c9239d-fe93-41ed-892e-a15e47d5d234', body: main, log: () => {} })
  if (r1.changed) throw new Error('主会话不该改')
  if (!JSON.stringify(main).includes('用户全局偏好')) throw new Error('主会话内容被改了')
  const sub = subagentBody()
  const lines = []
  const r2 = await proc.onRequest({ sid: '0f3ea447-5665-471f-a46c-ee1e6e774f45', body: sub, log: (s) => lines.push(s) })
  if (!r2.changed || r2.meta.slim.by !== 'sid') throw new Error('子代理应改: ' + JSON.stringify(r2))
  if (!lines[0] || !lines[0].includes('[subagent-slim] applied')) throw new Error('没打日志')
  if (JSON.stringify(sub).includes('用户全局偏好')) throw new Error('子代理 AGENTS 没换')
  if (!JSON.stringify(sub).includes('你是子代理守则')) throw new Error('守则没进')
})

test('processor: enabled=false / isCompact 不动', async () => {
  const dir = tmpDir('proc2')
  const cfgPath = path.join(dir, 'config.json')
  fs.writeFileSync(cfgPath, JSON.stringify({ enabled: false }), 'utf8')
  const proc = createProcessor({ config: { configPath: cfgPath } })
  const body = subagentBody()
  const r = await proc.onRequest({ sid: '0f3ea447-5665-471f-a46c-ee1e6e774f45', body, log: () => {} })
  if (r.changed) throw new Error('enabled=false 不该改')
  const dir2 = tmpDir('proc3')
  const cfgPath2 = path.join(dir2, 'config.json')
  fs.writeFileSync(cfgPath2, JSON.stringify({}), 'utf8')
  const proc2 = createProcessor({ config: { configPath: cfgPath2 } })
  const r2 = await proc2.onRequest({ sid: '0f3ea447-5665-471f-a46c-ee1e6e774f45', body: subagentBody(), isCompact: true, log: () => {} })
  if (r2.changed) throw new Error('isCompact 不该改')
})

test('plan: feedback 映射 delivery', () => {
  const cfg = loadConfig(path.join(tmpDir('p1'), 'nope.json'))
  const parent = { id: 'p' }, signal = {}
  const a = buildActivationSpec({ args: { description: 'd', prompt: 'p' }, cfg, parent, signal })
  if (a.delivery !== 'parent') throw new Error('默认应 parent')
  if (a.provider !== 'spawn' || a.label !== 'd' || a.prompt[0].text !== 'p' || a.parent !== parent || a.signal !== signal) throw new Error('spec 基本字段不对')
  if ('name' in a) throw new Error('没给 name 不该带 name 键')
  const b = buildActivationSpec({ args: { description: 'd', prompt: 'p', feedback: false, name: ' helper ' }, cfg, parent, signal, maxDepth: 1 })
  if (b.delivery !== 'caller') throw new Error('feedback=false 应 caller')
  if (b.name !== 'helper' || b.maxDepth !== 1) throw new Error('name/maxDepth 没带上')
  let threw = false
  try { buildActivationSpec({ args: { prompt: '' }, cfg, parent, signal }) } catch { threw = true }
  if (!threw) throw new Error('空 prompt 应报错')
})

test('status: 登记 / 按会话过滤 / 结束移除', () => {
  clearRuns()
  const a = startRun({ session: 'session-aaa', name: 'helper', label: '写文件', feedback: true })
  const b = startRun({ session: 'session-bbb', name: 'agent-1', label: '查配置', feedback: false })
  if (listRunning('session-aaa').length !== 1 || listRunning('session-aaa')[0].name !== 'helper') throw new Error('按会话过滤不对')
  if (listRunning('session-aaa')[0].feedback !== true || listRunning('session-bbb')[0].feedback !== false) throw new Error('feedback 没记对')
  if (listRunning('').length !== 2) throw new Error('空 session 应返回全部')
  finishRun(a)
  if (listRunning('session-aaa').length !== 0 || listRunning('session-bbb').length !== 1) throw new Error('结束移除不对')
  finishRun(b)
  clearRuns()
})

test('status: 路由 GET 返回任务；runStatus.enabled=false 返回空；非 GET 405', async () => {
  clearRuns()
  const id = startRun({ session: 'session-aaa', name: 'helper', label: '写文件', feedback: false })
  const call = async (cfg, method = 'GET', url = STATUS_ROUTE + '?session=session-aaa') => {
    let status = 0
    let body = ''
    const res = { writeHead: (s) => { status = s }, end: (b) => { body = String(b || '') } }
    await makeStateHandler(() => cfg)({ method, url }, res)
    return { status, json: body ? JSON.parse(body) : null }
  }
  const on = await call({ enabled: true, runStatus: { enabled: true } })
  if (on.status !== 200 || !on.json.ok || on.json.tasks.length !== 1 || on.json.tasks[0].label !== '写文件') throw new Error('GET 返回不对: ' + JSON.stringify(on))
  const off = await call({ enabled: true, runStatus: { enabled: false } })
  if (off.status !== 200 || off.json.tasks.length !== 0) throw new Error('runStatus=false 应返回空')
  const masterOff = await call({ enabled: false, runStatus: { enabled: true } })
  if (masterOff.json.tasks.length !== 0) throw new Error('enabled=false 应返回空')
  const post = await call({ enabled: true }, 'POST')
  if (post.status !== 405) throw new Error('POST 应 405')
  finishRun(id)
  clearRuns()
})

for (const c of cases) {
  try { await c.fn(); pass++; console.log('PASS ' + c.name) }
  catch (e) { fail++; console.log('FAIL ' + c.name + ' :: ' + ((e && e.message) || e)) }
}
console.log('---')
console.log((fail === 0 ? 'ALL PASS ' : 'FAILED ') + pass + (fail ? (' / ' + fail + ' fail') : ''))
process.exit(fail === 0 ? 0 : 1)
