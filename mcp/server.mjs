#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, readFileSync } from 'node:fs'
import { writeFile, readFile, unlink, mkdir, rm } from 'node:fs/promises'
import { tmpdir, homedir } from 'node:os'
import { join, basename, delimiter, dirname, resolve as resolvePath, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { createHash } from 'node:crypto'

const execFileAsync = promisify(execFile)
const CLI_NAMES = process.platform === 'win32' ? ['lceda-pro.exe', 'easyeda-pro.exe'] : ['lceda-pro', 'easyeda-pro']

function candidates() {
  const list = []
  if (process.env.EASYEDA_CLI) list.push(process.env.EASYEDA_CLI)
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue
    for (const name of CLI_NAMES) list.push(join(dir, name))
  }
  if (process.platform === 'win32') {
    const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs') : undefined].filter(Boolean)
    for (const root of roots) for (const dir of ['lceda-pro', 'easyeda-pro']) for (const name of CLI_NAMES) list.push(join(root, dir, name))
  } else if (process.platform === 'darwin') {
    for (const name of CLI_NAMES) {
      list.push('/Applications/lceda-pro.app/Contents/MacOS/' + name)
      list.push('/Applications/EasyEDA Pro.app/Contents/MacOS/' + name)
    }
  }
  return [...new Set(list)]
}

let cachedCli
function resolveCli() {
  if (cachedCli && existsSync(cachedCli)) return cachedCli
  const found = candidates().find((p) => existsSync(p))
  if (!found) throw new Error('未找到官方 EasyEDA Pro CLI（lceda-pro / easyeda-pro）。请安装嘉立创EDA(专业版)桌面版，或设置环境变量 EASYEDA_CLI 指向 CLI 可执行文件。')
  cachedCli = found
  return found
}

function parseEnvelope(text) {
  const t = String(text ?? '').trim()
  if (!t) return null
  try { return JSON.parse(t) } catch {}
  for (const line of t.split(/\r?\n/).reverse()) {
    const s = line.trim()
    if (s.startsWith('{') || s.startsWith('[')) {
      try { return JSON.parse(s) } catch {}
    }
  }
  return t.slice(0, 20000)
}

async function runOfficial(args, timeoutMs = 120000) {
  const cli = resolveCli()
  try {
    const res = await execFileAsync(cli, args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: timeoutMs,
      windowsHide: true,
    })
    return { exitCode: 0, envelope: parseEnvelope(res.stdout), stdoutText: String(res.stdout).trim(), stderr: String(res.stderr).trim() || undefined }
  } catch (error) {
    const stdout = typeof error?.stdout === 'string' ? error.stdout : ''
    const stderr = typeof error?.stderr === 'string' ? error.stderr : ''
    const spawnError = typeof error?.code === 'string' ? error.code + ': ' + error.message : undefined
    return {
      exitCode: typeof error?.code === 'number' ? error.code : 1,
      envelope: parseEnvelope(stdout),
      stdoutText: stdout.trim(),
      stderr: stderr.trim() || undefined,
      spawnError,
    }
  }
}

function textResult(payload, isError = false) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2)
  return { content: [{ type: 'text', text }], isError }
}

function envelopeResult(run) {
  const envObj = run.envelope !== null && typeof run.envelope === 'object'
  const failed = run.exitCode !== 0 || Boolean(run.spawnError) || (envObj && !Array.isArray(run.envelope) && run.envelope.ok === false)
  let payload = {}
  if (envObj && !Array.isArray(run.envelope)) payload = { ...run.envelope }
  else if (envObj) payload = { value: run.envelope }
  else if (run.stdoutText) payload = { output: run.stdoutText.slice(0, 20000) }
  payload.exitCode = run.exitCode
  if (run.stderr) payload.stderr = run.stderr
  if (run.spawnError) payload.spawnError = run.spawnError
  return textResult(payload, Boolean(failed))
}

// ---------------------------------------------------------------------------
// Shared helpers for project-level / LCSC tools
// ---------------------------------------------------------------------------

const MAX_TEXT = 15000
const DROP_KEYS = new Set(['params', 'productUrl', 'description', 'productName', 'datasheetUrl', 'smtLabel', 'productId'])

class UserError extends Error {
  constructor(message, hint, extra) {
    super(message)
    this.name = 'UserError'
    this.hint = hint
    this.extra = extra
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function clampInt(value, fallback, min, max) {
  if (!Number.isInteger(value)) return fallback
  return Math.min(Math.max(value, min), max)
}

function errMsg(error) {
  if (error === null || error === undefined) return '未知错误'
  if (typeof error === 'string') return error
  return String(error.message || error.code || error)
}

/**
 * 把任意返回对象裁剪到 MAX_TEXT 以内：先截断超长字符串，再去掉可选冗长字段，最后按比例裁短最大数组。
 * 被裁剪时在根对象标记 truncated/omitted/note，保持 JSON 合法。
 */
function shrinkForCap(payload, maxChars = MAX_TEXT) {
  let cur = JSON.parse(JSON.stringify(payload))
  const fits = () => JSON.stringify(cur).length <= maxChars
  let omitted = Number.isFinite(cur.omitted) ? cur.omitted : 0
  const mark = () => {
    cur.truncated = true
    if (omitted > 0) cur.omitted = omitted
    cur.note = '返回内容超过 ' + maxChars + ' 字符上限，已截断部分数据；请缩小 limit/page 或分批查询。'
  }
  for (let round = 0; round < 24 && !fits(); round++) {
    // 1) trim long strings
    let trimmed = false
    const trimWalk = (node) => {
      if (Array.isArray(node)) { for (const v of node) trimWalk(v); return }
      if (node && typeof node === 'object') {
        for (const k of Object.keys(node)) {
          const v = node[k]
          if (typeof v === 'string' && v.length > 260) { node[k] = v.slice(0, 259) + '…'; trimmed = true } else if (v && typeof v === 'object') trimWalk(v)
        }
      }
    }
    trimWalk(cur)
    if (trimmed && fits()) break
    // 2) drop biggest optional field
    let droppable = null
    const findKey = (node) => {
      if (Array.isArray(node)) { for (const v of node) findKey(v); return }
      if (node && typeof node === 'object') {
        for (const k of Object.keys(node)) {
          if (DROP_KEYS.has(k)) {
            const size = JSON.stringify(node[k]).length
            if (!droppable || size > droppable.size) droppable = { parent: node, key: k, size }
          } else if (node[k] && typeof node[k] === 'object') findKey(node[k])
        }
      }
    }
    findKey(cur)
    if (droppable && droppable.size > 0) {
      delete droppable.parent[droppable.key]
      cur.truncated = true
      continue
    }
    // 3) cut biggest array to 70% (keep at least 1)
    let bestArr = null
    const findArr = (node) => {
      if (Array.isArray(node)) {
        if (node.length > 1) {
          const size = JSON.stringify(node).length
          if (!bestArr || size > bestArr.size) bestArr = { node, size }
        }
        for (const v of node) findArr(v)
      } else if (node && typeof node === 'object') {
        for (const k of Object.keys(node)) findArr(node[k])
      }
    }
    findArr(cur)
    if (bestArr) {
      const curLen = bestArr.node.length
      const targetLen = Math.max(1, Math.floor(curLen * 0.7))
      bestArr.node.length = targetLen
      omitted += curLen - targetLen
      mark()
      continue
    }
    break
  }
  if (!fits()) mark()
  return cur
}

function compactResult(payload, isError = false) {
  const fitted = shrinkForCap(payload)
  if (Array.isArray(fitted.violations) && typeof fitted.count === 'number') {
    fitted.returned = fitted.violations.length
    if (fitted.returned < fitted.count) fitted.truncated = true
  }
  let text = JSON.stringify(fitted)
  if (text.length > MAX_TEXT) {
    text = JSON.stringify({
      ok: fitted && fitted.ok !== undefined ? fitted.ok : undefined,
      truncated: true,
      note: '结果过大且无法结构化裁剪，以下为截断预览',
      preview: text.slice(0, 5000) + '…',
    })
  }
  return { content: [{ type: 'text', text }], isError }
}

function toolError(error, extra = {}) {
  const e = error instanceof UserError ? error : new UserError(errMsg(error), '检查编辑器/网络状态后重试；必要时先调用 easyeda_health 或 easyeda_sessions。')
  const payload = { ok: false, error: e.message }
  if (e.code) payload.code = e.code
  if (e.hint) payload.hint = e.hint
  if (e.extra && typeof e.extra === 'object') Object.assign(payload, e.extra)
  Object.assign(payload, extra)
  return compactResult(payload, true)
}

async function listSessionsRaw() {
  const run = await runOfficial(['session', 'list'], 30000)
  const env = run.envelope
  if (!env || typeof env !== 'object' || env.ok === false) {
    const detail = (env && env.error && env.error.message) || run.spawnError || run.stderr || '未知错误'
    throw new UserError('无法获取编辑器会话列表：' + detail, '确认嘉立创EDA专业版已启动；先调用 easyeda_health 检查 CLI 与编辑器连接。')
  }
  return Array.isArray(env.value) ? env.value : []
}

function normalizeProjectPath(p) {
  if (!p) return ''
  let s = String(p).replace(/\\/g, '/').replace(/\/+$/, '')
  if (process.platform === 'win32') s = s.toLowerCase()
  return s
}

/**
 * 同一 .eprj3 工程允许同时只有一个运行中会话来写入（编辑器与磁盘双向同步，两个会话同写会互相覆盖甚至损坏工程）。
 * 发现目标会话所在工程还有其它 alive 会话时抛 MULTI_SESSION，列出可关闭的 headless 会话；显式设置
 * EASYEDA_ALLOW_SHARED_PROJECT=1 可绕过（仅用于确有把握的只读场景）。
 */
function multiSessionConflict(alive, target) {
  const key = normalizeProjectPath(target.path)
  if (!key) return null
  const siblings = alive.filter((s) => s && s.sessionId !== target.sessionId && normalizeProjectPath(s.path) === key)
  if (!siblings.length) return null
  const all = [target, ...siblings]
  const closable = siblings.filter((s) => s.origin === 'cli' && s.headless === true)
  const sessions = all.map((s) => ({ sessionId: s.sessionId, origin: s.origin || '', headless: s.headless === true, renderId: s.renderId ?? null, title: s.title || '' }))
  const closeCmds = closable.length
    ? closable.map((s) => 'lceda-pro session close --session ' + s.sessionId + ' --destroy').join('；')
    : '用 easyeda_close 关闭自己创建的 CLI 会话（用户窗口不要关）'
  const err = new UserError(
    '同一工程存在 ' + all.length + ' 个运行中会话，拒绝自动选择/写入（.eprj3 双向同步，两个会话同时改写会互相覆盖甚至损坏工程）：' + key,
    '保留一个会话（建议保留可见窗口 ' + target.sessionId + '），先关闭多余的 headless 会话：' + closeCmds + '；再用显式 sessionId 重试。若确需并行，设环境变量 EASYEDA_ALLOW_SHARED_PROJECT=1。',
    { code: 'MULTI_SESSION', sessions },
  )
  err.code = 'MULTI_SESSION'
  return err
}

/**
 * 解析目标会话：显式 sessionId > 环境变量 EASYEDA_SESSION_ID > 最新的运行中会话（renderId 最大）。
 * 所选会话所在工程若还有其它 alive 会话 → 抛 MULTI_SESSION（见 multiSessionConflict）。
 */
async function resolveSession(sessionId) {
  const wanted = typeof sessionId === 'string' ? sessionId.trim() : ''
  const sessions = await listSessionsRaw()
  const alive = sessions.filter((s) => s && s.status === 'alive')
  let target
  if (wanted) {
    target = sessions.find((s) => s && s.sessionId === wanted)
    if (!target) throw new UserError('找不到会话：' + wanted, '调用 easyeda_sessions 查看当前会话列表。')
    if (target.status !== 'alive') throw new UserError('会话不在运行状态（status=' + target.status + '）：' + wanted, '请用 easyeda_open 重新打开工程，或选择其他 alive 会话。')
  } else {
    const envId = (process.env.EASYEDA_SESSION_ID || '').trim()
    if (envId) {
      target = alive.find((s) => s.sessionId === envId)
      if (!target) throw new UserError('环境变量 EASYEDA_SESSION_ID 指向的会话不可用：' + envId, '调用 easyeda_sessions 查看运行中的会话，或移除该环境变量。')
    } else {
      if (!alive.length) throw new UserError('没有运行中的编辑器会话。', '用 easyeda_open 打开工程或空白编辑器（不要关闭用户已打开的会话）。')
      target = [...alive].sort((a, b) => (Number(b.renderId) || 0) - (Number(a.renderId) || 0))[0]
    }
  }
  if (process.env.EASYEDA_ALLOW_SHARED_PROJECT !== '1') {
    const conflict = multiSessionConflict(alive, target)
    if (conflict) throw conflict
  }
  return { sessionId: target.sessionId, session: target, aliveCount: alive.length }
}

let invokeTempSeq = 0
async function invokeEditor(sessionId, code, args, opts = {}) {
  const timeoutMs = Number.isInteger(opts.timeoutMs) ? Math.min(Math.max(opts.timeoutMs, 1000), 86400000) : 60000
  const temp = join(tmpdir(), 'easyeda-mcp-' + process.pid + '-' + Date.now() + '-' + (++invokeTempSeq) + '.js')
  try {
    await writeFile(temp, code, 'utf8')
    const argv = ['invoke', '--session', sessionId, '--code-file', temp]
    if (args !== undefined) argv.push('--args', JSON.stringify(args))
    if (opts.fn) argv.push('--fn', opts.fn)
    if (opts.timeoutMs !== undefined) argv.push('--timeout', String(timeoutMs))
    const run = await runOfficial(argv, timeoutMs + 20000)
    const env = run.envelope
    if (run.exitCode !== 0 || run.spawnError || !env || typeof env !== 'object' || env.ok === false) {
      const e = env && typeof env === 'object' && env.error ? env.error : null
      const msg = (e && (e.message || e.code)) || run.stderr || run.spawnError || (run.stdoutText || '').slice(0, 1200) || ('invoke 失败，exitCode=' + run.exitCode)
      const err = new Error(String(msg))
      if (e && e.code) err.code = e.code
      err.hint = '编辑器调用失败：确认目标会话仍运行、文档已加载；可用 easyeda_sessions 查看会话，必要时重试。'
      throw err
    }
    return env.value
  } finally {
    await unlink(temp).catch(() => {})
  }
}

// ---------------------------------------------------------------------------
// LCSC modules (lcsc.mjs is owned by lcsc-dev; dynamic import so the server
// still starts and reports a clear error if the file is missing/broken)
// ---------------------------------------------------------------------------

let lcscPromise = null
async function loadLcsc() {
  if (!lcscPromise) {
    lcscPromise = import('./lcsc.mjs').catch((e) => {
      lcscPromise = null
      throw new UserError('lcsc.mjs 加载失败：' + errMsg(e), 'lcsc.mjs 应位于 mcp/ 目录并与 server.mjs 同包发布；请确认安装包包含 mcp/lcsc.mjs。')
    })
  }
  let mod
  try { mod = await lcscPromise } catch (e) { lcscPromise = null; throw e }
  for (const fn of ['searchParts', 'partDetail', 'bomCost', 'searchAlternatives']) {
    if (typeof mod[fn] !== 'function') {
      lcscPromise = null
      throw new UserError('lcsc.mjs 缺少导出函数：' + fn, '请检查 mcp/lcsc.mjs 是否为 0.2.0 版本。')
    }
  }
  return mod
}

function normalizeProductCode(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  const m = raw.match(/C\d+/i)
  return m ? m[0].toUpperCase() : raw.toUpperCase()
}

function requireProductCode(value, label) {
  const code = normalizeProductCode(value)
  if (!/^C\d+$/.test(code)) {
    throw new UserError((label || 'productCode') + ' 格式应为 C 开头加数字（如 C8734），收到：' + JSON.stringify(value ?? null), '例：{"productCode":"C8734"}')
  }
  return code
}

function lcscResult(r, extra = {}) {
  if (!r || typeof r !== 'object') {
    return compactResult({ ok: false, error: 'lcsc 模块未返回数据', hint: '检查 mcp/lcsc.mjs 实现与网络连接。' }, true)
  }
  const payload = { ...r, ...extra }
  if (payload.ok === undefined) payload.ok = true
  const isErr = payload.ok === false
  if (isErr) {
    const e = payload.error
    if (e && typeof e === 'object') {
      if (e.code) payload.code = e.code
      payload.error = e.message || e.code || 'lcsc 调用失败'
    } else if (!payload.error) {
      payload.error = 'lcsc 调用失败'
    }
    payload.hint = payload.hint || '可能是参数问题、网络异常或上游风控。国内源限流时 lcsc.mjs 会自动降级国际源（source:"lcsc-intl"，价格按汇率折算为 CNY 估算并标 estimatedCny:true / exchangeRate），可稍后重试。'
  }
  return compactResult(payload, isErr)
}

async function runLcsc(tool, input) {
  const lcsc = await loadLcsc()
  if (tool === 'lcsc_search') {
    const query = String(input.query ?? '').trim()
    if (!query) throw new UserError('query 必填', '例：{"query":"NE555","limit":5}')
    const r = await lcsc.searchParts({
      query,
      limit: clampInt(input.limit, 8, 1, 20),
      page: clampInt(input.page, 1, 1, 100),
      inStockOnly: input.inStockOnly !== false,
    })
    return lcscResult(r)
  }
  if (tool === 'lcsc_part') {
    const productCode = requireProductCode(input.productCode, 'productCode')
    const r = await lcsc.partDetail({ productCode })
    return lcscResult(r, { productCode })
  }
  if (tool === 'lcsc_alternatives') {
    const productCode = requireProductCode(input.productCode, 'productCode')
    const limit = clampInt(input.limit, 5, 1, 15)
    const r = await lcsc.searchAlternatives({ productCode, limit })
    return lcscResult(r, { productCode, limit })
  }
  if (tool === 'lcsc_bom_quote') {
    if (!Array.isArray(input.items) || !input.items.length) throw new UserError('items 必填且为非空数组', '例：{"items":[{"productCode":"C8734","quantity":2}]}')
    if (input.items.length > 200) throw new UserError('items 过多（上限 200 行）', '请分批询价。')
    const items = input.items.map((it, i) => {
      if (!it || typeof it !== 'object' || Array.isArray(it)) throw new UserError('items[' + i + '] 必须是对象', '形如 {"productCode":"C8734","quantity":2}')
      const productCode = requireProductCode(it.productCode, 'items[' + i + '].productCode')
      const quantity = it.quantity
      if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 1e7) throw new UserError('items[' + i + '].quantity 必须是正整数', '例：quantity: 2')
      return { productCode, quantity }
    })
    const r = await lcsc.bomCost({ items })
    return lcscResult(r, { items })
  }
  throw new UserError('未知 lcsc 工具：' + tool)
}

// ---------------------------------------------------------------------------
// Embedded editor-side scripts (run inside EasyEDA via `invoke --code-file`).
// They must be self-contained, avoid template literals/backticks, and return
// plain JSON-serializable values.
// ---------------------------------------------------------------------------

const PCB_DRC_JS = String.raw`
const out = { violations: [] };
const J = function (v) { try { return JSON.parse(JSON.stringify(v === undefined ? null : v)); } catch (e) { return null; } };
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
const wanted = __CLI__.args && __CLI__.args.uuid;
let pcbs = [];
try { pcbs = await eda.dmt_Pcb.getAllPcbsInfo(); } catch (e) { out.listError = String(e && (e.message || e)); }
pcbs = Array.isArray(pcbs) ? pcbs : [];
let target = null;
if (wanted) {
  target = pcbs.filter(function (p) { return p && p.uuid === wanted; })[0] || null;
  if (!target) return { noPcb: true, wanted: wanted, pcbsCount: pcbs.length, listError: out.listError };
} else {
  try { const cur = await eda.dmt_Pcb.getCurrentPcbInfo(); if (cur && cur.uuid) target = pcbs.filter(function (p) { return p.uuid === cur.uuid; })[0] || cur; } catch (e) {}
  if (!target) target = pcbs[0] || null;
}
if (!target) return { noPcb: true, pcbsCount: pcbs.length, listError: out.listError };
const tabId = await eda.dmt_EditorControl.openDocument(target.uuid);
const tab = typeof tabId === 'string' ? tabId : String((tabId && (tabId.tabId || tabId.id)) || tabId);
let ready = false;
try { ready = !!(await eda.dmt_EditorControl.waitForDocumentReady(tab, 20000)); } catch (e) { out.readyError = String(e && (e.message || e)); }
try { await eda.dmt_EditorControl.activateDocument(tab); } catch (e) {}
await sleep(350);
out.pcb = { uuid: target.uuid, name: target.name || '', tabId: tab, ready: ready };
try {
  out.result = J(await eda.pcb_Drc.checkDetailed());
  out.mode = 'checkDetailed';
} catch (e) {
  out.checkError = String(e && (e.message || e.code || e));
  if (e && e.code) out.checkErrorCode = String(e.code);
  try { out.result = J(await eda.pcb_Drc.getDrcResult()); out.mode = 'getDrcResult'; } catch (e2) { out.lastResultError = String(e2 && (e2.message || e2)); }
  try { const arr = await eda.pcb_Drc.check(true, false, true); out.fallbackViolations = J(Array.isArray(arr) ? arr : []); } catch (e3) { out.fallbackError = String(e3 && (e3.message || e3)); }
}
return out;
`

const SCH_DRC_JS = String.raw`
const out = { pages: [] };
const J = function (v) { try { return JSON.parse(JSON.stringify(v === undefined ? null : v)); } catch (e) { return null; } };
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
const wanted = __CLI__.args && __CLI__.args.uuid;
let pages = [];
try { pages = await eda.dmt_Schematic.getAllSchematicPagesInfo(); } catch (e) { out.listError = String(e && (e.message || e)); }
pages = Array.isArray(pages) ? pages : [];
if (wanted) pages = pages.filter(function (p) { return p && p.uuid === wanted; });
if (!pages.length) return { noPage: true, pagesCount: 0, wanted: wanted || '', listError: out.listError };
for (const p of pages) {
  const rec = { pageUuid: p.uuid, pageName: p.name || '', parentSchematicUuid: p.parentSchematicUuid || '' };
  try {
    const tabId = await eda.dmt_EditorControl.openDocument(p.uuid);
    const tab = typeof tabId === 'string' ? tabId : String((tabId && (tabId.tabId || tabId.id)) || tabId);
    rec.tabId = tab;
    try { rec.ready = !!(await eda.dmt_EditorControl.waitForDocumentReady(tab, 20000)); } catch (e) { rec.readyError = String(e && (e.message || e)); }
    try { await eda.dmt_EditorControl.activateDocument(tab); } catch (e) {}
    await sleep(450);
    try {
      const v = await eda.sch_Drc.check(true, false, true);
      rec.violations = J(Array.isArray(v) ? v : (v ? [v] : []));
      rec.mode = 'checkVerbose';
    } catch (e) {
      rec.checkError = String(e && (e.message || e.code || e));
      try { rec.passBool = !!(await eda.sch_Drc.check(true, false, false)); rec.mode = 'checkBool'; } catch (e2) { rec.boolError = String(e2 && (e2.message || e2)); }
    }
  } catch (e) {
    rec.error = String(e && (e.message || e));
  }
  out.pages.push(rec);
}
return out;
`

const EXPORT_JS = String.raw`
const args = __CLI__.args || {};
const kinds = Array.isArray(args.kinds) && args.kinds.length ? args.kinds : ['gerber', 'bom', 'pickplace'];
const want = function (k) { return kinds.indexOf(k) >= 0; };
const bomPref = args.bomSource === 'sch' ? 'sch' : args.bomSource === 'pcb' ? 'pcb' : 'auto';
const out = { warnings: [], files: {} };
const J = function (v) { try { return JSON.parse(JSON.stringify(v === undefined ? null : v)); } catch (e) { return null; } };
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
const msg = function (e) { return String(e && (e.message || e.code || e)); };
const toBase64 = function (u8) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
  return btoa(s);
};
const decodeText = function (u8) {
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8.subarray(2));
  if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8.subarray(2));
  return new TextDecoder('utf-8').decode(u8);
};
const countRows = function (text) {
  const lines = String(text || '').split(/\r?\n/).filter(function (l) { return l.trim().length > 0; });
  return Math.max(0, lines.length - 1);
};
const fileInfo = async function (f, withText) {
  if (!f) return null;
  const buf = await f.arrayBuffer();
  const u8 = new Uint8Array(buf);
  const info = { name: typeof f.name === 'string' ? f.name : '', mime: typeof f.type === 'string' ? f.type : '', size: u8.length, b64: toBase64(u8) };
  if (withText) info.rows = countRows(decodeText(u8));
  return info;
};
let proj = null;
try { proj = J(await eda.dmt_Project.getCurrentProjectInfo()); } catch (e) {}
let pcbs = [];
try { pcbs = await eda.dmt_Pcb.getAllPcbsInfo(); } catch (e) { out.warnings.push('读取 PCB 列表失败：' + msg(e)); }
pcbs = Array.isArray(pcbs) ? pcbs : [];
let pages = [];
try { pages = await eda.dmt_Schematic.getAllSchematicPagesInfo(); } catch (e) { out.warnings.push('读取原理图页列表失败：' + msg(e)); }
pages = Array.isArray(pages) ? pages : [];
let targetPcb = null;
if (pcbs.length) {
  try { const cur = await eda.dmt_Pcb.getCurrentPcbInfo(); if (cur && cur.uuid) targetPcb = pcbs.filter(function (p) { return p.uuid === cur.uuid; })[0] || null; } catch (e) {}
  if (!targetPcb) targetPcb = pcbs[0];
}
let pcbOpen = false, schOpen = false;
const openDoc = async function (uuid) {
  const tabId = await eda.dmt_EditorControl.openDocument(uuid);
  const tab = typeof tabId === 'string' ? tabId : String((tabId && (tabId.tabId || tabId.id)) || tabId);
  try { await eda.dmt_EditorControl.waitForDocumentReady(tab, 20000); } catch (e) {}
  try { await eda.dmt_EditorControl.activateDocument(tab); } catch (e) {}
  await sleep(400);
};
const openPcb = async function () {
  if (!targetPcb) return;
  if (pcbOpen && !schOpen) return;
  await openDoc(targetPcb.uuid);
  pcbOpen = true; schOpen = false;
};
const openSch = async function () {
  if (!pages.length) return;
  if (schOpen) return;
  await openDoc(pages[0].uuid);
  schOpen = true; pcbOpen = false;
};
if (proj) out.project = { uuid: proj.uuid || '', friendlyName: proj.friendlyName || '', name: proj.name || '' };
if (targetPcb) out.pcb = { uuid: targetPcb.uuid, name: targetPcb.name || '' };
if (pages.length) out.schematics = { pageCount: pages.length, firstPage: { uuid: pages[0].uuid, name: pages[0].name || '' } };
// --- BOM ---
if (want('bom')) {
  let pcbInfo = null, schInfo = null;
  if (bomPref !== 'sch' && targetPcb) {
    try {
      await openPcb();
      pcbInfo = await fileInfo(await eda.pcb_ManufactureData.getBomFile('bom', 'csv'), true);
      if (pcbInfo) pcbInfo.source = 'pcb';
    } catch (e) { out.warnings.push('PCB BOM 导出失败：' + msg(e)); }
  }
  const needSch = bomPref === 'sch' || !pcbInfo || (bomPref === 'auto' && pcbInfo.rows === 0);
  if (needSch && pages.length) {
    try {
      await openSch();
      schInfo = await fileInfo(await eda.sch_ManufactureData.getBomFile('bom', 'csv'), true);
      if (schInfo) schInfo.source = 'sch';
    } catch (e) { out.warnings.push('原理图 BOM 导出失败：' + msg(e)); }
  }
  let chosen = null;
  if (bomPref === 'sch') chosen = schInfo;
  else if (bomPref === 'pcb') chosen = pcbInfo;
  else if (schInfo && (schInfo.rows > 0 || !pcbInfo)) chosen = schInfo;
  else chosen = pcbInfo || schInfo;
  if (chosen) out.files.bom = chosen;
  else out.warnings.push('BOM 导出失败：当前工程没有可导出的 PCB/原理图，或导出 API 异常');
}
// --- pickplace ---
if (want('pickplace')) {
  if (targetPcb) {
    try {
      await openPcb();
      const info = await fileInfo(await eda.pcb_ManufactureData.getPickAndPlaceFile('pickplace.csv', 'csv'), true);
      if (info) out.files.pickplace = info;
    } catch (e) { out.warnings.push('坐标文件(Pick&Place)导出失败：' + msg(e)); }
  } else out.warnings.push('坐标文件(Pick&Place)导出跳过：当前工程没有 PCB');
}
// --- gerber ---
if (want('gerber')) {
  if (targetPcb) {
    try {
      await openPcb();
      const info = await fileInfo(await eda.pcb_ManufactureData.getGerberFile('gerber'), false);
      if (info) out.files.gerber = info;
      try {
        const pls = (await eda.pcb_PrimitivePolyline.getAll()) || [];
        for (const p of pls) {
          if (!p || Number(p.layer) !== 11) continue;
          let src = '';
          try { src = String(p.polygon && p.polygon.getSource ? p.polygon.getSource() : p.polygon); } catch (e2) { continue; }
          const nums = src.split(',').map(Number).filter(function (v) { return !isNaN(v); });
          if (nums.length < 4) continue;
          const xs = [], ys = [];
          for (let i = 0; i + 1 < nums.length; i += 2) { xs.push(nums[i]); ys.push(nums[i + 1]); }
          const bw = Math.max.apply(null, xs) - Math.min.apply(null, xs);
          const bh = Math.max.apply(null, ys) - Math.min.apply(null, ys);
          out.board = { wMil: Math.round(bw * 10) / 10, hMil: Math.round(bh * 10) / 10, wMm: Math.round(bw * 0.0254 * 100) / 100, hMm: Math.round(bh * 0.0254 * 100) / 100 };
          break;
        }
      } catch (e2) {}
    } catch (e) { out.warnings.push('Gerber 导出失败：' + msg(e)); }
  } else out.warnings.push('Gerber 导出跳过：当前工程没有 PCB');
}
return out;
`

// ---------------------------------------------------------------------------
// DRC
// ---------------------------------------------------------------------------

function compactPcbViolation(v) {
  if (!v || typeof v !== 'object') return { raw: String(v) }
  const o = {}
  for (const k of ['ruleName', 'errorType', 'obj1', 'obj1Type', 'obj2', 'obj2Type', 'explanation']) {
    const val = v[k]
    if (val === undefined || val === null || val === '') continue
    o[k] = typeof val === 'string' ? val.slice(0, 240) : val
  }
  if (Array.isArray(v.layerIds)) o.layerIds = v.layerIds
  if (v.position && typeof v.position === 'object') o.position = { x: v.position.x, y: v.position.y }
  for (const k of ['minDistance', 'clearance', 'globalIndex']) if (v[k] !== undefined && v[k] !== null) o[k] = v[k]
  return o
}

function compactSchViolation(v, page) {
  const prims = Array.isArray(v && v.primitives)
    ? v.primitives.map((p) => {
        const o = { primitiveId: p && p.primitiveId !== undefined ? String(p.primitiveId) : '' }
        if (p && p.name) o.name = String(p.name).slice(0, 120)
        if (p && p.designator) o.designator = String(p.designator)
        if (p && p.sheet) o.sheet = String(p.sheet)
        return o
      })
    : []
  const o = { type: (v && v.type) || 'error', rule: (v && v.rule) || '', primitives: prims }
  if (v && v.net) o.net = String(v.net)
  o.page = page.pageName || page.pageUuid
  o.pageUuid = page.pageUuid
  return o
}

async function runDrc(input) {
  const target = input.target === 'sch' ? 'sch' : input.target === 'pcb' ? 'pcb' : null
  if (!target) throw new UserError('target 必填且只能是 "pcb" 或 "sch"', '例：{"target":"pcb"} 或 {"target":"sch"}')
  const { sessionId } = await resolveSession(input.sessionId)
  const uuid = typeof input.uuid === 'string' && input.uuid.trim() ? input.uuid.trim() : undefined
  const maxViolations = clampInt(input.maxViolations, 100, 0, 500)

  if (target === 'pcb') {
    const raw = await invokeEditor(sessionId, PCB_DRC_JS, uuid ? { uuid } : undefined, { timeoutMs: 90000 })
    if (!raw || raw.noPcb) {
      return compactResult({
        ok: false, target: 'pcb', sessionId,
        error: raw && raw.wanted ? ('找不到指定的 PCB：' + raw.wanted) : '当前工程没有 PCB',
        hint: '先用 easyeda_invoke / 工程文件创建 PCB 并保存，再运行 DRC；可用 easyeda_invoke 查询 dmt_Pcb.getAllPcbsInfo()。',
        ...(raw && raw.pcbsCount !== undefined ? { pcbsCount: raw.pcbsCount } : {}),
        ...(raw && raw.listError ? { listError: raw.listError } : {}),
      }, true)
    }
    const res = raw.result
    const pcb = raw.pcb || {}
    const fallbackArr = Array.isArray(raw.fallbackViolations) ? raw.fallbackViolations : null
    let state = res && res.state ? String(res.state) : (fallbackArr ? (fallbackArr.length ? 'failed' : 'passed') : '')
    let violationsRaw = []
    if (res && Array.isArray(res.violations)) violationsRaw = res.violations
    else if (fallbackArr) violationsRaw = fallbackArr
    const compacted = violationsRaw.map(compactPcbViolation)
    const totalCount = res && Number.isFinite(res.totalCount) ? res.totalCount : compacted.length
    const failedItems = res && Number.isFinite(res.failedItems) ? res.failedItems : undefined
    const finalState = state === 'passed' || state === 'failed'
    const incomplete = !finalState || state === 'incomplete'
    const passed = state === 'passed' && totalCount === 0 && (failedItems === undefined || failedItems === 0)
    const payload = {
      ok: true, target: 'pcb', sessionId, passed,
      count: totalCount,
      state: state || 'unknown',
      violationCount: compacted.length,
      violations: compacted.slice(0, maxViolations),
      pcb: { uuid: pcb.uuid, name: pcb.name },
    }
    if (compacted.length > maxViolations) { payload.omitted = compacted.length - maxViolations; payload.truncated = true }
    if (failedItems !== undefined) payload.failedItems = failedItems
    if (res && res.checkedAt) payload.checkedAt = res.checkedAt
    if (raw.mode) payload.mode = raw.mode
    if (pcb.ready === false) payload.ready = false
    if (incomplete) {
      payload.incomplete = true
      if (raw.checkError) payload.checkError = raw.checkError
      if (raw.checkErrorCode) payload.checkErrorCode = raw.checkErrorCode
      if (raw.lastResultError) payload.lastResultError = raw.lastResultError
      if (raw.fallbackError) payload.fallbackError = raw.fallbackError
      if (raw.checkError && /INCOMPLETE/i.test(raw.checkError)) payload.error = 'INCOMPLETE_RESULT'
    }
    if (!passed) {
      if (!finalState) payload.hint = '未能取得完整 PCB DRC 结果（检查可能未完成），不得视为通过；请确认 PCB 已保存/加载后重试，或先查 getDrcResult()。'
      else if (incomplete) payload.hint = 'PCB DRC 未完整完成（INCOMPLETE_RESULT，可能存在检查规则执行失败），不得视为通过；请重试或先保存工程后再查。'
      else if (state === 'failed') payload.hint = '存在 PCB DRC 违规；按 violations 的 ruleName/obj1/obj2/position 定位修复后重查。'
    }
    return compactResult(payload)
  }

  // --- schematic DRC: one check per page, aggregate + dedupe ---
  const raw = await invokeEditor(sessionId, SCH_DRC_JS, uuid ? { uuid } : undefined, { timeoutMs: 180000 })
  if (!raw || raw.noPage) {
    return compactResult({
      ok: false, target: 'sch', sessionId,
      error: raw && raw.wanted ? ('找不到指定的原理图页：' + raw.wanted) : '当前工程没有原理图页',
      hint: '先用 easyeda_invoke / 工程文件创建原理图并保存；可用 easyeda_invoke 查询 dmt_Schematic.getAllSchematicPagesInfo()。',
      ...(raw && raw.listError ? { listError: raw.listError } : {}),
    }, true)
  }
  const pagesRaw = Array.isArray(raw.pages) ? raw.pages : []
  const seen = new Set()
  const all = []
  const pages = []
  const warnings = []
  let errorsCount = 0
  let warningsCount = 0
  let unverifiedFailPages = 0
  let deduped = 0
  for (const rec of pagesRaw) {
    const pageInfo = { uuid: rec.pageUuid, name: rec.pageName || rec.pageUuid }
    const list = []
    if (Array.isArray(rec.violations)) {
      for (const v of rec.violations) {
        const cv = compactSchViolation(v, rec)
        const sig = JSON.stringify([cv.type, cv.rule, cv.net || '', cv.primitives.map((p) => p.primitiveId).sort()])
        if (seen.has(sig)) {
          deduped++
          pageInfo.duplicates = (pageInfo.duplicates || 0) + 1
          continue
        }
        seen.add(sig)
        all.push(cv)
        list.push(cv)
        if (cv.type === 'warn') warningsCount++
        else errorsCount++
      }
      pageInfo.checked = true
      pageInfo.errorCount = list.filter((v) => v.type !== 'warn').length
      pageInfo.warnCount = list.filter((v) => v.type === 'warn').length
    } else if (rec.passBool === false) {
      unverifiedFailPages++
      pageInfo.checked = false
      pageInfo.errorCount = 0
      pageInfo.note = '严格布尔 DRC 返回 false，但未取得明细（checkVerbose 失败）'
    } else if (rec.passBool === true) {
      pageInfo.checked = true
      pageInfo.errorCount = 0
      pageInfo.warnCount = 0
      pageInfo.note = '严格布尔 DRC 返回 true（未取得明细）'
    } else {
      pageInfo.checked = false
    }
    if (rec.checkError) pageInfo.checkError = rec.checkError
    if (rec.boolError) pageInfo.boolError = rec.boolError
    if (rec.error) pageInfo.error = rec.error
    if (rec.ready === false) warnings.push('页面 ' + pageInfo.name + ' 未确认文档就绪（waitForDocumentReady=false）')
    pages.push(pageInfo)
  }
  const passed = errorsCount === 0 && unverifiedFailPages === 0
  const strictPassed = passed && warningsCount === 0
  const payload = {
    ok: true, target: 'sch', sessionId, passed, strictPassed,
    count: all.length, errors: errorsCount, warnings: warningsCount,
    violations: all.slice(0, maxViolations),
    pages,
  }
  if (all.length > maxViolations) { payload.omitted = all.length - maxViolations; payload.truncated = true }
  if (deduped > 0) payload.deduped = deduped
  if (unverifiedFailPages > 0) payload.unverifiedFailPages = unverifiedFailPages
  if (warnings.length) payload.warnings = warnings
  if (!passed) payload.hint = '存在原理图 DRC error/fatalError；按 violations 的 rule/page/primitives 定位修复后重查。'
  return compactResult(payload)
}

// ---------------------------------------------------------------------------
// Export (Gerber / BOM / Pick&Place) — editor returns base64, Node writes files
// ---------------------------------------------------------------------------

function decodeCheckedB64(info, label) {
  if (!info || typeof info.b64 !== 'string') throw new Error((label || '文件') + ' 回传数据缺失（b64 为空）')
  if (info.b64.length === 0 && Number(info.size) > 0) throw new Error((label || '文件') + ' 回传 base64 为空，但声明大小 ' + info.size + ' 字节')
  const buf = Buffer.from(info.b64, 'base64')
  if (Number.isFinite(info.size) && buf.length !== Number(info.size)) {
    throw new Error((label || '文件') + ' 回传长度不符：期望 ' + info.size + ' 字节，实际 ' + buf.length + ' 字节（可能被截断）')
  }
  return buf
}

function readZipEntries(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('ZIP 数据为空或过短')
  let eocd = -1
  const minPos = Math.max(0, buf.length - 22 - 65535)
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('不是有效的 ZIP（找不到中央目录结束标记）')
  const totalEntries = buf.readUInt16LE(eocd + 10)
  let offset = buf.readUInt32LE(eocd + 16)
  if (offset === 0xffffffff || totalEntries === 0xffff) throw new Error('不支持 ZIP64 格式')
  const entries = []
  for (let idx = 0; idx < totalEntries; idx++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) throw new Error('ZIP 中央目录损坏（第 ' + (idx + 1) + ' 项）')
    const flags = buf.readUInt16LE(offset + 8)
    const method = buf.readUInt16LE(offset + 10)
    const compSize = buf.readUInt32LE(offset + 20)
    const uncompSize = buf.readUInt32LE(offset + 24)
    const nameLen = buf.readUInt16LE(offset + 28)
    const extraLen = buf.readUInt16LE(offset + 30)
    const commentLen = buf.readUInt16LE(offset + 32)
    const localOff = buf.readUInt32LE(offset + 42)
    const nameBuf = buf.subarray(offset + 46, offset + 46 + nameLen)
    const rawName = (flags & 0x800) ? nameBuf.toString('utf8') : nameBuf.toString('latin1')
    offset += 46 + nameLen + extraLen + commentLen
    if (compSize === 0xffffffff || localOff === 0xffffffff) throw new Error('不支持 ZIP64 条目')
    const name = rawName.replace(/\\/g, '/')
    if (name.endsWith('/')) continue
    const safe = name.split('/').filter((seg) => seg && seg !== '.' && seg !== '..').join('/')
    if (!safe) continue
    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) throw new Error('ZIP 本地文件头损坏：' + safe)
    const lNameLen = buf.readUInt16LE(localOff + 26)
    const lExtraLen = buf.readUInt16LE(localOff + 28)
    const dataStart = localOff + 30 + lNameLen + lExtraLen
    if (dataStart + compSize > buf.length) throw new Error('ZIP 条目数据越界：' + safe)
    const comp = buf.subarray(dataStart, dataStart + compSize)
    let data
    if (method === 0) data = Buffer.from(comp)
    else if (method === 8) data = inflateRawSync(comp)
    else throw new Error('不支持的 ZIP 压缩方式 ' + method + '：' + safe)
    if (uncompSize > 0 && data.length !== uncompSize) throw new Error('ZIP 条目解压长度不符：' + safe)
    entries.push({ name: safe, data })
  }
  return entries
}

async function extractGerberZip(buf, destDir) {
  const entries = readZipEntries(buf)
  if (!entries.length) throw new Error('ZIP 中没有可解包的文件')
  await rm(destDir, { recursive: true, force: true })
  await mkdir(destDir, { recursive: true })
  const written = []
  for (const ent of entries) {
    const target = join(destDir, ...ent.name.split('/'))
    if (!target.startsWith(destDir + sep)) throw new Error('ZIP 条目路径越界：' + ent.name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, ent.data)
    written.push({ name: ent.name, bytes: ent.data.length })
  }
  return written
}

async function resolveOutDir(requested) {
  const envDir = (process.env.EASYEDA_EXPORT_DIR || '').trim()
  const raw = typeof requested === 'string' && requested.trim() ? requested.trim() : (envDir || join(tmpdir(), 'easyeda-export'))
  const dir = resolvePath(raw)
  await mkdir(dir, { recursive: true })
  return dir
}

/**
 * 导出制造文件并落盘，返回结构化结果（不转成 MCP content）。runExport 与 easyeda_order_pack 共用。
 */
async function exportArtifacts(sessionId, kinds, bomSource, outDir) {
  const startedAt = Date.now()
  const raw = await invokeEditor(sessionId, EXPORT_JS, { kinds, bomSource }, { timeoutMs: 180000 })
  if (!raw || typeof raw !== 'object') throw new UserError('导出脚本无返回数据', '确认编辑器会话正常；可先调用 easyeda_sessions / easyeda_health。')
  const files = []
  const warnings = Array.isArray(raw.warnings) ? raw.warnings.slice() : []
  const rawFiles = raw.files && typeof raw.files === 'object' ? raw.files : {}

  if (kinds.includes('bom')) {
    if (rawFiles.bom) {
      try {
        const info = rawFiles.bom
        const buf = decodeCheckedB64(info, 'BOM')
        const file = join(outDir, 'bom.csv')
        await writeFile(file, buf)
        const rows = countDataRows(decodeBomBuffer(buf))
        files.push({ kind: 'bom', file, bytes: buf.length, source: info.source || bomSource, rows })
      } catch (e) { warnings.push('BOM 写盘失败：' + errMsg(e)) }
    } else warnings.push('未取得 BOM 数据')
  }

  if (kinds.includes('pickplace')) {
    if (rawFiles.pickplace) {
      try {
        const info = rawFiles.pickplace
        const buf = decodeCheckedB64(info, '坐标文件')
        const file = join(outDir, 'pickplace.csv')
        await writeFile(file, buf)
        const rows = countDataRows(decodeBomBuffer(buf))
        files.push({ kind: 'pickplace', file, bytes: buf.length, rows })
      } catch (e) { warnings.push('坐标文件写盘失败：' + errMsg(e)) }
    } else warnings.push('未取得坐标文件(Pick&Place)数据')
  }

  let gerberMeta = null
  if (kinds.includes('gerber')) {
    if (rawFiles.gerber) {
      try {
        const info = rawFiles.gerber
        const buf = decodeCheckedB64(info, 'Gerber ZIP')
        const zipPath = join(outDir, 'gerber.zip')
        await writeFile(zipPath, buf)
        files.push({ kind: 'gerber-zip', file: zipPath, bytes: buf.length })
        const gerberDir = join(outDir, 'gerber')
        try {
          const entries = await extractGerberZip(buf, gerberDir)
          for (const ent of entries) files.push({ kind: 'gerber', file: join(gerberDir, ent.name), bytes: ent.bytes })
          gerberMeta = { zipBytes: buf.length, dir: gerberDir, extracted: true, entries: entries.map((e) => e.name) }
        } catch (e) {
          warnings.push('Gerber zip 解包失败（已保留 zip）：' + errMsg(e))
          gerberMeta = { zipBytes: buf.length, dir: gerberDir, extracted: false, error: errMsg(e) }
        }
      } catch (e) { warnings.push('Gerber 写盘失败：' + errMsg(e)) }
    } else warnings.push('未取得 Gerber ZIP 数据')
  }

  const payload = { ok: true, sessionId, outDir, project: raw.project || null, files }
  if (raw.pcb) payload.pcb = raw.pcb
  if (raw.schematics) payload.schematics = raw.schematics
  if (raw.board) payload.board = raw.board
  if (gerberMeta) payload.gerber = gerberMeta
  if (warnings.length) payload.warnings = warnings
  payload.elapsedMs = Date.now() - startedAt
  return payload
}

/**
 * 出口门禁（0.6.0）：导出制造文件 / 下单包前强制重跑 easyeda_pcb_metrics；
 * passed:false 时返回阻断 payload（ok:false, blocked:true, failed[]），不落任何文件。
 * 例外：process/mechanical 与 metrics 一致；BOM-only 导出不经此门。
 */
async function exportGateBlock(input, toolName) {
  let ev
  try {
    ev = await evaluateMetrics({ sessionId: input.sessionId, process: input.process, mechanical: input.mechanical, mechanicalFile: input.mechanicalFile, limits: input.limits }, true)
  } catch (e) {
    return {
      ok: false, blocked: true, blockedBy: 'easyeda_pcb_metrics', tool: toolName,
      error: '出口门禁无法运行 easyeda_pcb_metrics：' + errMsg(e),
      hint: '先确认编辑器会话正常（easyeda_health / easyeda_sessions），再重跑 ' + toolName + '。',
    }
  }
  if (ev.r.errorPayload) {
    return {
      ok: false, blocked: true, blockedBy: 'easyeda_pcb_metrics', tool: toolName,
      error: ev.r.errorPayload.error || '当前工程没有 PCB，不能导出制造文件',
      hint: ev.r.errorPayload.hint,
    }
  }
  if (!ev.r.passed) {
    return {
      ok: false, blocked: true, blockedBy: 'easyeda_pcb_metrics', tool: toolName,
      passed: false, failed: ev.r.failed, geomHash: ev.r.geomHash,
      failedGates: (ev.r.gates || []).filter((g) => !g.pass).map((g) => ({ id: g.id, actual: g.actual, required: g.required, note: g.note })),
      error: '门禁未通过，拒绝导出/下单：' + ev.r.failed.join(', '),
      hint: '先按 failedGates 修正并重跑 easyeda_pcb_metrics 直到 passed:true；这是硬门，不能用 easyeda_drc passed 替代。',
    }
  }
  return null
}

async function runExport(input) {
  const allKinds = ['gerber', 'bom', 'pickplace']
  let kinds = allKinds
  if (input.kinds !== undefined) {
    if (!Array.isArray(input.kinds) || !input.kinds.length) throw new UserError('kinds 必须是非空数组，元素为 gerber / bom / pickplace', '例：{"kinds":["gerber","bom","pickplace"]}')
    kinds = [...new Set(input.kinds.map((k) => String(k)))]
    const bad = kinds.filter((k) => !allKinds.includes(k))
    if (bad.length) throw new UserError('不支持的 kinds：' + bad.join(', '), '仅支持 gerber、bom、pickplace。')
  }
  const bomSource = input.bomSource === 'sch' ? 'sch' : input.bomSource === 'pcb' ? 'pcb' : 'auto'
  const { sessionId } = await resolveSession(input.sessionId)
  if (kinds.some((k) => k === 'gerber' || k === 'pickplace')) {
    const blocked = await exportGateBlock({ ...input, sessionId }, 'easyeda_export')
    if (blocked) return compactResult(blocked, true)
  }
  const outDir = await resolveOutDir(input.outDir)
  const payload = await exportArtifacts(sessionId, kinds, bomSource, outDir)
  if (!payload.files.length) {
    payload.ok = false
    payload.error = '没有导出任何文件'
    payload.hint = '确认工程已保存且包含 PCB/原理图，且编辑器会话对应正确工程；详见 warnings。'
    return compactResult(payload, true)
  }
  return compactResult(payload)
}

// ---------------------------------------------------------------------------
// BOM parsing (EasyEDA exports UTF-16LE BOM + TAB-delimited text)
// ---------------------------------------------------------------------------

function decodeBomBuffer(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le')
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
    const sw = Buffer.from(b.subarray(2))
    for (let i = 0; i + 1 < sw.length; i += 2) { const t = sw[i]; sw[i] = sw[i + 1]; sw[i + 1] = t }
    return sw.toString('utf16le')
  }
  return b.toString('utf8').replace(/^\uFEFF/, '')
}

function countDataRows(text) {
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim().length > 0)
  return Math.max(0, lines.length - 1)
}

function detectDelimiter(firstLine) {
  const counts = { '\t': 0, ',': 0, ';': 0 }
  let inQ = false
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i]
    if (ch === '"') { if (inQ && firstLine[i + 1] === '"') i++; else inQ = !inQ }
    else if (!inQ && ch in counts) counts[ch]++
  }
  if (counts['\t'] > 0) return '\t'
  if (counts[','] > 0 && counts[','] >= counts[';']) return ','
  if (counts[';'] > 0) return ';'
  return '\t'
}

function splitDelimited(line, delim) {
  const out = []
  let cur = ''
  let inQ = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQ) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++ } else inQ = false } else cur += ch
    } else if (ch === '"' && cur.trim() === '') {
      inQ = true
      cur = ''
    } else if (ch === delim) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out.map((s) => s.trim())
}

function normHeader(h) {
  return String(h || '').toLowerCase().replace(/[\s_\-/.()#:：]+/g, '')
}

function mapBomColumns(headers) {
  const norm = headers.map(normHeader)
  const idx = {}
  const take = (key, test) => {
    if (idx[key] !== undefined) return
    const i = norm.findIndex(test)
    if (i >= 0) idx[key] = i
  }
  take('no', (h) => ['no', '序号', 'item', 'index', 'itemno', 'row', '编号'].includes(h))
  take('designator', (h) => ['designator', 'designators', 'reference', 'references', 'refdes', '位号', '器件位号', '元件位号', '标号'].includes(h))
  take('quantity', (h) => ['quantity', 'qty', 'count', '数量', '用量'].includes(h))
  take('comment', (h) => ['comment', 'comments', '器件', '名称', '器件名称', '元件名称', 'name'].includes(h))
  take('footprint', (h) => ['footprint', 'package', '封装', '封装名称'].includes(h))
  take('value', (h) => ['value', '参数', '值', '参数值'].includes(h))
  take('manufacturerPart', (h) => ['manufacturerpart', 'manufacturerpartnumber', 'mpn', 'mfrpart', '制造商料号', '厂家料号', '厂商料号', '制造商型号', '厂家型号'].includes(h))
  take('manufacturer', (h) => ['manufacturer', 'mfr', '制造商', '厂家', '厂商', '品牌'].includes(h))
  take('productCode', (h) => ['supplierpart', 'supplierpartnumber', 'lcscpart', 'lcscpartnumber', 'lcsc编号', 'lcsc料号', '供应商编号', '供应商料号', '立创商城编号', '立创编号', '商品编号', 'productcode', 'jlcpcbpart', 'jlcpcbpartnumber'].includes(h) || (h.includes('lcsc') && (h.includes('part') || h.includes('编号') || h.includes('料号') || h.includes('code'))) || (h.includes('supplier') && h.includes('part')))
  take('supplier', (h) => ['supplier', '供应商', '供应商名称', '供应商名'].includes(h))
  return idx
}

function parseBomText(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '')
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0)
  if (!lines.length) return { rows: [], headers: [], delimiter: '\t', warnings: [] }
  const delim = detectDelimiter(lines[0])
  const headers = splitDelimited(lines[0], delim)
  const idx = mapBomColumns(headers)
  if (Object.keys(idx).length === 0) {
    throw new UserError('无法识别 BOM 表头：' + headers.slice(0, 12).join(' | '), '支持 EasyEDA 导出 BOM（Designator/Quantity/Supplier Part 等）或常见中文列名；请确认 BOM 文件内容。')
  }
  const rows = []
  const warnings = []
  for (let li = 1; li < lines.length; li++) {
    const cells = splitDelimited(lines[li], delim)
    if (!cells.some((c) => c !== '')) continue
    const get = (k) => {
      const i = idx[k]
      return i === undefined || i < 0 || i >= cells.length ? '' : cells[i]
    }
    const designatorText = get('designator')
    const designators = designatorText ? designatorText.split(/[,;、\s]+/).map((s) => s.trim()).filter(Boolean) : []
    const rawCode = get('productCode').trim()
    let productCode = ''
    let codeNote = ''
    if (rawCode) {
      const m = rawCode.replace(/\s+/g, '').match(/C\d+/i)
      if (m) productCode = m[0].toUpperCase()
      else codeNote = 'Supplier Part 值不是 LCSC 料号格式（应为 Cxxxx）：' + rawCode
    } else if (idx.productCode === undefined) {
      // Header has no LCSC column: scan non-designator cells for C<digits> (>=2 digits avoids C1 designator confusion)
      for (let ci = 0; ci < cells.length; ci++) {
        if (ci === idx.designator) continue
        const c = cells[ci].trim()
        if (/^C\d{2,}$/i.test(c)) { productCode = c.toUpperCase(); break }
      }
    }
    const qtyRaw = get('quantity')
    const qtyParsed = Number.parseInt(String(qtyRaw).replace(/[^\d-]/g, ''), 10)
    const quantity = Number.isFinite(qtyParsed) && qtyParsed > 0 ? qtyParsed : (designators.length || 0)
    const comment = get('comment')
    const value = get('value')
    const footprint = get('footprint')
    const manufacturerPart = get('manufacturerPart')
    const manufacturer = get('manufacturer')
    const supplier = get('supplier')
    const noRaw = get('no')
    const noNum = noRaw !== '' ? Number(noRaw) : NaN
    if (!designatorText && !productCode && !comment && !value && !manufacturerPart && !rawCode) continue
    const row = { designators, quantity }
    if (Number.isFinite(noNum)) row.no = noNum
    if (comment) row.comment = comment
    if (footprint) row.footprint = footprint
    if (value) row.value = value
    if (manufacturerPart) row.manufacturerPart = manufacturerPart
    if (manufacturer) row.manufacturer = manufacturer
    row.productCode = productCode
    if (supplier) row.supplier = supplier
    if (codeNote) row.codeNote = codeNote
    rows.push(row)
  }
  if (!rows.length) warnings.push('BOM 文件只有表头，没有数据行')
  return { rows, headers, delimiter: delim, warnings }
}

function buildQuoteItems(rows) {
  const map = new Map()
  const unmatched = []
  for (const r of rows) {
    if (!r.productCode) {
      const u = { designators: r.designators, quantity: r.quantity || 1 }
      if (r.no !== undefined) u.no = r.no
      if (r.comment) u.comment = r.comment
      if (r.value) u.value = r.value
      if (r && r.codeNote) u.supplierPart = r.codeNote.replace(/^Supplier Part 值不是 LCSC 料号格式（应为 Cxxxx）：/, '')
      u.reason = r.codeNote || '缺少 LCSC 料号（Supplier Part 列为空，且行内未找到 Cxxxx 编号）'
      unmatched.push(u)
      continue
    }
    let g = map.get(r.productCode)
    if (!g) {
      g = { productCode: r.productCode, quantity: 0, designators: [] }
      map.set(r.productCode, g)
    }
    g.quantity += r.quantity > 0 ? r.quantity : (r.designators.length || 1)
    for (const d of r.designators) if (!g.designators.includes(d)) g.designators.push(d)
  }
  const items = [...map.values()]
  return { items, unmatched }
}

function normalizeDirectItems(rawItems) {
  if (!Array.isArray(rawItems) || !rawItems.length) throw new UserError('items 必填且为非空数组', '例：{"items":[{"productCode":"C8734","quantity":2}]}')
  if (rawItems.length > 200) throw new UserError('items 过多（上限 200 行）', '请分批询价。')
  return rawItems.map((it, i) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) throw new UserError('items[' + i + '] 必须是对象', '形如 {"productCode":"C8734","quantity":2}')
    const productCode = requireProductCode(it.productCode, 'items[' + i + '].productCode')
    const quantity = it.quantity
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 1e7) throw new UserError('items[' + i + '].quantity 必须是正整数', '例：quantity: 2')
    return { productCode, quantity }
  })
}

async function runBomQuote(input) {
  const lcsc = await loadLcsc()
  const wantQuote = input.quote !== false

  // Mode A: direct items (no editor needed)
  if (input.items !== undefined) {
    const items = normalizeDirectItems(input.items)
    const payload = { ok: true, source: 'items', currency: null, items, bom: [], unmatched: [] }
    if (!wantQuote) {
      payload.quote = null
      payload.note = 'quote=false：仅规范化 items，未调用 bomCost'
      return compactResult(payload)
    }
    const r = await lcsc.bomCost({ items })
    if (!r || r.ok === false) {
      payload.ok = false
      payload.error = (r && r.error && (r.error.message || r.error.code)) || 'lcsc.bomCost 调用失败'
      if (r && r.error && r.error.code) payload.code = r.error.code
      payload.hint = '询价接口失败（可能是网络/上游风控）；可稍后重试。items 已通过校验。'
      return compactResult(payload, true)
    }
    payload.quote = r
    payload.totals = r.totals
    payload.currency = r.currency || null
    if (Array.isArray(r.warnings) && r.warnings.length) payload.warnings = r.warnings
    return compactResult(payload)
  }

  // Mode B: read BOM from the open project
  const { sessionId } = await resolveSession(input.sessionId)
  const source = input.source === 'sch' ? 'sch' : input.source === 'pcb' ? 'pcb' : 'auto'
  const raw = await invokeEditor(sessionId, EXPORT_JS, { kinds: ['bom'], bomSource: source }, { timeoutMs: 120000 })
  if (!raw || !raw.files || !raw.files.bom) {
    const w = raw && Array.isArray(raw.warnings) ? raw.warnings.join('；') : ''
    throw new UserError('无法从工程导出 BOM' + (w ? '：' + w : ''), '确认目标会话打开的是含 PCB/原理图且已保存的工程；也可改用 items 直接询价。')
  }
  const info = raw.files.bom
  const buf = decodeCheckedB64(info, 'BOM')
  const text = decodeBomBuffer(buf)
  const parsed = parseBomText(text)
  if (!parsed.rows.length) throw new UserError('BOM 没有数据行（仅表头）', '当前工程可能为空，或器件尚未放入原理图/PCB 并保存；确认后重试。')
  const { items, unmatched } = buildQuoteItems(parsed.rows)
  const warnings = [...(Array.isArray(raw.warnings) ? raw.warnings : []), ...(parsed.warnings || [])]
  if (parsed.rows.some((r) => !r.designators.length && r.productCode)) warnings.push('存在没有位号的数据行（可能为机械件/测试点）；已按其数量计入询价')
  if (unmatched.length) warnings.push(unmatched.length + ' 行缺少有效 LCSC 料号，未纳入询价（见 unmatched）')

  const usedSource = info.source || source
  const payload = {
    ok: true, sessionId, source: usedSource, bomSource: usedSource,
    project: raw.project || null,
    bomFile: { name: info.name || 'bom.csv', bytes: buf.length, rows: parsed.rows.length, delimiter: parsed.delimiter === '\t' ? 'tab' : parsed.delimiter, encoding: 'utf-16le' },
    bom: parsed.rows,
    items,
    unmatched,
  }
  if (!wantQuote) {
    payload.quote = null
    payload.note = 'quote=false：仅解析 BOM，未调用 bomCost'
  } else if (!items.length) {
    payload.quote = null
    warnings.push('BOM 中没有可询价的 LCSC 料号（所有行缺少 Supplier Part）')
  } else {
    const r = await lcsc.bomCost({ items })
    if (!r || r.ok === false) {
      payload.ok = false
      payload.error = (r && r.error && (r.error.message || r.error.code)) || 'lcsc.bomCost 调用失败'
      if (r && r.error && r.error.code) payload.code = r.error.code
      payload.hint = 'BOM 已解析成功，但询价接口失败（可能网络/上游风控）；可稍后重试，或把上面 items 直接传给 lcsc_bom_quote({items}) 单独询价。'
      payload.warnings = warnings
      return compactResult(payload, true)
    }
    const byCode = new Map(items.map((it) => [it.productCode, it.designators || []]))
    const quote = { ...r }
    if (Array.isArray(r.lines)) {
      quote.lines = r.lines.map((line) => {
        if (!line || typeof line !== 'object') return line
        const code = String(line.productCode || '').toUpperCase()
        return { ...line, designators: line.designators || byCode.get(code) || [] }
      })
    }
    payload.quote = quote
    payload.totals = r.totals
    payload.currency = r.currency || null
    if (Array.isArray(r.warnings) && r.warnings.length) warnings.push(...r.warnings)
  }
  if (warnings.length) payload.warnings = warnings
  return compactResult(payload)
}

// ---------------------------------------------------------------------------
// Process profiles (DFM) + PCB geometry quality gate (easyeda_pcb_metrics)
// ---------------------------------------------------------------------------

let PROCESS_PROFILES_CACHE = null
function loadProcessProfiles() {
  if (PROCESS_PROFILES_CACHE) return PROCESS_PROFILES_CACHE
  try {
    const raw = readFileSync(new URL('./process-profiles.json', import.meta.url), 'utf8')
    PROCESS_PROFILES_CACHE = JSON.parse(raw)
  } catch (e) {
    PROCESS_PROFILES_CACHE = { profiles: {}, loadError: errMsg(e) }
  }
  return PROCESS_PROFILES_CACHE
}

// 几何指纹（0.6.0）：easyeda_pcb_metrics 与写前校验 / easyeda_pcb_stage 共用同一段算法，
// 任何器件位置/走线/过孔/位号/铺铜数量变化都会改变 hash。hash 字符串形如 "xxxxxxxx-N-M-K"。
const GEOM_HASH_JS = String.raw`
let __geoHash = 5381;
const __mix = function (s) { for (let i = 0; i < s.length; i++) { __geoHash = (Math.imul(__geoHash, 33) ^ s.charCodeAt(i)) >>> 0; } };
const __r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
const computeGeomHash = function (comps, lines, vias, attrs, poursCount) {
  __geoHash = 5381;
  const cs = (comps || []).map(function (c) { return String((c && c.designator) || '') + '@' + __r2(c && c.x) + ',' + __r2(c && c.y) + 'r' + __r2(c && c.rotation); }).sort();
  __mix('C:' + cs.length + '|' + cs.join(';'));
  const ls = (lines || []).map(function (l) { return String((l && l.net) || '') + '@' + __r2(l && l.startX) + ',' + __r2(l && l.startY) + '>' + __r2(l && l.endX) + ',' + __r2(l && l.endY) + 'l' + __r2(l && l.layer) + 'w' + __r2(l && l.lineWidth); }).sort();
  __mix('L:' + ls.length + '|' + ls.join(';'));
  const vs = (vias || []).map(function (v) { return String((v && v.net) || '') + '@' + __r2(v && v.x) + ',' + __r2(v && v.y) + 'h' + __r2(v && v.holeDiameter) + 'd' + __r2(v && v.diameter); }).sort();
  __mix('V:' + vs.length + '|' + vs.join(';'));
  const as = (attrs || []).filter(function (a) { return a && (a.key === 'Designator' || a.key === 'Value'); }).map(function (a) { return String(a.key) + ':' + String(a.parentPrimitiveId || '') + '@' + __r2(a.x) + ',' + __r2(a.y) + 'r' + __r2(a.rotation); }).sort();
  __mix('A:' + as.length + '|' + as.join(';'));
  __mix('P:' + (poursCount === null || poursCount === undefined ? '?' : poursCount));
  return ('00000000' + __geoHash.toString(16)).slice(-8) + '-' + (comps || []).length + '-' + (lines || []).length + '-' + (vias || []).length;
};
`

// 轻量现场指纹（0.6.0）：写前校验用。只激活现有 PCB 文档并 getAll，不做任何修改。
const PCB_HASH_JS = String.raw`
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
let pcbs = [];
try { pcbs = (await eda.dmt_Pcb.getAllPcbsInfo()) || []; } catch (e) {}
pcbs = Array.isArray(pcbs) ? pcbs : [];
let target = null;
try { const cur = await eda.dmt_Pcb.getCurrentPcbInfo(); if (cur && cur.uuid) target = pcbs.filter(function (p) { return p && p.uuid === cur.uuid; })[0] || cur; } catch (e) {}
if (!target) target = pcbs[0] || null;
if (!target) return { noPcb: true, hash: '' };
try {
  const tabId = await eda.dmt_EditorControl.openDocument(target.uuid);
  const tab = typeof tabId === 'string' ? tabId : String((tabId && (tabId.tabId || tabId.id)) || tabId);
  await eda.dmt_EditorControl.waitForDocumentReady(tab, 20000);
  await eda.dmt_EditorControl.activateDocument(tab);
  await sleep(120);
} catch (e) {}
let comps = [], lines = [], vias = [], attrs = [], poursCount = null;
try { comps = (await eda.pcb_PrimitiveComponent.getAll()) || []; } catch (e) {}
try { lines = (await eda.pcb_PrimitiveLine.getAll()) || []; } catch (e) {}
try { vias = (await eda.pcb_PrimitiveVia.getAll()) || []; } catch (e) {}
try { attrs = (await eda.pcb_PrimitiveAttribute.getAll()) || []; } catch (e) {}
try { const p = await eda.pcb_PrimitivePour.getAll(); poursCount = p ? p.length : 0; } catch (e) {}
` + GEOM_HASH_JS + String.raw`
return { noPcb: false, pcb: target.name || '', hash: computeGeomHash(comps, lines, vias, attrs, poursCount), components: comps.length, lines: lines.length, vias: vias.length, pours: poursCount };
`

// 在编辑器内计算几何指标并返回摘要（不把 3500 段 JSON 拉回来）。只读：除打开/激活 PCB 文档外不修改任何图元。
const PCB_METRICS_JS = String.raw`
` + GEOM_HASH_JS + String.raw`
const args = __CLI__.args || {};
const out = {};
const round = function (v, d) { if (typeof v !== 'number' || !isFinite(v)) return null; const m = Math.pow(10, d === undefined ? 3 : d); return Math.round(v * m) / m; };
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
const msg = function (e) { return String(e && (e.message || e.code || e)); };

let pcbs = [];
try { pcbs = await eda.dmt_Pcb.getAllPcbsInfo(); } catch (e) { out.listError = msg(e); }
pcbs = Array.isArray(pcbs) ? pcbs : [];
let target = null;
const wanted = args.pcbUuid;
if (wanted) {
  target = pcbs.filter(function (p) { return p && p.uuid === wanted; })[0] || null;
  if (!target) return { noPcb: true, wanted: wanted, pcbsCount: pcbs.length, listError: out.listError };
} else {
  try { const cur = await eda.dmt_Pcb.getCurrentPcbInfo(); if (cur && cur.uuid) target = pcbs.filter(function (p) { return p.uuid === cur.uuid; })[0] || cur; } catch (e) {}
  if (!target) target = pcbs[0] || null;
}
if (!target) return { noPcb: true, pcbsCount: pcbs.length, listError: out.listError };
const tabId = await eda.dmt_EditorControl.openDocument(target.uuid);
const tab = typeof tabId === 'string' ? tabId : String((tabId && (tabId.tabId || tabId.id)) || tabId);
try { await eda.dmt_EditorControl.waitForDocumentReady(tab, 20000); } catch (e) { out.readyError = msg(e); }
try { await eda.dmt_EditorControl.activateDocument(tab); } catch (e) {}
await sleep(350);
out.pcb = { uuid: target.uuid, name: target.name || '' };

const MIL2MM = 0.0254;
let board = null;
try {
  const pls = (await eda.pcb_PrimitivePolyline.getAll()) || [];
  for (const p of pls) {
    if (!p || Number(p.layer) !== 11) continue;
    let src = '';
    try { src = String(p.polygon && p.polygon.getSource ? p.polygon.getSource() : p.polygon); } catch (e) { continue; }
    const nums = src.split(',').map(Number).filter(function (v) { return !isNaN(v); });
    if (nums.length < 4) continue;
    const xs = [], ys = [];
    for (let i = 0; i + 1 < nums.length; i += 2) { xs.push(nums[i]); ys.push(nums[i + 1]); }
    board = { x0: Math.min.apply(null, xs), y0: Math.min.apply(null, ys), x1: Math.max.apply(null, xs), y1: Math.max.apply(null, ys) };
    break;
  }
} catch (e) { out.boardError = msg(e); }
if (board) {
  board.w = board.x1 - board.x0; board.h = board.y1 - board.y0;
  out.board = { x0: round(board.x0, 1), y0: round(board.y0, 1), x1: round(board.x1, 1), y1: round(board.y1, 1), w: round(board.w, 1), h: round(board.h, 1) };
  out.boardMm = { w: round(board.w * MIL2MM, 2), h: round(board.h * MIL2MM, 2) };
}

let comps = [], pads = [];
try { comps = (await eda.pcb_PrimitiveComponent.getAll()) || []; } catch (e) { out.compError = msg(e); }
try { pads = (await eda.pcb_PrimitivePad.getAll()) || []; } catch (e) { out.padError = msg(e); }
function padBox(q) {
  let w = q.pad && q.pad[1] ? Number(q.pad[1]) : 0;
  let h = q.pad && q.pad[2] ? Number(q.pad[2]) : 0;
  if (!(w > 0 && h > 0)) return null;
  const rr = ((Number(q.rotation) || 0) % 180 + 180) % 180;
  if (rr > 45 && rr < 135) { const t = w; w = h; h = t; }
  const qx = Number(q.x) || 0, qy = Number(q.y) || 0;
  return [qx - w / 2, qy - h / 2, qx + w / 2, qy + h / 2];
}
const compList = [];
for (const c of comps) {
  const cid = c && c.primitiveId !== undefined ? String(c.primitiveId) : '';
  const my = cid ? pads.filter(function (q) { return q && String(q.primitiveId).indexOf(cid) === 0; }) : [];
  let bx0 = 1e18, by0 = 1e18, bx1 = -1e18, by1 = -1e18;
  const myPads = [];
  for (const q of my) {
    const pw = q.pad && q.pad[1] ? Number(q.pad[1]) : 0;
    const ph = q.pad && q.pad[2] ? Number(q.pad[2]) : 0;
    const qx = Number(q.x) || 0, qy = Number(q.y) || 0;
    const pb = padBox(q);
    if (pb) {
      bx0 = Math.min(bx0, pb[0]); bx1 = Math.max(bx1, pb[2]);
      by0 = Math.min(by0, pb[1]); by1 = Math.max(by1, pb[3]);
    }
    myPads.push({ n: q.padNumber === undefined ? '' : String(q.padNumber), x: qx, y: qy, w: pw, h: ph, net: q.net || '', box: pb });
  }
  if (bx0 > bx1) { bx0 = bx1 = Number(c.x) || 0; by0 = by1 = Number(c.y) || 0; }
  // 整件 bbox（含丝印/本体，0.6.0）：pcb_Primitive.getPrimitivesBBox([器件 id])；失败时回退焊盘盒
  let full = null;
  try {
    const b = cid ? await eda.pcb_Primitive.getPrimitivesBBox([cid]) : null;
    if (b && isFinite(b.minX) && isFinite(b.minY) && isFinite(b.maxX) && isFinite(b.maxY)) full = [b.minX, b.minY, b.maxX, b.maxY];
  } catch (e) {}
  compList.push({ d: String(c.designator || ''), cid: cid, x: Number(c.x) || 0, y: Number(c.y) || 0, rot: Number(c.rotation) || 0, fp: (c.footprint && c.footprint.name) || '', x0: bx0, y0: by0, x1: bx1, y1: by1, full: full, pads: myPads });
}
// 位号/属性（0.6.0）：位号框取属性图元的真实 bbox，不用 24*len 估算。
const labelList = [];
let attrError = '';
let attrsAll = [];
try {
  attrsAll = (await eda.pcb_PrimitiveAttribute.getAll()) || [];
  const byParent = {};
  for (const c of comps) { if (c && c.primitiveId !== undefined) byParent[String(c.primitiveId)] = String(c.designator || ''); }
  for (const a of attrsAll) {
    if (!a || a.key !== 'Designator') continue;
    let bb = null;
    try {
      const b = await eda.pcb_Primitive.getPrimitivesBBox([a.primitiveId]);
      if (b && isFinite(b.minX) && isFinite(b.minY) && isFinite(b.maxX) && isFinite(b.maxY)) bb = [b.minX, b.minY, b.maxX, b.maxY];
    } catch (e) {}
    if (!bb) continue;
    labelList.push({ d: byParent[String(a.parentPrimitiveId)] || '?', v: String(a.value === undefined ? '' : a.value), layer: Number(a.layer) || 0, x: Number(a.x) || 0, y: Number(a.y) || 0, rot: Number(a.rotation) || 0, bb: bb });
  }
} catch (e) { attrError = msg(e); }

let lines = [], vias = [];
try { lines = (await eda.pcb_PrimitiveLine.getAll()) || []; } catch (e) { out.lineError = msg(e); }
try { vias = (await eda.pcb_PrimitiveVia.getAll()) || []; } catch (e) { out.viaError = msg(e); }

const SHORT_MIL = 0.5 / MIL2MM;
const segs = [];
const netAgg = {};
let totalLenMil = 0, shortCount = 0, diagTotal = 0, diagBad = 0;
const widths = {};
const layerUse = {};
const lenList = [];
for (const l of lines) {
  const x1 = Number(l.startX), y1 = Number(l.startY), x2 = Number(l.endX), y2 = Number(l.endY);
  if (!isFinite(x1) || !isFinite(y1) || !isFinite(x2) || !isFinite(y2)) continue;
  const net = String(l.net || '');
  const layer = Number(l.layer);
  const w = Number(l.lineWidth) || 0;
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.sqrt(dx * dx + dy * dy);
  totalLenMil += len;
  lenList.push(len);
  if (len < SHORT_MIL) shortCount++;
  widths[String(w)] = (widths[String(w)] || 0) + 1;
  layerUse[String(layer)] = (layerUse[String(layer)] || 0) + 1;
  let ang = 0;
  if (len > 1e-6) {
    let a = Math.atan2(dy, dx) * 180 / Math.PI;
    a = ((a % 180) + 180) % 180;
    ang = a;
    if (dx !== 0 && dy !== 0) {
      diagTotal++;
      const r = a % 45;
      if (Math.min(r, 45 - r) > 1.5) diagBad++;
    }
  }
  segs.push({ net: net, layer: layer, x1: x1, y1: y1, x2: x2, y2: y2, w: w, len: len, ang: ang });
  const rec = netAgg[net] || (netAgg[net] = { segs: 0, lenMil: 0, vias: 0 });
  rec.segs++; rec.lenMil += len;
}
lenList.sort(function (a, b) { return a - b; });
const medianLen = lenList.length ? lenList[Math.floor(lenList.length / 2)] : 0;
const minLen = lenList.length ? lenList[0] : 0;

const endpoints = {};
for (let i = 0; i < segs.length; i++) {
  const s = segs[i];
  const pts = [[s.x1, s.y1], [s.x2, s.y2]];
  for (const pt of pts) {
    const k = s.net + '|' + s.layer + '|' + Math.round(pt[0] * 1000) + ',' + Math.round(pt[1] * 1000);
    (endpoints[k] = endpoints[k] || []).push(i);
  }
}
let c45 = 0, c90 = 0, cOther = 0, cCollinear = 0, junctions = 0;
for (const k in endpoints) {
  const arr = endpoints[k];
  if (arr.length < 2) continue;
  if (arr.length > 2) { junctions++; continue; }
  const a = segs[arr[0]], b = segs[arr[1]];
  let d = Math.abs(a.ang - b.ang) % 180;
  if (d > 90) d = 180 - d;
  if (d < 1.5) cCollinear++;
  else if (Math.abs(d - 45) <= 3) c45++;
  else if (Math.abs(d - 90) <= 3) c90++;
  else cOther++;
}

let minHole = null, minDia = null, minAnn = null, gndVias = 0;
const viaInPadSamples = [];
let inPadSame = 0, inPadDiff = 0;
for (const v of vias) {
  const net = String(v.net || '');
  const hole = Number(v.holeDiameter), dia = Number(v.diameter);
  const x = Number(v.x), y = Number(v.y);
  if (isFinite(hole) && (minHole === null || hole < minHole)) minHole = hole;
  if (isFinite(dia) && (minDia === null || dia < minDia)) minDia = dia;
  if (isFinite(hole) && isFinite(dia)) {
    const ann = (dia - hole) / 2;
    if (minAnn === null || ann < minAnn) minAnn = ann;
  }
  if (/^GND/i.test(net)) gndVias++;
  const rec = netAgg[net] || (netAgg[net] = { segs: 0, lenMil: 0, vias: 0 });
  rec.vias++;
  let found = null;
  for (const c of compList) {
    for (const p of c.pads) {
      if (p.w > 0 && p.h > 0 && Math.abs(x - p.x) <= p.w / 2 && Math.abs(y - p.y) <= p.h / 2) { found = { d: c.d, pad: p.n, net: p.net }; break; }
    }
    if (found) break;
  }
  if (found) {
    if (found.net === net) inPadSame++; else inPadDiff++;
    if (viaInPadSamples.length < 8) viaInPadSamples.push({ viaNet: net, x: round(x, 1), y: round(y, 1), pad: found.d + '.' + found.pad, padNet: found.net });
  }
}

let perNetMax = { net: '', count: 0 };
const netRows = [];
for (const net in netAgg) {
  const r = netAgg[net];
  if (r.vias > perNetMax.count) perNetMax = { net: net, count: r.vias };
  netRows.push({ net: net, segs: r.segs, lenMm: round(r.lenMil * MIL2MM, 1), vias: r.vias });
}
netRows.sort(function (a, b) { return b.lenMm - a.lenMm; });

let edgeMin = null, edgeSample = null;
if (board) {
  for (const s of segs) {
    const half = (s.w || 0) / 2;
    const pts = [[s.x1, s.y1], [s.x2, s.y2]];
    for (const pt of pts) {
      const d = Math.min(pt[0] - board.x0, board.x1 - pt[0], pt[1] - board.y0, board.y1 - pt[1]) - half;
      if (edgeMin === null || d < edgeMin) { edgeMin = d; edgeSample = { kind: 'track', net: s.net, x: round(pt[0], 1), y: round(pt[1], 1) }; }
    }
  }
  for (const v of vias) {
    const x = Number(v.x), y = Number(v.y), dia = Number(v.diameter) || 0;
    if (!isFinite(x) || !isFinite(y)) continue;
    const d = Math.min(x - board.x0, board.x1 - x, y - board.y0, board.y1 - y) - dia / 2;
    if (edgeMin === null || d < edgeMin) { edgeMin = d; edgeSample = { kind: 'via', net: String(v.net || ''), x: round(x, 1), y: round(y, 1) }; }
  }
}

let overlapCount = 0;
const overlapSamples = [];
for (let i = 0; i < compList.length; i++) for (let j = i + 1; j < compList.length; j++) {
  const a = compList[i], b = compList[j];
  if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) {
    overlapCount++;
    if (overlapSamples.length < 12) overlapSamples.push(a.d + '~' + b.d);
  }
}
const mechArgs = args.mechanical && typeof args.mechanical === 'object' ? args.mechanical : null;
const allowOver = mechArgs && Array.isArray(mechArgs.allowOverhang) ? mechArgs.allowOverhang.map(String) : [];
const outOfBoardSamples = [];
if (board) {
  for (const c of compList) {
    if (allowOver.indexOf(c.d) >= 0) continue;
    if (c.x0 < board.x0 - 1 || c.y0 < board.y0 - 1 || c.x1 > board.x1 + 1 || c.y1 > board.y1 + 1) outOfBoardSamples.push(c.d);
  }
}

// ---- 整件（含本体/丝印）bbox、位号 bbox 检查（0.6.0）----
const EPS_MIL = 0.5;
const boxOf = function (c) { return c.full ? c.full : [c.x0, c.y0, c.x1, c.y1]; };
const ovl = function (a, b, eps) {
  const e = eps === undefined ? EPS_MIL : eps;
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return (w > e && h > e) ? [w, h] : null;
};
let bodyOverlapCount = 0;
const bodyOverlapSamples = [];
for (let i = 0; i < compList.length; i++) for (let j = i + 1; j < compList.length; j++) {
  const a = compList[i], b = compList[j];
  const o = ovl(boxOf(a), boxOf(b), EPS_MIL);
  if (o) {
    bodyOverlapCount++;
    if (bodyOverlapSamples.length < 12) bodyOverlapSamples.push(a.d + '~' + b.d + '(' + round(o[0], 1) + 'x' + round(o[1], 1) + ')');
  }
}
const bodyOutOfBoardSamples = [];
if (board) {
  for (const c of compList) {
    if (allowOver.indexOf(c.d) >= 0) continue;
    const b = boxOf(c);
    if (b[0] < board.x0 - 1 || b[1] < board.y0 - 1 || b[2] > board.x1 + 1 || b[3] > board.y1 + 1) bodyOutOfBoardSamples.push(c.d);
  }
}
let silkPadCount = 0;
const silkPadSamples = [];
for (const c of compList) {
  const cb = boxOf(c);
  for (const o of compList) {
    if (o === c) continue;
    for (const p of o.pads) {
      if (!p.box) continue;
      if (ovl(cb, p.box, EPS_MIL)) {
        silkPadCount++;
        if (silkPadSamples.length < 12) silkPadSamples.push(c.d + '>' + o.d + '.' + p.n);
      }
    }
  }
}
let labelPadCount = 0, labelPadOwn = 0, labelPadOther = 0, labelBodyCount = 0, labelOutCount = 0, labelLabelCount = 0, labelKeepoutCount = 0;
const labelPadSamples = [], labelBodySamples = [], labelOutSamples = [], labelLabelSamples = [], labelKeepoutSamples = [];
for (const l of labelList) {
  const lb = l.bb;
  const tag = l.d + (l.v && l.v !== l.d ? '(' + l.v + ')' : '');
  for (const c of compList) {
    for (const p of c.pads) {
      if (!p.box) continue;
      const hit = ovl(lb, p.box, EPS_MIL);
      if (hit) {
        labelPadCount++;
        if (c.d === l.d) labelPadOwn++; else labelPadOther++;
        if (labelPadSamples.length < 16) labelPadSamples.push(tag + '>' + c.d + '.' + p.n + '(' + round(hit[0], 1) + 'x' + round(hit[1], 1) + ')' + (c.d === l.d ? '' : '[other]'));
      }
    }
  }
  for (const c of compList) {
    if (c.d === l.d) continue;
    const hit = ovl(lb, boxOf(c), EPS_MIL);
    if (hit) {
      labelBodyCount++;
      if (labelBodySamples.length < 16) labelBodySamples.push(tag + '~' + c.d + '(' + round(hit[0], 1) + 'x' + round(hit[1], 1) + ')');
    }
  }
  if (board && (lb[0] < board.x0 - 1 || lb[1] < board.y0 - 1 || lb[2] > board.x1 + 1 || lb[3] > board.y1 + 1)) {
    labelOutCount++;
    if (labelOutSamples.length < 12) labelOutSamples.push(tag);
  }
}
for (let i = 0; i < labelList.length; i++) for (let j = i + 1; j < labelList.length; j++) {
  if (ovl(labelList[i].bb, labelList[j].bb, EPS_MIL)) {
    labelLabelCount++;
    if (labelLabelSamples.length < 12) labelLabelSamples.push(labelList[i].d + '~' + labelList[j].d);
  }
}
if (mechArgs) {
  const kboxes = (Array.isArray(mechArgs.keepouts) ? mechArgs.keepouts : []).filter(function (k) { return k && isFinite(k.x1) && isFinite(k.x2) && isFinite(k.y1) && isFinite(k.y2); });
  for (const l of labelList) {
    for (const k of kboxes) {
      const r = [Math.min(k.x1, k.x2), Math.min(k.y1, k.y2), Math.max(k.x1, k.x2), Math.max(k.y1, k.y2)];
      if (ovl(l.bb, r, EPS_MIL)) {
        labelKeepoutCount++;
        if (labelKeepoutSamples.length < 12) labelKeepoutSamples.push(l.d + '@' + String(k.name || 'keepout'));
      }
    }
  }
}

out.pours = { total: null, top: null, bottom: null, gndTop: null, gndBottom: null };
try {
  const all = await eda.pcb_PrimitivePour.getAll();
  out.pours.total = all ? all.length : 0;
  const getL = async function (net, layer) { try { const r = await eda.pcb_PrimitivePour.getAll(net, layer); return r ? r.length : 0; } catch (e) { return null; } };
  out.pours.top = await getL(undefined, 1);
  out.pours.bottom = await getL(undefined, 2);
  out.pours.gndTop = await getL('GND', 1);
  out.pours.gndBottom = await getL('GND', 2);
} catch (e) { out.pours.error = msg(e); }

if (mechArgs) {
  const boxes = Array.isArray(mechArgs.keepouts) ? mechArgs.keepouts : [];
  const inRect = function (x, y, r) { return x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2; };
  const segHits = function (s, r) {
    const sx0 = Math.min(s.x1, s.x2), sx1 = Math.max(s.x1, s.x2), sy0 = Math.min(s.y1, s.y2), sy1 = Math.max(s.y1, s.y2);
    if (sx1 < r.x1 || sx0 > r.x2 || sy1 < r.y1 || sy0 > r.y2) return false;
    if (inRect(s.x1, s.y1, r) || inRect(s.x2, s.y2, r)) return true;
    const orient = function (ax, ay, bx, by, cx, cy) { return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); };
    const xseg = function (ax, ay, bx, by, cx, cy, dx, dy) {
      const o1 = orient(ax, ay, bx, by, cx, cy), o2 = orient(ax, ay, bx, by, dx, dy);
      const o3 = orient(cx, cy, dx, dy, ax, ay), o4 = orient(cx, cy, dx, dy, bx, by);
      return (o1 * o2 < 0) && (o3 * o4 < 0);
    };
    const E = [[r.x1, r.y1, r.x2, r.y1], [r.x2, r.y1, r.x2, r.y2], [r.x2, r.y2, r.x1, r.y2], [r.x1, r.y2, r.x1, r.y1]];
    for (const e of E) if (xseg(s.x1, s.y1, s.x2, s.y2, e[0], e[1], e[2], e[3])) return true;
    return false;
  };
  const mout = { keepouts: [], requiredOutside: [] };
  for (const k of boxes) {
    if (!k || !isFinite(k.x1) || !isFinite(k.x2) || !isFinite(k.y1) || !isFinite(k.y2)) continue;
    const r = { x1: Math.min(k.x1, k.x2), y1: Math.min(k.y1, k.y2), x2: Math.max(k.x1, k.x2), y2: Math.max(k.y1, k.y2) };
    const forbid = Array.isArray(k.forbid) ? k.forbid : ['tracks', 'vias', 'components'];
    const rec = { name: String(k.name || 'keepout'), tracks: null, vias: null, components: null, trackSamples: [], viaSamples: [], compSamples: [] };
    if (forbid.indexOf('tracks') >= 0) {
      let n = 0;
      for (const s of segs) { if (segHits(s, r)) { n++; if (rec.trackSamples.length < 5) rec.trackSamples.push(s.net + '@' + round(s.x1, 0) + ',' + round(s.y1, 0)); } }
      rec.tracks = n;
    }
    if (forbid.indexOf('vias') >= 0) {
      let n = 0;
      for (const v of vias) { const x = Number(v.x), y = Number(v.y); if (inRect(x, y, r)) { n++; if (rec.viaSamples.length < 5) rec.viaSamples.push(String(v.net || '') + '@' + round(x, 0) + ',' + round(y, 0)); } }
      rec.vias = n;
    }
    if (forbid.indexOf('components') >= 0) {
      const kExcept = Array.isArray(k.except) ? k.except.map(String) : [];
      let n = 0;
      for (const c of compList) {
        if (kExcept.indexOf(c.d) >= 0) continue;
        const cb = boxOf(c);
        if (cb[0] <= r.x2 && cb[2] >= r.x1 && cb[1] <= r.y2 && cb[3] >= r.y1) { n++; if (rec.compSamples.length < 8) rec.compSamples.push(c.d); }
      }
      rec.components = n;
    }
    mout.keepouts.push(rec);
  }
  const outside = Array.isArray(mechArgs.requiredOutside) ? mechArgs.requiredOutside : [];
  for (const req of outside) {
    if (!req) continue;
    const ds = Array.isArray(req.designators) ? req.designators : [];
    const res = [];
    for (const d of ds) {
      const c = compList.filter(function (x) { return x.d === d; })[0];
      if (!c) { res.push({ d: d, missing: true }); continue; }
      const cb = boxOf(c);
      const inside = [];
      for (const k of boxes) {
        if (!k) continue;
        const rr = { x1: Math.min(k.x1, k.x2), y1: Math.min(k.y1, k.y2), x2: Math.max(k.x1, k.x2), y2: Math.max(k.y1, k.y2) };
        if (cb[0] <= rr.x2 && cb[2] >= rr.x1 && cb[1] <= rr.y2 && cb[3] >= rr.y1) inside.push(String(k.name || 'keepout'));
      }
      const edgeDist = board ? Math.min(c.x - board.x0, board.x1 - c.x, c.y - board.y0, board.y1 - c.y) : null;
      const bodyEdgeDist = board ? Math.min(cb[0] - board.x0, board.x1 - cb[2], cb[1] - board.y0, board.y1 - cb[3]) : null;
      res.push({ d: d, x: round(c.x, 0), y: round(c.y, 0), inside: inside, edgeDistMil: round(edgeDist, 0), bodyEdgeDistMil: round(bodyEdgeDist, 0), body: [round(cb[0], 1), round(cb[1], 1), round(cb[2], 1), round(cb[3], 1)] });
      // expected（可选的期望坐标，0.6.0）：mechanical.json 里声明 expected:[{d,x,y,tol}] 时，实际中心偏离超过 tol 判失败
      if (Array.isArray(mechArgs.expected)) {
        const ex = mechArgs.expected.filter(function (e) { return e && String(e.d) === d; })[0];
        if (ex && isFinite(ex.x) && isFinite(ex.y)) {
          const tol = isFinite(ex.tol) ? ex.tol : 20;
          const dx = c.x - ex.x, dy = c.y - ex.y;
          if (Math.abs(dx) > tol || Math.abs(dy) > tol) {
            res[res.length - 1].expectedMismatch = { wantX: ex.x, wantY: ex.y, actualX: round(c.x, 1), actualY: round(c.y, 1), tol: tol };
          }
        }
      }
    }
    mout.requiredOutside.push({ designators: ds, edgeMarginMil: isFinite(req.edgeMarginMil) ? req.edgeMarginMil : null, results: res });
  }
  mout.allowOverhang = allowOver;
  out.mechanical = mout;
}

out.counts = { components: compList.length, lines: segs.length, vias: vias.length, nets: Object.keys(netAgg).length };
out.segments = { total: segs.length, totalLenMm: round(totalLenMil * MIL2MM, 0), medianLenMm: round(medianLen * MIL2MM, 3), minLenMm: round(minLen * MIL2MM, 3), shortCount: shortCount, shortThresholdMm: 0.5 };
out.angles = { corners45: c45, corners90: c90, cornersOther: cOther, cornersCollinear: cCollinear, junctions: junctions };
out.diagonals = { total: diagTotal, arbitrary: diagBad };
out.widthsMil = { min: Object.keys(widths).length ? Math.min.apply(null, Object.keys(widths).map(Number)) : null, distinct: Object.keys(widths).map(Number).sort(function (a, b) { return a - b; }) };
out.layersUsed = Object.keys(layerUse).map(Number).sort(function (a, b) { return a - b; });
out.vias = { total: vias.length, gnd: gndVias, minHoleMil: round(minHole, 1), minDiaMil: round(minDia, 1), minAnnularMil: round(minAnn, 1), perNetMax: perNetMax, inPadSame: inPadSame, inPadDiff: inPadDiff, inPadSamples: viaInPadSamples };
out.edge = { copperToEdgeMinMil: round(edgeMin, 1), sample: edgeSample };
out.layout = { overlapCount: overlapCount, overlapSamples: overlapSamples, outOfBoardCount: outOfBoardSamples.length, outOfBoardSamples: outOfBoardSamples.slice(0, 20) };
out.body = {
  overlapCount: bodyOverlapCount, overlapSamples: bodyOverlapSamples,
  outOfBoardCount: bodyOutOfBoardSamples.length, outOfBoardSamples: bodyOutOfBoardSamples.slice(0, 20),
  fullBBoxSupported: compList.some(function (c) { return !!c.full; }),
};
out.silk = { silkToPadCount: silkPadCount, silkToPadSamples: silkPadSamples };
out.labels = {
  count: labelList.length, attrError: attrError || undefined,
  labelToPadCount: labelPadCount, labelToPadOwnCount: labelPadOwn, labelToPadOtherCount: labelPadOther, labelToPadSamples: labelPadSamples,
  labelToBodyCount: labelBodyCount, labelToBodySamples: labelBodySamples,
  labelOutOfBoardCount: labelOutCount, labelOutOfBoardSamples: labelOutSamples,
  labelToLabelCount: labelLabelCount, labelToLabelSamples: labelLabelSamples,
  labelInKeepoutCount: labelKeepoutCount, labelInKeepoutSamples: labelKeepoutSamples,
};
out.geomHash = computeGeomHash(comps, lines, vias, attrsAll, out.pours && out.pours.total !== undefined ? out.pours.total : null);
out.perNet = netRows.slice(0, 15);
out.perNetTotal = netRows.length;
return out;
`

function parseJsonFileSafe(file, label) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch (e) {
    throw new UserError((label || 'JSON') + ' 读取/解析失败：' + file + '（' + errMsg(e) + '）', '确认文件存在且是合法 JSON（UTF-8）。')
  }
}

// ---------------------------------------------------------------------------
// 阶段状态 + 门禁检查点（0.6.0）
// 状态按工程（session.path）存：优先工程目录的 .easyeda-gate.json，不可写则退到 ~/.easyeda-gate/<sha1>.json。
// 进程内再缓存一份（同一工程多个会话共享），重启 MCP 后可从磁盘恢复。
// ---------------------------------------------------------------------------
const STAGE_NAMES = ['PLAN', 'SCHEMATIC', 'LAYOUT', 'ROUTE', 'POUR', 'REVIEW', 'EXPORT', 'ORDER']
// 只读意图（不改变几何的 invoke）：跳过写前校验
const READONLY_INTENT_RE = /\b(getAll|getAllPins|getAllPads|getCurrentPcbInfo|getAllPcbsInfo|getState_|getPrimitivesBBox|get_|read|query|list|measure|check)\s*\(/i
// 明确写意图：写入/修改/删除/铺铜重建/保存
const WRITE_INTENT_RE = /\b(create|modify|delete|remove|add|move|update|save|rebuild|fill|apply|clear|reset|insert|paste|set\w*)\s*\(/i

const PROJECT_STATE = new Map()

function sha1Hex(s) {
  return createHash('sha1').update(String(s)).digest('hex')
}

function stateFilePath(session) {
  const key = normalizeProjectPath(session && session.path) || ('session:' + (session && session.sessionId) || '')
  // 只写用户目录，不往工程目录丢文件（.eprj3 工程目录会被编辑器扫描）
  const home = join(homedir(), '.easyeda-gate')
  const tmp = join(tmpdir(), 'easyeda-gate')
  const name = sha1Hex(key).slice(0, 16) + '.json'
  const cands = [join(home, name), join(tmp, name)]
  return { key, cands, primary: cands[0], fallbackDir: home }
}

function readStateFile(session) {
  const { key, cands } = stateFilePath(session)
  for (const f of cands) {
    try {
      if (!existsSync(f)) continue
      const o = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
      if (o && typeof o === 'object') return { key, state: o, file: f }
    } catch (e) {}
  }
  return { key, state: null, file: null }
}

async function writeStateFile(session, state) {
  const { key, cands } = stateFilePath(session)
  const text = JSON.stringify(state, null, 2)
  let lastErr = null
  for (const f of cands) {
    try {
      await mkdir(dirname(f), { recursive: true })
      await writeFile(f, text, 'utf8')
      return { key, file: f }
    } catch (e) { lastErr = e }
  }
  throw new Error('阶段状态写入失败：' + errMsg(lastErr))
}

async function getProjectState(session) {
  const key = normalizeProjectPath(session && session.path) || ('session:' + (session && session.sessionId) || '')
  const mem = PROJECT_STATE.get(key)
  const fromDisk = readStateFile(session)
  if (fromDisk.state) {
    // 磁盘为准（可能有上一进程/另一会话更新），补回进程缓存
    PROJECT_STATE.set(key, { ...fromDisk.state, _file: fromDisk.file })
    return { key, state: { ...fromDisk.state, _file: fromDisk.file } }
  }
  if (mem) return { key, state: mem }
  return { key, state: { key, project: (session && session.path) || '', stage: null, stageAt: null, metricsCheckpoint: null, history: [] } }
}

async function saveProjectState(session, state) {
  const key = normalizeProjectPath(session && session.path) || ('session:' + (session && session.sessionId) || '')
  const clean = { ...state }
  delete clean._file
  clean.key = key
  clean.project = (session && session.path) || clean.project || ''
  clean.updatedAt = new Date().toISOString()
  const w = await writeStateFile(session, clean)
  clean._file = w.file
  PROJECT_STATE.set(key, clean)
  return clean
}

function metricsCheckpointFrom(r) {
  return {
    passed: Boolean(r.passed),
    failed: Array.isArray(r.failed) ? r.failed.slice() : [],
    geomHash: r.geomHash || null,
    profile: r.profileId || null,
    pcb: r.pcb || null,
    at: new Date().toISOString(),
    sessionId: r.sessionId || null,
  }
}

/** easyeda_pcb_metrics 每次实跑后记录检查点（供写前校验 / easyeda_pcb_stage 对照）。 */
async function recordMetricsCheckpoint(r) {
  if (!r || !r.sessionId || !r.__session) return
  const entry = metricsCheckpointFrom(r)
  try {
    const { state: cur } = await getProjectState(r.__session)
    const next = { ...cur, metricsCheckpoint: entry }
    next.history = Array.isArray(cur.history) ? cur.history.slice(-39) : []
    next.history.push({ type: 'metrics', at: entry.at, passed: entry.passed, failed: entry.failed, geomHash: entry.geomHash })
    await saveProjectState(r.__session, next)
  } catch (e) { /* 状态写失败不推翻 metrics 结果 */ }
}

// 阶段 -> 必须通过的 gate 组。layout 组在布线前必须过；route 组在铺铜前；final 组在验收/导出前。
const GATE_GROUPS = {
  layout: ['componentOverlap', 'componentOutOfBoard', 'bodyOverlap', 'bodyOutOfBoard', 'silkOverlapPad', 'labelOverlapPad', 'labelOverlapBody', 'labelOutOfBoard', 'mechanicalConflicts'],
  route: ['rightAngles90', 'otherAngles', 'arbitraryDiagonals', 'shortSegments', 'totalSegments', 'totalVias', 'viasPerNetMax', 'viaInPadDiffNet', 'dfmLayers', 'dfmTrackWidthMinMil', 'dfmViaDrillMinMil', 'dfmViaPadMinMil', 'dfmAnnularRingMinMil', 'dfmCopperToEdgeMinMil'],
  final: ['gndPourTopBottom', 'stitchingVias'],
}
const STAGE_REQUIRED_GROUPS = {
  PLAN: [], SCHEMATIC: [], LAYOUT: [],
  ROUTE: ['layout'],
  POUR: ['layout', 'route'],
  REVIEW: ['layout', 'route', 'final'],
  EXPORT: ['layout', 'route', 'final'],
  ORDER: ['layout', 'route', 'final'],
}
const STAGE_ORDER = ['PLAN', 'SCHEMATIC', 'LAYOUT', 'ROUTE', 'POUR', 'REVIEW', 'EXPORT', 'ORDER']

function gateGroupsOf(gates) {
  const byId = new Map((gates || []).map((g) => [g.id, g]))
  const res = {}
  for (const gname of Object.keys(GATE_GROUPS)) {
    const ids = GATE_GROUPS[gname]
    const failed = ids.filter((id) => byId.has(id) && !byId.get(id).pass)
    res[gname] = failed.length === 0
    if (!res[gname]) res[gname + 'Failed'] = failed
  }
  return res
}

function metricsCheckpointFrom2(r) {
  const c = metricsCheckpointFrom(r)
  c.groups = gateGroupsOf(r.gates)
  return c
}

function missingGroupsFor(stageName, checkpoint) {
  const need = STAGE_REQUIRED_GROUPS[stageName] || []
  const g = (checkpoint && checkpoint.groups) || {}
  return need.filter((x) => !g[x])
}

function failedGatesFor(r, groupNames) {
  const ids = new Set()
  for (const gn of groupNames) for (const id of (GATE_GROUPS[gn] || [])) ids.add(id)
  return (r.gates || []).filter((g) => ids.has(g.id) && !g.pass)
}

// 跑完 metrics 并把检查点写进工程状态（带 groups）。给 stage / 写前校验 / 导出共用。
async function evaluateMetrics(input, persist = true) {
  const r = await runPcbMetricsCore(input)
  if (r.errorPayload) return { r, cp: null }
  const cp = metricsCheckpointFrom2(r)
  if (persist && r.__session) {
    try {
      const { state: cur } = await getProjectState(r.__session)
      const next = { ...cur, metricsCheckpoint: cp }
      next.history = Array.isArray(cur.history) ? cur.history.slice(-39) : []
      next.history.push({ type: 'metrics', at: cp.at, passed: cp.passed, failed: cp.failed, geomHash: cp.geomHash })
      await saveProjectState(r.__session, next)
    } catch (e) {}
  }
  return { r, cp }
}

// 写前校验（0.6.0）：stage >= ROUTE 时，写 invoke 之前必须有一份“几何未变”的检查点。
// 若现场 hash 与检查点不一致 → 自动重跑 metrics；不满足当前阶段要求就拒绝写入。
async function preWriteGate(sessionId, session, codeText) {
  const isReadOnly = !WRITE_INTENT_RE.test(codeText) && READONLY_INTENT_RE.test(codeText)
  if (isReadOnly) return { allow: true, skipped: 'read-only' }
  const { state } = await getProjectState(session)
  const stage = state.stage || null
  if (!stage || stage === 'PLAN' || stage === 'SCHEMATIC' || stage === 'LAYOUT') {
    return { allow: true, stage: stage || 'unset' }
  }
  const need = STAGE_REQUIRED_GROUPS[stage] || []
  let cp = state.metricsCheckpoint
  // 先算现场 hash，比对检查点是否新鲜
  let curHash = null
  try {
    const h = await invokeEditor(sessionId, PCB_HASH_JS, undefined, { timeoutMs: 60000 })
    if (h && !h.noPcb) curHash = h.hash || null
  } catch (e) {}
  if (!cp || (curHash && cp.geomHash !== curHash)) {
    const ev = await evaluateMetrics({ sessionId }, true)
    if (ev.r.errorPayload) {
      return { allow: false, stage, reason: ev.r.errorPayload.error || 'metrics 无法运行', code: 'GATE_METRICS_ERROR' }
    }
    cp = ev.cp
    cp._gates = ev.r.gates
  }
  const missing = missingGroupsFor(stage, cp)
  if (missing.length) {
    const fg = failedGatesFor({ gates: cp._gates || (cp.failed || []).map((id) => ({ id, pass: false })) }, missing)
    return {
      allow: false, stage, code: 'GATE_BLOCKED',
      groups: cp.groups, missingGroups: missing,
      failedGates: fg.map((g) => ({ id: g.id, actual: g.actual, required: g.required })),
      hint: '写操作被拦：当前阶段 ' + stage + ' 要求 ' + missing.join('+') + ' 组门禁通过。修完 easyeda_pcb_metrics 的 failed 项再写，或把 stage 回退到 LAYOUT 重排。',
    }
  }
  return { allow: true, stage, checkpoint: cp }
}

async function runPcbMetricsCore(input) {
  const { sessionId, session } = await resolveSession(input.sessionId)
  const args = {}
  if (typeof input.pcbUuid === 'string' && input.pcbUuid.trim()) args.pcbUuid = input.pcbUuid.trim()

  const profilesPack = loadProcessProfiles()
  const profiles = profilesPack.profiles || {}
  const profileId = typeof input.process === 'string' && input.process.trim() ? input.process.trim() : 'jlc-2layer'
  const profile = profiles[profileId]
  if (!profile) {
    throw new UserError('未知工艺档位 process=' + profileId, '可选：' + (Object.keys(profiles).join(' / ') || '(process-profiles.json 加载失败：' + (profilesPack.loadError || '空') + ')'))
  }

  let mechanical = null
  let mechSource = ''
  if (input.mechanical && typeof input.mechanical === 'object' && !Array.isArray(input.mechanical)) {
    mechanical = input.mechanical; mechSource = 'inline'
  } else {
    let mf = typeof input.mechanicalFile === 'string' && input.mechanicalFile.trim() ? input.mechanicalFile.trim() : (process.env.EASYEDA_MECHANICAL_FILE || '').trim()
    if (!mf && session && session.path) {
      const projPath = String(session.path)
      for (const cand of [join(projPath, 'mechanical.json'), join(dirname(projPath), 'mechanical.json')]) {
        if (existsSync(cand)) { mf = cand; break }
      }
    }
    if (mf) {
      if (!existsSync(mf)) throw new UserError('mechanicalFile 不存在：' + mf, '传 mechanical.json 的绝对路径，或省略让工具自动在工程目录/工程上级目录查找。')
      mechanical = parseJsonFileSafe(mf, 'mechanical.json'); mechSource = mf
    }
  }
  if (mechanical) args.mechanical = mechanical

  const raw = await invokeEditor(sessionId, PCB_METRICS_JS, args, { timeoutMs: 120000 })
  if (!raw || raw.noPcb) {
    return { errorPayload: {
      ok: false, sessionId,
      error: raw && raw.wanted ? ('找不到指定的 PCB：' + raw.wanted) : '当前工程没有 PCB',
      hint: '确认会话中有已保存的 PCB 文档；可用 easyeda_invoke 查 dmt_Pcb.getAllPcbsInfo()。',
      ...(raw && raw.listError ? { listError: raw.listError } : {}),
    } }
  }

  const limIn = input.limits && typeof input.limits === 'object' && !Array.isArray(input.limits) ? input.limits : {}
  const limNum = (v, fb) => (Number.isFinite(v) ? v : fb)
  const limits = {
    maxSegments: limNum(limIn.maxSegments, 800),
    maxVias: limNum(limIn.maxVias, 40),
    maxViasPerNet: limNum(limIn.maxViasPerNet, 2),
    minStitchingVias: limNum(limIn.minStitchingVias, 15),
    requirePour: limIn.requirePour !== false,
  }

  const seg = raw.segments || {}, ang = raw.angles || {}, vias = raw.vias || {}, pours = raw.pours || {}, layout = raw.layout || {}, edge = raw.edge || {}, widths = raw.widthsMil || {}
  const body = raw.body || {}, silk = raw.silk || {}, labels = raw.labels || {}
  const gates = []
  const gate = (id, pass, actual, required, note) => {
    const g = { id, pass: Boolean(pass), actual: actual === undefined ? null : actual, required }
    if (note) g.note = note
    gates.push(g)
  }

  // --- 几何质量门（与 pcb-layout / REDO 门槛一致，阈值可用 limits 覆盖） ---
  gate('rightAngles90', ang.corners90 === 0, ang.corners90, 0, '90° 拐角')
  gate('otherAngles', ang.cornersOther === 0, ang.cornersOther, 0, '非 45°/90° 的拐角')
  gate('arbitraryDiagonals', raw.diagonals ? raw.diagonals.arbitrary === 0 : true, raw.diagonals ? raw.diagonals.arbitrary : 0, 0, '非 45° 倍数的斜线段')
  gate('shortSegments', seg.shortCount === 0, seg.shortCount, 0, '<0.5mm 碎线段')
  gate('totalSegments', seg.total <= limits.maxSegments, seg.total, '<= ' + limits.maxSegments)
  gate('totalVias', vias.total <= limits.maxVias, vias.total, '<= ' + limits.maxVias)
  const maxPerNet = vias.perNetMax ? vias.perNetMax.count : 0
  gate('viasPerNetMax', maxPerNet <= limits.maxViasPerNet, maxPerNet, '<= ' + limits.maxViasPerNet, vias.perNetMax && vias.perNetMax.net ? ('最高：' + vias.perNetMax.net) : undefined)
  gate('viaInPadDiffNet', vias.inPadDiff === 0, vias.inPadDiff, 0, '异网 via-in-pad')
  if (limits.requirePour) {
    gate('gndPourTopBottom', pours.top > 0 && pours.bottom > 0, { top: pours.top, bottom: pours.bottom }, '顶/底两层都有覆铜')
    gate('stitchingVias', vias.gnd >= limits.minStitchingVias, vias.gnd, '>= ' + limits.minStitchingVias, 'GND 过孔（缝合孔）')
  }
  gate('componentOverlap', layout.overlapCount === 0, layout.overlapCount, 0, Array.isArray(layout.overlapSamples) && layout.overlapSamples.length ? layout.overlapSamples.slice(0, 6).join('；') : undefined)
  gate('componentOutOfBoard', layout.outOfBoardCount === 0, layout.outOfBoardCount, 0, Array.isArray(layout.outOfBoardSamples) && layout.outOfBoardSamples.length ? layout.outOfBoardSamples.slice(0, 8).join(',') + '（确为有意外伸的连接器请在 mechanical.json 的 allowOverhang 里列出）' : undefined)

  // --- 整件 bbox / 丝印 / 位号（0.6.0） ---
  gate('bodyOverlap', (body.overlapCount || 0) === 0, body.overlapCount || 0, 0, Array.isArray(body.overlapSamples) && body.overlapSamples.length ? body.overlapSamples.slice(0, 8).join('；') : undefined)
  gate('bodyOutOfBoard', (body.outOfBoardCount || 0) === 0, body.outOfBoardCount || 0, 0, Array.isArray(body.outOfBoardSamples) && body.outOfBoardSamples.length ? body.outOfBoardSamples.slice(0, 8).join(',') + '（allowOverhang 可豁免）' : undefined)
  gate('silkOverlapPad', (silk.silkToPadCount || 0) === 0, silk.silkToPadCount || 0, 0, Array.isArray(silk.silkToPadSamples) && silk.silkToPadSamples.length ? silk.silkToPadSamples.slice(0, 8).join('；') : undefined)
  // labelOverlapPad：位号压到“别的器件”的焊盘是硬门（用户：焊盘边界的丝印要注意）；位号压自己焊盘只作 advisory（位号在封装内部常见）
  gate('labelOverlapPad', (labels.labelToPadOtherCount || 0) === 0, labels.labelToPadOtherCount || 0, 0, Array.isArray(labels.labelToPadSamples) && labels.labelToPadSamples.length ? labels.labelToPadSamples.filter((s) => s.indexOf('[other]') >= 0).slice(0, 10).join('；') : undefined)
  gate('labelOverlapBody', (labels.labelToBodyCount || 0) === 0, labels.labelToBodyCount || 0, 0, Array.isArray(labels.labelToBodySamples) && labels.labelToBodySamples.length ? labels.labelToBodySamples.slice(0, 10).join('；') : undefined)
  gate('labelOutOfBoard', (labels.labelOutOfBoardCount || 0) === 0, labels.labelOutOfBoardCount || 0, 0, Array.isArray(labels.labelOutOfBoardSamples) && labels.labelOutOfBoardSamples.length ? labels.labelOutOfBoardSamples.slice(0, 10).join('；') : undefined)

  // --- DFM（工艺档位） ---
  const layersUsed = Array.isArray(raw.layersUsed) ? raw.layersUsed : []
  gate('dfmLayers', layersUsed.length <= profile.layers, layersUsed.length, '<= ' + profile.layers, '布线用到的铜层数：' + layersUsed.join('/'))
  const widthMin = widths.min
  gate('dfmTrackWidthMinMil', widthMin === null || widthMin === undefined ? true : widthMin >= profile.minTrackWidthMil, widthMin, '>= ' + profile.minTrackWidthMil)
  gate('dfmViaDrillMinMil', vias.minHoleMil === null || vias.minHoleMil === undefined ? true : vias.minHoleMil >= profile.viaDrillMinMil, vias.minHoleMil, '>= ' + profile.viaDrillMinMil)
  gate('dfmViaPadMinMil', vias.minDiaMil === null || vias.minDiaMil === undefined ? true : vias.minDiaMil >= profile.viaPadMinMil, vias.minDiaMil, '>= ' + profile.viaPadMinMil)
  gate('dfmAnnularRingMinMil', vias.minAnnularMil === null || vias.minAnnularMil === undefined ? true : vias.minAnnularMil >= profile.annularRingMinMil, vias.minAnnularMil, '>= ' + profile.annularRingMinMil)
  gate('dfmCopperToEdgeMinMil', edge.copperToEdgeMinMil === null || edge.copperToEdgeMinMil === undefined ? true : edge.copperToEdgeMinMil >= profile.copperToEdgeMil, edge.copperToEdgeMinMil, '>= ' + profile.copperToEdgeMil)

  // --- 机械约束 ---
  const mechOut = raw.mechanical || null
  if (mechanical && mechOut) {
    const conflicts = []
    for (const k of (mechOut.keepouts || [])) {
      for (const f of ['tracks', 'vias', 'components']) {
        if (typeof k[f] === 'number' && k[f] > 0) conflicts.push(k.name + ':' + f + '=' + k[f])
      }
    }
    for (const req of (mechOut.requiredOutside || [])) {
      for (const r of (req.results || [])) {
        if (r.missing) { conflicts.push('missing:' + r.d); continue }
        if (Array.isArray(r.inside) && r.inside.length) conflicts.push(r.d + ' 落在禁布区 ' + r.inside.join('/'))
        if (req.edgeMarginMil !== null && req.edgeMarginMil !== undefined && typeof r.edgeDistMil === 'number' && r.edgeDistMil < req.edgeMarginMil) conflicts.push(r.d + ' 中心距板边 ' + r.edgeDistMil + ' < ' + req.edgeMarginMil)
        if (r.expectedMismatch) conflicts.push(r.d + ' 实际(' + r.expectedMismatch.actualX + ',' + r.expectedMismatch.actualY + ') ≠ 期望(' + r.expectedMismatch.wantX + ',' + r.expectedMismatch.wantY + ')')
      }
    }
    gate('mechanicalConflicts', conflicts.length === 0, conflicts.length, 0, conflicts.slice(0, 8).join('；'))
  }

  const passed = gates.every((g) => g.pass)
  const failed = gates.filter((g) => !g.pass).map((g) => g.id)
  const payload = {
    ok: true, sessionId, pcb: raw.pcb || null,
    passed, failed, gates,
    geomHash: raw.geomHash || null,
    metrics: {
      board: raw.board || null, boardMm: raw.boardMm || null,
      segments: seg, angles: ang, diagonals: raw.diagonals || null,
      widthsMil: widths, layersUsed,
      vias: { total: vias.total, gnd: vias.gnd, perNetMax: vias.perNetMax, minHoleMil: vias.minHoleMil, minDiaMil: vias.minDiaMil, minAnnularMil: vias.minAnnularMil, inPadSame: vias.inPadSame, inPadDiff: vias.inPadDiff, inPadSamples: vias.inPadSamples || [] },
      pours, edge,
      layout: { overlapCount: layout.overlapCount, overlapSamples: layout.overlapSamples || [], outOfBoardCount: layout.outOfBoardCount, outOfBoardSamples: layout.outOfBoardSamples || [] },
      body: { overlapCount: body.overlapCount || 0, overlapSamples: body.overlapSamples || [], outOfBoardCount: body.outOfBoardCount || 0, outOfBoardSamples: body.outOfBoardSamples || [], fullBBoxSupported: body.fullBBoxSupported !== false },
      silk: { silkToPadCount: silk.silkToPadCount || 0, silkToPadSamples: silk.silkToPadSamples || [] },
      labels: { count: labels.count || 0, labelToPadCount: labels.labelToPadCount || 0, labelToPadOwnCount: labels.labelToPadOwnCount || 0, labelToPadOtherCount: labels.labelToPadOtherCount || 0, labelToPadSamples: labels.labelToPadSamples || [], labelToBodyCount: labels.labelToBodyCount || 0, labelToBodySamples: labels.labelToBodySamples || [], labelToLabelCount: labels.labelToLabelCount || 0, labelToLabelSamples: labels.labelToLabelSamples || [], labelOutOfBoardCount: labels.labelOutOfBoardCount || 0, labelInKeepoutCount: labels.labelInKeepoutCount || 0, labelInKeepoutSamples: labels.labelInKeepoutSamples || [] },
      counts: raw.counts || null,
    },
    dfm: { profile: profileId, label: profile.label, recommended: profile.recommended || null },
    perNet: raw.perNet || [],
    totalNetsWithCopper: raw.perNetTotal,
  }
  if (mechOut) payload.mechanical = { source: mechSource || 'inline', ...mechOut }
  else if (mechanical) payload.mechanical = { source: mechSource || 'inline', note: 'mechanical 已传入但脚本未返回检查结果' }
  else payload.mechanical = { source: null, note: '未提供 mechanical.json（自动在工程目录/上级目录找，或用 mechanicalFile 传路径；没有它就查不了屏幕投影/按键可达/天线禁布区）' }
  // advisory（不阻断，0.6.0）：位号压自己焊盘（封装内常见）/ 位号互相压 / 位号落在禁布区（禁布区只管器件/走线，丝印在模组下面只是被挡住，不影响电气）
  const advisories = []
  if ((labels.labelToPadOwnCount || 0) > 0) advisories.push({ id: 'labelOnOwnPad', count: labels.labelToPadOwnCount, samples: (labels.labelToPadSamples || []).filter((s) => s.indexOf('[other]') < 0).slice(0, 8) })
  if ((labels.labelToLabelCount || 0) > 0) advisories.push({ id: 'labelOverlapLabel', count: labels.labelToLabelCount, samples: (labels.labelToLabelSamples || []).slice(0, 8) })
  if ((labels.labelInKeepoutCount || 0) > 0) advisories.push({ id: 'labelInKeepout', count: labels.labelInKeepoutCount, samples: (labels.labelInKeepoutSamples || []).slice(0, 8) })
  if (advisories.length) payload.advisories = advisories
  if (!passed) payload.hint = '未通过门禁：' + failed.join(', ') + '。按 gates 的 actual/required 修正后重跑；easyeda_drc 通过不能替代本几何门。'
  return { payload, sessionId, passed, failed, gates, geomHash: raw.geomHash || null, profileId, pcb: raw.pcb || null, __session: session }
}

async function runPcbMetrics(input) {
  const r = await runPcbMetricsCore(input)
  if (r.errorPayload) return compactResult(r.errorPayload, true)
  await recordMetricsCheckpoint(r)
  return compactResult(r.payload)
}

// ---------------------------------------------------------------------------
// easyeda_order_pack — 下单包：导出三件套 + BOM/坐标核对 + ORDER.md
// ---------------------------------------------------------------------------

function parsePickPlaceText(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '')
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0)
  if (!lines.length) return { headers: [], rows: [], delimiter: '\t', warnings: ['坐标文件为空'] }
  const delim = detectDelimiter(lines[0])
  const headers = splitDelimited(lines[0], delim)
  const norm = headers.map(normHeader)
  const find = (names) => norm.findIndex((h) => names.includes(h))
  const iDes = find(['designator', 'designators', 'reference', 'refdes', '位号', '器件位号', '元件位号'])
  const iFoot = find(['footprint', 'package', '封装'])
  const iLayer = find(['layer', '层', '面别'])
  const iRot = find(['rotation', 'rot', '旋转', '角度'])
  const iSmd = find(['smd'])
  if (iDes < 0) return { headers, rows: [], delimiter: delim, warnings: ['坐标文件表头无 Designator 列：' + headers.slice(0, 10).join(' | ')] }
  const rows = []
  for (let li = 1; li < lines.length; li++) {
    const cells = splitDelimited(lines[li], delim)
    if (!cells.some((c) => c !== '')) continue
    const get = (i) => (i >= 0 && i < cells.length ? cells[i] : '')
    const designator = get(iDes).trim()
    if (!designator) continue
    rows.push({ designator, footprint: get(iFoot), layer: get(iLayer), rotation: get(iRot), smd: get(iSmd) })
  }
  return { headers, rows, delimiter: delim, warnings: [] }
}

function isSmdYes(v) {
  return /^(y|yes|true|是|1)$/i.test(String(v || '').trim())
}

function crossCheckBomCpl(bomRows, cplRows) {
  const bomDes = new Map()
  for (const r of bomRows) for (const d of (r.designators || [])) if (d && !bomDes.has(d)) bomDes.set(d, r)
  const cplDes = new Map()
  for (const r of cplRows) if (r.designator && !cplDes.has(r.designator)) cplDes.set(r.designator, r)
  const inBomNotCpl = [...bomDes.keys()].filter((d) => !cplDes.has(d)).sort()
  const inCplNotBom = [...cplDes.keys()].filter((d) => !bomDes.has(d)).sort()
  const cplNotSmd = cplRows.filter((r) => r.smd && !isSmdYes(r.smd)).map((r) => r.designator)
  const bomNoLcsc = bomRows.filter((r) => !r.productCode).map((r) => ({ designators: r.designators || [], comment: r.comment || '', value: r.value || '' }))
  return {
    bomDesignators: bomDes.size,
    cplDesignators: cplDes.size,
    inBomNotCplCount: inBomNotCpl.length,
    inBomNotCpl: inBomNotCpl.slice(0, 30),
    inCplNotBomCount: inCplNotBom.length,
    inCplNotBom: inCplNotBom.slice(0, 30),
    cplNotSmdCount: cplNotSmd.length,
    cplNotSmd: cplNotSmd.slice(0, 30),
    bomNoLcscCount: bomNoLcsc.length,
    bomNoLcsc: bomNoLcsc.slice(0, 15),
  }
}

function buildOrderPackMarkdown(ctx) {
  const L = []
  const now = new Date()
  const fmt = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  const spec = ctx.spec || {}
  const cross = ctx.cross || {}
  const board = ctx.board || null
  L.push('# 下单包 — ' + ((ctx.project && (ctx.project.friendlyName || ctx.project.name)) || 'EasyEDA 工程'))
  L.push('')
  L.push('> 生成时间：' + fmt(now) + '　会话：`' + (ctx.sessionId || '') + '`　工程：`' + ((ctx.project && (ctx.project.friendlyName || ctx.project.name)) || '') + '`')
  L.push('> 自动生成到"三件套 + 下单参数"为止；**登录、上传、计价、支付无法自动化**（嘉立创未开放下单 API，立创官方 MCP 只提供 BOM 配单页与现货下单链接），需在嘉立创网页人工完成。')
  L.push('> 下单前必须已通过：`easyeda_pcb_metrics` passed、`easyeda_drc({target:"pcb"})` passed（0 违规）、原理图 DRC passed。')
  L.push('')
  L.push('## 1. 制造文件')
  L.push('')
  L.push('| 文件 | 路径 | 字节 |')
  L.push('| --- | --- | --- |')
  for (const f of (ctx.files || [])) {
    if (f.kind === 'gerber') continue
    L.push('| ' + f.kind + ' | `' + f.file + '` | ' + f.bytes + ' |')
  }
  const gdir = (ctx.files || []).find((f) => f.kind === 'gerber')
  if (gdir) {
    const n = (ctx.files || []).filter((f) => f.kind === 'gerber').length
    L.push('')
    L.push('- gerber 解包目录：`' + dirname(gdir.file) + '`（' + n + ' 个文件：Gerber_*.GTL/GBL/GTO/GBO/GTS/GBS/GTP/GKO、Drill_*.DRL 等）')
  }
  L.push('')
  L.push('## 2. 下单参数（PCB）')
  L.push('')
  L.push('| 项 | 值 |')
  L.push('| --- | --- |')
  L.push('| 板尺寸 | ' + (board && board.wMm ? board.wMm + ' × ' + board.hMm + ' mm（' + board.wMil + ' × ' + board.hMil + ' mil）' : '未读到，按 Gerber 网页解析为准') + ' |')
  L.push('| 层数 | ' + (spec.layers ?? '未指定') + ' |')
  L.push('| 板厚 | ' + (spec.thicknessMm ?? '未指定') + ' mm |')
  L.push('| 铜厚 | ' + (spec.copperOz ?? '未指定') + ' oz |')
  L.push('| 阻焊颜色 | ' + (spec.solderMask || '未指定') + ' |')
  L.push('| 丝印颜色 | ' + (spec.silkscreen || '未指定') + ' |')
  L.push('| 表面处理 | ' + (spec.surfaceFinish || '未指定') + ' |')
  L.push('| 数量 | ' + (spec.qty ?? '未指定') + ' |')
  L.push('| SMT 贴片 | ' + (spec.assembly || '未指定') + ' |')
  if (ctx.profile) L.push('| 工艺档位 | ' + ctx.profileId + ' — ' + ctx.profile.label + '（线宽 ≥ ' + ctx.profile.minTrackWidthMil + 'mil、孔径 ≥ ' + ctx.profile.viaDrillMinMil + 'mil、焊盘 ≥ ' + ctx.profile.viaPadMinMil + 'mil、铜到边 ≥ ' + ctx.profile.copperToEdgeMil + 'mil） |')
  L.push('')
  L.push('网页操作顺序（嘉立创下单页 / 嘉立创 EDA"下单"入口）：')
  L.push('')
  L.push('1. 上传 `gerber.zip`，核对网页解析出的尺寸/层数/板厚与上表一致。')
  L.push('2. 按上表选择工艺参数与数量，看系统计价与交期。')
  L.push('3. 需要贴片：上传 `bom.csv`（含 LCSC 料号）与 `pickplace.csv`（Designator/Footprint/Mid X/Mid Y/Rotation/Layer/SMD），等待系统匹配料号并核对上料费。')
  L.push('4. 人工复核极性/方向（LED、二极管、IC Pin1、连接器朝向），尤其底层（Layer=B）器件。')
  L.push('5. 确认订单并支付（本插件不代下单、不代支付）。')
  L.push('')
  L.push('## 3. BOM')
  L.push('')
  L.push('- BOM 行数：' + ctx.bom.rows + '；有 LCSC 料号的料号数：' + ctx.bom.uniqueCodes + '；总件数：' + ctx.bom.totalPieces + '；缺 LCSC 料号行：' + ctx.bom.unmatchedCount)
  if (ctx.bom.unmatchedCount > 0) {
    L.push('- 缺料号（SMT 无法自动配单，需补料号或标 DNP）：')
    for (const u of (ctx.bom.unmatched || []).slice(0, 20)) L.push('  - ' + (u.designators && u.designators.length ? u.designators.join(',') : '(无位号)') + (u.comment ? ' — ' + u.comment : '') + (u.value ? ' / ' + u.value : ''))
  }
  L.push('- 询价/配单：可用 `easyeda_bom_quote` 或官方 `mcp__lcsc__create_bom` / `get_bom_page_url` 取立创官方配单报价页。')
  L.push('')
  L.push('## 4. 坐标文件（SMT）与 BOM 交叉核对')
  L.push('')
  L.push('- 坐标行数：' + ctx.cpl.rows + '（SMD ' + ctx.cpl.smd + ' / 非 SMD(THT) ' + ctx.cpl.tht + '；Top ' + ctx.cpl.layers.T + ' / Bottom ' + ctx.cpl.layers.B + '）')
  L.push('- BOM 位号数 ' + cross.bomDesignators + '，坐标位号数 ' + cross.cplDesignators)
  L.push('- BOM 有、坐标无（' + cross.inBomNotCplCount + '）：' + (cross.inBomNotCplCount ? cross.inBomNotCpl.join(', ') + (cross.inBomNotCplCount > 30 ? ' …' : '') : '无'))
  L.push('- 坐标有、BOM 无（' + cross.inCplNotBomCount + '）：' + (cross.inCplNotBomCount ? cross.inCplNotBom.join(', ') + (cross.inCplNotBomCount > 30 ? ' …' : '') : '无'))
  L.push('- 坐标非 SMD/直插（' + cross.cplNotSmdCount + '）：' + (cross.cplNotSmdCount ? cross.cplNotSmd.join(', ') : '无'))
  L.push('- BOM 缺 LCSC 料号行（' + cross.bomNoLcscCount + '）：' + (cross.bomNoLcscCount ? '见 §3' : '无'))
  L.push('')
  L.push('> 说明："BOM 有、坐标无"通常是 DNP/机械件/测试点；若不是，检查封装是否缺 SMD 属性。')
  L.push('')
  if (Array.isArray(ctx.warnings) && ctx.warnings.length) {
    L.push('## 5. 警告')
    L.push('')
    for (const w of ctx.warnings) L.push('- ' + w)
    L.push('')
  }
  return L.join('\n')
}

async function runOrderPack(input) {
  const bomSource = input.bomSource === 'sch' ? 'sch' : input.bomSource === 'pcb' ? 'pcb' : 'auto'
  const { sessionId } = await resolveSession(input.sessionId)
  const blocked = await exportGateBlock({ ...input, sessionId }, 'easyeda_order_pack')
  if (blocked) return compactResult(blocked, true)
  const outDir = await resolveOutDir(input.outDir)
  const exported = await exportArtifacts(sessionId, ['gerber', 'bom', 'pickplace'], bomSource, outDir)
  const files = Array.isArray(exported.files) ? exported.files : []
  const warnings = Array.isArray(exported.warnings) ? exported.warnings.slice() : []
  const hasBom = files.some((f) => f.kind === 'bom')
  const hasCpl = files.some((f) => f.kind === 'pickplace')
  const hasGerber = files.some((f) => f.kind === 'gerber-zip')
  if (!hasBom || !hasCpl || !hasGerber) {
    const missing = []
    if (!hasGerber) missing.push('gerber')
    if (!hasBom) missing.push('bom')
    if (!hasCpl) missing.push('pickplace')
    return compactResult({ ok: false, sessionId, outDir, error: '导出不完整，缺少：' + missing.join(', '), warnings, hint: '确认工程已保存、PCB 打开并含器件；看 warnings 定位。' }, true)
  }
  const bomBuf = await readFile(join(outDir, 'bom.csv'))
  const parsed = parseBomText(decodeBomBuffer(bomBuf))
  const { items, unmatched } = buildQuoteItems(parsed.rows)
  const cplBuf = await readFile(join(outDir, 'pickplace.csv'))
  const cpl = parsePickPlaceText(decodeBomBuffer(cplBuf))
  if (cpl.warnings && cpl.warnings.length) warnings.push(...cpl.warnings)
  const cross = crossCheckBomCpl(parsed.rows, cpl.rows)
  if (cross.inBomNotCplCount) warnings.push(cross.inBomNotCplCount + ' 个 BOM 位号不在坐标文件里（DNP/机械件？请核对）')
  if (cross.inCplNotBomCount) warnings.push(cross.inCplNotBomCount + ' 个坐标位号不在 BOM 里')
  if (cross.bomNoLcscCount) warnings.push(cross.bomNoLcscCount + ' 行 BOM 缺少 LCSC 料号，SMT 无法自动配单')

  const profilesPack = loadProcessProfiles()
  const profiles = profilesPack.profiles || {}
  const profileId = typeof input.process === 'string' && input.process.trim() ? input.process.trim() : 'jlc-2layer'
  const profile = profiles[profileId] || null
  if (!profile) warnings.push('未知工艺档位 process=' + profileId + '，下单参数使用默认值（不套用 DFM 档位）')
  const bin = input.board && typeof input.board === 'object' && !Array.isArray(input.board) ? input.board : {}
  const spec = {
    layers: Number.isFinite(bin.layers) ? bin.layers : (profile ? profile.layers : null),
    thicknessMm: Number.isFinite(bin.thicknessMm) ? bin.thicknessMm : 1.6,
    copperOz: Number.isFinite(bin.copperOz) ? bin.copperOz : 1,
    solderMask: typeof bin.solderMask === 'string' && bin.solderMask ? bin.solderMask : '绿色',
    silkscreen: typeof bin.silkscreen === 'string' && bin.silkscreen ? bin.silkscreen : '白色',
    surfaceFinish: typeof bin.surfaceFinish === 'string' && bin.surfaceFinish ? bin.surfaceFinish : '喷锡 HASL',
    qty: Number.isFinite(bin.qty) ? bin.qty : 5,
    assembly: typeof bin.assembly === 'string' && bin.assembly ? bin.assembly : '未指定（不贴片 / 单面 SMT / 双面 SMT 需自行指定）',
  }

  const cplSmd = cpl.rows.filter((r) => isSmdYes(r.smd)).length
  const cplTht = cpl.rows.filter((r) => r.smd && !isSmdYes(r.smd)).length
  const ctx = {
    sessionId,
    project: exported.project || null,
    board: exported.board || null,
    files,
    spec,
    profile,
    profileId,
    warnings,
    bom: {
      rows: parsed.rows.length,
      uniqueCodes: items.length,
      totalPieces: items.reduce((a, b) => a + b.quantity, 0),
      unmatchedCount: unmatched.length,
      unmatched,
    },
    cpl: {
      rows: cpl.rows.length,
      smd: cplSmd,
      tht: cplTht,
      layers: {
        T: cpl.rows.filter((r) => /^(t|top|顶|顶面)$/i.test(String(r.layer || '').trim())).length,
        B: cpl.rows.filter((r) => /^(b|bottom|底|底面)$/i.test(String(r.layer || '').trim())).length,
      },
    },
    cross,
  }
  const md = buildOrderPackMarkdown(ctx)
  const orderFile = join(outDir, 'ORDER.md')
  await writeFile(orderFile, md, 'utf8')

  const payload = {
    ok: true,
    sessionId,
    outDir,
    orderFile,
    orderBytes: Buffer.byteLength(md, 'utf8'),
    spec,
    board: exported.board || null,
    process: { profile: profileId, label: profile ? profile.label : null },
    files: files.map((f) => ({ kind: f.kind, file: f.file, bytes: f.bytes })),
    bom: { rows: ctx.bom.rows, uniqueCodes: ctx.bom.uniqueCodes, totalPieces: ctx.bom.totalPieces, unmatchedCount: ctx.bom.unmatchedCount },
    cpl: ctx.cpl,
    crossCheck: cross,
  }
  if (warnings.length) payload.warnings = warnings
  payload.hint = '三件套与 ORDER.md 已就绪；下单/支付须在嘉立创网页人工完成（无公开 API）。下单前先跑 easyeda_pcb_metrics 与 easyeda_drc。'
  return compactResult(payload)
}

// ---------------------------------------------------------------------------
// easyeda_pcb_stage — 阶段状态机 + 写前门禁（0.6.0）
// ---------------------------------------------------------------------------
async function runPcbStage(input) {
  const { sessionId, session } = await resolveSession(input.sessionId)
  const action = input.action === 'set' || input.action === 'reset' ? input.action : 'get'
  const { state: cur } = await getProjectState(session)

  if (action === 'reset') {
    const next = { ...cur, stage: null, stageAt: null, metricsCheckpoint: null, history: (cur.history || []).slice(-39) }
    next.history.push({ type: 'stage', at: new Date().toISOString(), action: 'reset' })
    const saved = await saveProjectState(session, next)
    return compactResult({ ok: true, sessionId, action: 'reset', stage: null, file: saved._file || null })
  }

  if (action === 'set') {
    const want = String(input.stage || '').trim().toUpperCase()
    if (!STAGE_ORDER.includes(want)) {
      throw new UserError('未知 stage=' + String(input.stage || ''), '可选：' + STAGE_ORDER.join(' / '))
    }
    const curIdx = cur.stage ? STAGE_ORDER.indexOf(cur.stage) : -1
    const wantIdx = STAGE_ORDER.indexOf(want)
    const advancing = wantIdx > curIdx
    let checkpoint = cur.metricsCheckpoint || null
    const need = STAGE_REQUIRED_GROUPS[want] || []
    if (advancing && need.length) {
      const ev = await evaluateMetrics({ sessionId, process: input.process }, true)
      if (ev.r.errorPayload) return compactResult({ ok: false, sessionId, error: ev.r.errorPayload.error || 'metrics 无法运行' }, true)
      checkpoint = ev.cp
      const missing = missingGroupsFor(want, checkpoint)
      if (missing.length) {
        const fg = failedGatesFor(ev.r, missing)
        return compactResult({
          ok: false, sessionId, stage: cur.stage || null, requested: want, code: 'STAGE_BLOCKED',
          missingGroups: missing, groups: checkpoint.groups, geomHash: checkpoint.geomHash,
          failedGates: fg.map((g) => ({ id: g.id, actual: g.actual, required: g.required, note: g.note })),
          error: '不能进入 ' + want + '：' + missing.join('+') + ' 组门禁未通过',
          hint: '先用 easyeda_pcb_metrics 看 gates，改完再 easyeda_pcb_stage({stage:"' + want + '"})。写前校验会强制：' + want + ' 及以后阶段每次写 invoke 都要求门禁组通过且几何未变。',
        }, true)
      }
    }
    const now = new Date().toISOString()
    const next = { ...cur, stage: want, stageAt: now, metricsCheckpoint: checkpoint }
    next.history = Array.isArray(cur.history) ? cur.history.slice(-39) : []
    next.history.push({ type: 'stage', at: now, stage: want, from: cur.stage || null, note: typeof input.note === 'string' ? input.note.slice(0, 200) : undefined })
    const saved = await saveProjectState(session, next)
    return compactResult({
      ok: true, sessionId, action: 'set', stage: want, previous: cur.stage || null, file: saved._file || null,
      requiredGroups: need, metricsCheckpoint: checkpoint ? { passed: checkpoint.passed, failed: checkpoint.failed, groups: checkpoint.groups, geomHash: checkpoint.geomHash, at: checkpoint.at } : null,
    })
  }

  // get（可带 verify:true 现算 hash 对照）
  let verify = null
  if (input.verify === true) {
    try {
      const h = await invokeEditor(sessionId, PCB_HASH_JS, undefined, { timeoutMs: 60000 })
      const cp = cur.metricsCheckpoint || null
      verify = { currentHash: h && !h.noPcb ? h.hash : null, checkpointHash: cp ? cp.geomHash : null, fresh: Boolean(cp && h && !h.noPcb && cp.geomHash === h.hash) }
    } catch (e) { verify = { error: errMsg(e) } }
  }
  const cp = cur.metricsCheckpoint || null
  const stageIdx = cur.stage ? STAGE_ORDER.indexOf(cur.stage) : -1
  const nexts = STAGE_ORDER.map((name, i) => {
    if (i <= stageIdx) return null
    const missing = cp ? missingGroupsFor(name, cp) : (STAGE_REQUIRED_GROUPS[name] || [])
    return { stage: name, needs: STAGE_REQUIRED_GROUPS[name] || [], blockedBy: missing }
  }).filter(Boolean).filter((x, i, arr) => i === 0 || (x.blockedBy.length === 0 && arr[i - 1].blockedBy.length === 0))
  return compactResult({
    ok: true, sessionId, action: 'get', stage: cur.stage || null, stageAt: cur.stageAt || null,
    file: cur._file || stateFilePath(session).primary,
    metricsCheckpoint: cp ? { passed: cp.passed, failed: cp.failed, groups: cp.groups, geomHash: cp.geomHash, at: cp.at } : null,
    requiredGroups: cur.stage ? (STAGE_REQUIRED_GROUPS[cur.stage] || []) : [],
    writeGateActive: Boolean(cur.stage && (STAGE_REQUIRED_GROUPS[cur.stage] || []).length),
    next: nexts,
    verify: verify || undefined,
    history: (cur.history || []).slice(-10),
    stages: STAGE_ORDER,
  })
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const tools = [
  {
    name: 'easyeda_health',
    description: '探测官方嘉立创EDA专业版 CLI（lceda-pro / easyeda-pro），返回 CLI 路径、版本、doctor、运行模式和会话列表。每次开始操作前先调用。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'easyeda_sessions',
    description: '列出编辑器会话（每个窗口一个会话，含 origin: cli 或 user、工程路径和标题）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'easyeda_open',
    description: '打开工程文件/目录（.eprj/.eprj2/.eprj3/.elib）或空白编辑器，返回会话 ID。.eprj3 目录工程与编辑器双向同步。path 使用绝对路径。',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: '可选：工程文件或目录的绝对路径；省略则打开空白编辑器' }, headless: { type: 'boolean', description: '可选：true 时隐藏窗口渲染' } }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'easyeda_close',
    description: '关闭会话。默认 --destroy 关闭 CLI 创建的窗口。用户打开的会话（origin=user）默认拒绝，需用户确认后传 confirmUserSession: true。不要用它关闭或中断用户正在使用的窗口。',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' }, destroy: { type: 'boolean', description: '默认 true：同时关闭 CLI 创建的窗口' }, confirmUserSession: { type: 'boolean', description: '仅关闭用户会话时需要；必须先获得用户确认' } }, required: ['sessionId'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'easyeda_invoke',
    description: '在指定会话执行编辑器 JS（async 函数体，使用 __CLI__.args 读取参数）。外层 ok:true 只表示代码执行了，需检查 value 与 ok。大段代码请用 codeFile 或直接传 code（会自动写临时文件）。写操作后按工作流 save → reload → 回读 → DRC。0.6.0 写前门禁：若 easyeda_pcb_stage 当前阶段 ≥ ROUTE，写操作（create/modify/delete/save/set* 等）先校验现场几何 hash 与 metrics 检查点一致且阶段门禁组通过，否则返回 {ok:false, blocked:true, blockedBy:"easyeda_pcb_stage", code:"GATE_BLOCKED"}；只读调用（getAll/getState_ 等）放行。',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' }, code: { type: 'string', description: 'JS 源码（async 函数体）；与 codeFile 二选一' }, codeFile: { type: 'string', description: 'JS 源文件路径；与 code 二选一' }, args: { type: 'object', description: '可选：传给代码的 JSON 参数对象（__CLI__.args）', additionalProperties: true }, fn: { type: 'string', description: '可选：函数名，默认 run' }, timeoutMs: { type: 'integer', minimum: 1000, maximum: 86400000, description: '可选：调用预算毫秒，默认 60000；超时不中断代码' } }, required: ['sessionId'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'easyeda_doc',
    description: '渐进查询编辑器 API 参考（mode=api）或设计文件格式参考（mode=format）。必须先给 search 或 className；不要无过滤转储整个命名空间。',
    inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['api', 'format'], description: '默认 api' }, search: { type: 'string', description: '按关键词搜索类/方法/类型' }, className: { type: 'string', description: 'api 的类名（如 DMT_Board）或 format 的类型名' }, methodName: { type: 'string', description: '可选：仅 api 模式，查看单个方法详情' } }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'easyeda_functions',
    description: '列出会话已知的扩展索引（编辑器命令空间）。',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'easyeda_format_validate',
    description: '校验生成的 eprj3 源文本文件（.esch2/.epcb2 等）：结构、JSON、文档头、必需字段、交叉引用。写或改源文件前后都先跑它。',
    inputSchema: { type: 'object', properties: { file: { type: 'string', description: '完整 eprj3 源文件路径' }, lenient: { type: 'boolean', description: '缺少必需字段降级为警告' }, noSchema: { type: 'boolean', description: '跳过逐原子 schema 检查' }, maxProblems: { type: 'integer', minimum: 1, description: '最多返回的问题数' }, failOnProblem: { type: 'boolean', description: '存在 ERROR 时以失败退出' } }, required: ['file'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'easyeda_help',
    description: '查询当前安装版本的官方 CLI 子命令帮助，例如 command: ["invoke"] 或 ["doc", "api"]；省略则返回顶层帮助。命令与 API 以当前版本输出为准。',
    inputSchema: { type: 'object', properties: { command: { type: 'array', items: { type: 'string' }, description: '可选：子命令路径，如 ["doc","api"]' } }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'lcsc_search',
    description: '搜索立创商城（LCSC）器件：按型号/器件名/参数查料号、品牌、封装、库存、起订量、参考价（currency 恒为 CNY；国内源受限时自动降级国际源，价格按汇率折算为 CNY 估算，source="lcsc-intl"、estimatedCny=true）、等级、描述、手册与商品链接。无需 API key。',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: '搜索关键词：型号/器件名/参数，如 "NE555"、"AMS1117-3.3"、"0.1uF 0603"' }, limit: { type: 'integer', minimum: 1, maximum: 20, description: '返回条数，默认 8' }, page: { type: 'integer', minimum: 1, description: '页码，默认 1' }, inStockOnly: { type: 'boolean', description: '默认 true：仅返回有库存的料' } }, required: ['query'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'lcsc_part',
    description: '查询单个立创商城料号的详情：型号、品牌、封装、库存、起订量、阶梯价、参数表、手册/商品链接。传 LCSC 料号（如 C8734）。',
    inputSchema: { type: 'object', properties: { productCode: { type: 'string', description: 'LCSC 料号，C 开头加数字，如 C8734' } }, required: ['productCode'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'lcsc_bom_quote',
    description: '按料号清单批量询价：输入 [{productCode, quantity}]，返回逐料号单价/小计/库存是否充足/是否找到、总价（currency 恒为 CNY；source="lcsc-intl" 时为 USD 折算估算，estimatedCny=true 且含 exchangeRate/priceUsd）与缺料汇总。需要已查好的 LCSC 料号；要直接从工程 BOM 询价请用 easyeda_bom_quote。',
    inputSchema: { type: 'object', properties: { items: { type: 'array', minItems: 1, description: '料号清单，如 [{"productCode":"C8734","quantity":2}]', items: { type: 'object', properties: { productCode: { type: 'string', description: 'LCSC 料号，如 C8734' }, quantity: { type: 'integer', minimum: 1, description: '数量（正整数）' } }, required: ['productCode', 'quantity'], additionalProperties: false } } }, required: ['items'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'lcsc_alternatives',
    description: '查找某 LCSC 料号的替代料：优先同型号/同参数，排除自身，返回候选料号、品牌、封装、库存、价格与描述。用于缺货替代/降本评估前筛查（最终替代仍需核对规格书与封装）。',
    inputSchema: { type: 'object', properties: { productCode: { type: 'string', description: '待替代的 LCSC 料号，如 C8734' }, limit: { type: 'integer', minimum: 1, maximum: 15, description: '候选数量，默认 5' } }, required: ['productCode'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'easyeda_drc',
    description: '对当前工程运行原生 DRC 并返回结构化结果。target="pcb"：调用 pcb_Drc.checkDetailed()（违规含 ruleName/errorType/obj1/obj2/position/explanation 等）；target="sch"：逐页调用 sch_Drc.check(true,false,true) 并聚合去重（type=fatalError/error/warn）。passed 仅在无 error/fatalError（PCB：state=passed 且 totalCount=0）时为 true；INCOMPLETE_RESULT/未检查完成一律 passed=false。省略 sessionId 时自动选最新运行中会话。默认最多返回 100 条违规（count 为实际总数）。',
    inputSchema: { type: 'object', properties: { target: { type: 'string', enum: ['pcb', 'sch'], description: 'pcb=PCB DRC；sch=原理图 DRC（逐页检查，聚合 error/warn）' }, sessionId: { type: 'string', description: '可选：编辑器会话 ID；省略时自动选择最新运行中会话（可用 EASYEDA_SESSION_ID 指定）' }, uuid: { type: 'string', description: '可选：指定 PCB UUID 或原理图页 UUID；省略时 PCB 取当前/第一个，原理图检查所有页' }, maxViolations: { type: 'integer', minimum: 0, maximum: 500, description: '最多返回的违规条数，默认 100；count 仍为实际总数' } }, required: ['target'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'easyeda_export',
    description: '导出工程制造文件并落盘到本机（不是返回文件内容）：Gerber（官方 zip 原样保存 + 解包到 gerber/ 目录）、BOM（CSV，UTF-16LE TSV 原字节；auto 时 PCB BOM 有数据行优先，否则回退原理图 BOM）、坐标文件 Pick&Place（CSV）。返回文件路径与字节数；大文件不截断（Node 侧校验 base64 长度一致，解包失败保留 zip）。默认输出目录为 EASYEDA_EXPORT_DIR 或系统临时目录/easyeda-export，可用 outDir 指定。0.6.0 出口门禁：kinds 含 gerber 或 pickplace 时先跑 easyeda_pcb_metrics，未 passed:true 返回 {ok:false, blocked:true, blockedBy:"easyeda_pcb_metrics", failedGates[]} 且不落盘（BOM-only 不拦）。',
    inputSchema: { type: 'object', properties: { kinds: { type: 'array', items: { type: 'string', enum: ['gerber', 'bom', 'pickplace'] }, description: '要导出的内容，默认全部：gerber、bom、pickplace' }, sessionId: { type: 'string', description: '可选：编辑器会话 ID；省略时自动选最新运行中会话' }, outDir: { type: 'string', description: '可选：输出目录（绝对路径优先；相对路径按 MCP 进程 cwd 解析）。默认 EASYEDA_EXPORT_DIR 或 <tmpdir>/easyeda-export。会写入 bom.csv、pickplace.csv、gerber.zip，并重建 gerber/ 子目录' }, bomSource: { type: 'string', enum: ['auto', 'pcb', 'sch'], description: 'BOM 来源，默认 auto：PCB BOM 有数据行时用 PCB，否则回退原理图 BOM' } }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'easyeda_bom_quote',
    description: '从工程 BOM（或直接传 items）解析料号并调用立创商城询价：读取 EasyEDA BOM（UTF-16LE TSV，Supplier Part 列为 LCSC 料号），按位号/数量/料号合并同料号数量，无料号行车列入 unmatched，再调 lcsc bomCost 返回逐料号价格、库存与总价。source 默认 auto（PCB BOM 有数据优先，否则原理图）；items 直传时不依赖编辑器。BOM 行数多时结果可能裁剪并标注 truncated/omitted。',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string', description: '可选：编辑器会话 ID（仅工程 BOM 模式需要）' }, source: { type: 'string', enum: ['auto', 'pcb', 'sch'], description: '工程 BOM 来源，默认 auto：PCB 有数据优先，否则原理图' }, quote: { type: 'boolean', description: '默认 true：调用 bomCost 询价；false 时只解析 BOM 返回结构化行' }, items: { type: 'array', description: '可选：直接给料号清单，跳过工程 BOM（不依赖编辑器）', items: { type: 'object', properties: { productCode: { type: 'string', description: 'LCSC 料号，如 C8734' }, quantity: { type: 'integer', minimum: 1, description: '数量' } }, required: ['productCode', 'quantity'], additionalProperties: false } } }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'easyeda_pcb_metrics',
    description: 'PCB 几何质量门（只读，直接读编辑器里的 pcb_PrimitiveLine/Via/Component/Pad/Attribute/Pour 计算，不依赖 epru_reader）：返回 passed + 逐项 gates（90° 拐角、非 45° 角、任意斜线、<0.5mm 碎段、总段数、过孔总数/单网最大、异网 via-in-pad、顶/底 GND 覆铜、GND 缝合孔、器件 bbox 重叠/出框、整件 bbox 重叠/出框 bodyOverlap/bodyOutOfBoard、丝印压别家焊盘 silkOverlapPad、位号压别家焊盘 labelOverlapPad、位号压别家本体 labelOverlapBody、位号出框 labelOutOfBoard）+ 指标 metrics（段数/总长/中位段长/角度分布/线宽/最小孔径焊盘环宽/铜到板边/每网长度与过孔 top15/body/silk/labels）+ DFM 工艺档位检查（process，默认 jlc-2layer，可选 jlc-4layer / jlc-2layer-2oz）+ 可选 mechanical.json 机械约束（keepouts 禁布区：走线/过孔/器件/位号；requiredOutside：按键等整件 bbox 必须在禁布区外且中心距板边 ≥ edgeMarginMil；expected:[{d,x,y,tol}] 期望坐标；allowOverhang）。advisories[] 只报不拦：labelOnOwnPad（位号压自己焊盘）/labelOverlapLabel/labelInKeepout。返回 geomHash（几何指纹，供 easyeda_pcb_stage 写前校验）。默认门槛：maxSegments 800 / maxVias 40 / maxViasPerNet 2 / minStitchingVias 15 / requirePour true，可用 limits 覆盖。easyeda_drc 通过不能替代本门。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: '可选：编辑器会话 ID；省略时自动选（同工程多个 alive 会话会报 MULTI_SESSION）' },
        pcbUuid: { type: 'string', description: '可选：指定 PCB UUID；省略取当前/第一个 PCB' },
        process: { type: 'string', description: '工艺档位 key，默认 jlc-2layer；可选 jlc-2layer / jlc-2layer-2oz / jlc-4layer（见 mcp/process-profiles.json）' },
        mechanical: { type: 'object', description: '可选：直接传机械约束对象（同 mechanical.json）；与 mechanicalFile 二选一', additionalProperties: true },
        mechanicalFile: { type: 'string', description: '可选：mechanical.json 路径；省略时自动在工程目录 / 工程上级目录查找 mechanical.json，也可用 EASYEDA_MECHANICAL_FILE' },
        limits: { type: 'object', description: '可选：覆盖门槛 {maxSegments, maxVias, maxViasPerNet, minStitchingVias, requirePour}', additionalProperties: true },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'easyeda_pcb_stage',
    description: 'PCB 阶段状态机 + 写前门禁（0.6.0，按工程持久化到 ~/.easyeda-gate/<sha1(工程路径)[:16]>.json，不写工程目录；该目录不可写时退到系统临时目录 easyeda-gate/）。阶段顺序：PLAN → SCHEMATIC → LAYOUT → ROUTE → POUR → REVIEW → EXPORT → ORDER。action="set" 进入 ROUTE 及以后阶段时会先重跑 easyeda_pcb_metrics，要求对应门禁组通过（ROUTE=layout 组；POUR=layout+route；REVIEW/EXPORT/ORDER=layout+route+final），否则返回 STAGE_BLOCKED + failedGates。一旦 stage ≥ ROUTE，后续 easyeda_invoke 的写操作（含 .create/.modify/.delete/.save 等）在写入前会被强制校验：现场几何 hash 必须与最近一次 metrics 检查点一致，否则自动重跑 metrics；阶段要求的门禁组未过就拒绝写入（ok:false, blocked:true）。只读 invoke（getAll/getState_ 等）不受限。action="get" 查看当前阶段/检查点/写门禁是否生效，verify:true 可当场比对现场 hash 是否新鲜；action="reset" 清空阶段。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: '可选：编辑器会话 ID' },
        action: { type: 'string', enum: ['get', 'set', 'reset'], description: '默认 get' },
        stage: { type: 'string', enum: ['PLAN', 'SCHEMATIC', 'LAYOUT', 'ROUTE', 'POUR', 'REVIEW', 'EXPORT', 'ORDER'], description: 'action=set 时必填' },
        process: { type: 'string', description: '可选：进入阶段时重跑 metrics 用的工艺档位，默认 jlc-2layer' },
        note: { type: 'string', description: '可选：写入历史备注' },
        verify: { type: 'boolean', description: '可选（get）：现算几何 hash 与检查点对照' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'easyeda_order_pack',
    description: '生成下单包（落盘）：导出 gerber.zip+gerber/、bom.csv、pickplace.csv，并解析 BOM 与坐标文件做位号交叉核对（BOM 有坐标无 / 坐标有 BOM 无 / 非 SMD 直插 / BOM 缺 LCSC 料号），再写 ORDER.md（板尺寸、层数/板厚/铜厚/阻焊丝印/表面处理/数量/SMT 参数、三件套路径、嘉立创网页下单步骤、BOM 统计与配单入口）。只负责到"文件 + 参数"为止：登录/上传/计价/支付没有 API，必须人工完成。只读导出，不保存工程、不改 PCB。0.6.0 出口门禁：先跑 easyeda_pcb_metrics，未 passed:true 返回 {ok:false, blocked:true, blockedBy:"easyeda_pcb_metrics", failedGates[]} 且不落盘。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: '可选：编辑器会话 ID' },
        outDir: { type: 'string', description: '可选：输出目录（默认 EASYEDA_EXPORT_DIR 或 <tmp>/easyeda-export）' },
        bomSource: { type: 'string', enum: ['auto', 'pcb', 'sch'], description: 'BOM 来源，默认 auto（PCB BOM 有数据行优先）' },
        process: { type: 'string', description: '工艺档位 key（决定默认层数），默认 jlc-2layer' },
        board: { type: 'object', description: '可选：下单参数 {layers, thicknessMm, copperOz, solderMask, silkscreen, surfaceFinish, qty, assembly}', additionalProperties: true },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
]

async function callTool(name, input) {
  switch (name) {
    case 'easyeda_health': {
      let cli
      try { cli = resolveCli() } catch (error) { return textResult({ error: String(error?.message || error) }, true) }
      const [doctor, mode, sessions] = await Promise.all([
        runOfficial(['doctor'], 30000),
        runOfficial(['mode', 'query'], 30000),
        runOfficial(['session', 'list'], 30000),
      ])
      const dv = doctor.envelope && typeof doctor.envelope === 'object' ? doctor.envelope.value : undefined
      const failed = doctor.exitCode !== 0 || Boolean(doctor.spawnError) || (doctor.envelope && typeof doctor.envelope === 'object' && doctor.envelope.ok === false)
      const payload = {
        cli,
        edition: /lceda/i.test(basename(cli)) ? 'lceda-pro (嘉立创EDA专业版)' : 'easyeda-pro (EasyEDA Pro)',
        version: dv && typeof dv === 'object' ? (dv.bridgeVersion ?? null) : null,
        doctor: doctor.envelope,
        mode: mode.envelope,
        sessions: sessions.envelope,
        exitCode: doctor.exitCode,
      }
      if (doctor.stderr) payload.stderr = doctor.stderr
      if (doctor.spawnError) payload.spawnError = doctor.spawnError
      return textResult(payload, failed)
    }
    case 'easyeda_sessions':
      return envelopeResult(await runOfficial(['session', 'list'], 30000))
    case 'easyeda_open': {
      const args = ['open']
      if (input.path) {
        const p = String(input.path)
        if (!existsSync(p)) return textResult({ error: '路径不存在：' + p }, true)
        args.push('--path', p)
      }
      if (input.headless === true) args.push('--headless', 'true')
      return envelopeResult(await runOfficial(args, 60000))
    }
    case 'easyeda_close': {
      const sessionId = String(input.sessionId ?? '').trim()
      if (!sessionId) return textResult({ error: 'sessionId 必填' }, true)
      const list = await runOfficial(['session', 'list'], 30000)
      const sessions = list.envelope && Array.isArray(list.envelope.value) ? list.envelope.value : []
      const target = sessions.find((s) => s && s.sessionId === sessionId)
      if (!target) return textResult({ error: '找不到会话 ' + sessionId, sessions: list.envelope }, true)
      if (target.origin === 'user' && input.confirmUserSession !== true) {
        return textResult({ error: '该会话由用户打开（origin=user），关闭会结束用户窗口。请先向用户确认，再传 confirmUserSession: true。', session: target }, true)
      }
      const args = ['session', 'close', '--session', sessionId]
      if (input.destroy !== false) args.push('--destroy')
      return envelopeResult(await runOfficial(args, 30000))
    }
    case 'easyeda_invoke': {
      const sessionId = String(input.sessionId ?? '').trim()
      if (!sessionId) return textResult({ error: 'sessionId 必填' }, true)
      const hasCode = typeof input.code === 'string' && input.code.length > 0
      const hasFile = typeof input.codeFile === 'string' && input.codeFile.length > 0
      if (hasCode === hasFile) return textResult({ error: 'code 与 codeFile 必须且只能提供一个' }, true)
      if (input.args !== undefined && (input.args === null || typeof input.args !== 'object' || Array.isArray(input.args))) return textResult({ error: 'args 必须是 JSON 对象' }, true)
      let file = hasFile ? String(input.codeFile) : null
      let temp = null
      try {
        if (hasCode) {
          temp = join(tmpdir(), 'easyeda-invoke-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.js')
          await writeFile(temp, input.code, 'utf8')
          file = temp
        } else if (!existsSync(file)) {
          return textResult({ error: 'codeFile 不存在：' + file }, true)
        }
        // 写前门禁（0.6.0）：阶段 >= ROUTE 时，写入前必须有一份与现场一致的 metrics 检查点，且满足该阶段门禁组
        let gateInfo = null
        try {
          const codeText = hasCode ? input.code : await readFile(file, 'utf8')
          let sessObj = null
          try { sessObj = (await resolveSession(sessionId)).session } catch (e) {}
          gateInfo = await preWriteGate(sessionId, sessObj, codeText)
        } catch (e) { gateInfo = null }
        if (gateInfo && gateInfo.allow === false) {
          return compactResult({ ok: false, blocked: true, blockedBy: 'easyeda_pcb_stage', ...gateInfo }, true)
        }
        const args = ['invoke', '--session', sessionId, '--code-file', file]
        if (input.args !== undefined) args.push('--args', JSON.stringify(input.args))
        if (typeof input.fn === 'string' && input.fn) args.push('--fn', input.fn)
        const timeoutMs = Number.isInteger(input.timeoutMs) ? Math.min(Math.max(input.timeoutMs, 1000), 86400000) : 60000
        if (input.timeoutMs !== undefined) args.push('--timeout', String(timeoutMs))
        return envelopeResult(await runOfficial(args, timeoutMs + 20000))
      } finally {
        if (temp) await unlink(temp).catch(() => {})
      }
    }
    case 'easyeda_doc': {
      const mode = input.mode === 'format' ? 'format' : 'api'
      const search = typeof input.search === 'string' && input.search.trim() ? input.search.trim() : undefined
      const className = typeof input.className === 'string' && input.className.trim() ? input.className.trim() : undefined
      const methodName = typeof input.methodName === 'string' && input.methodName.trim() ? input.methodName.trim() : undefined
      if (search && (className || methodName)) return textResult({ error: 'search 不能与 className/methodName 同时使用' }, true)
      if (!search && !className) return textResult({ error: '为避免整段转储，必须提供 search 或 className（逐级查询：search → className → methodName）。' }, true)
      if (mode === 'format' && methodName) return textResult({ error: 'format 模式不支持 methodName' }, true)
      const args = ['doc', mode]
      if (className) args.push('--class-name', className)
      if (methodName) args.push('--method-name', methodName)
      if (search) args.push('--search', search)
      return envelopeResult(await runOfficial(args, 60000))
    }
    case 'easyeda_functions': {
      const sessionId = String(input.sessionId ?? '').trim()
      if (!sessionId) return textResult({ error: 'sessionId 必填' }, true)
      return envelopeResult(await runOfficial(['functions', '--session', sessionId], 60000))
    }
    case 'easyeda_format_validate': {
      const file = String(input.file ?? '').trim()
      if (!file) return textResult({ error: 'file 必填' }, true)
      if (!existsSync(file)) return textResult({ error: '文件不存在：' + file }, true)
      const args = ['format', 'validate', '--file', file]
      if (input.lenient === true) args.push('--lenient', 'true')
      if (input.noSchema === true) args.push('--no-schema', 'true')
      if (Number.isInteger(input.maxProblems)) args.push('--max-problems', String(input.maxProblems))
      if (input.failOnProblem === true) args.push('--fail-on-problem')
      return envelopeResult(await runOfficial(args, 120000))
    }
    case 'easyeda_help': {
      const tokens = Array.isArray(input.command) ? input.command.map((x) => String(x)).filter(Boolean) : []
      const r = await runOfficial([...tokens, '--help'], 30000)
      if (r.exitCode === 0 && r.stdoutText) return textResult({ exitCode: 0, text: r.stdoutText.slice(0, 40000) })
      return envelopeResult(r)
    }
    case 'lcsc_search':
    case 'lcsc_part':
    case 'lcsc_bom_quote':
    case 'lcsc_alternatives': {
      try { return await runLcsc(name, input) } catch (error) { return toolError(error) }
    }
    case 'easyeda_drc': {
      try { return await runDrc(input) } catch (error) { return toolError(error) }
    }
    case 'easyeda_export': {
      try { return await runExport(input) } catch (error) { return toolError(error) }
    }
    case 'easyeda_bom_quote': {
      try { return await runBomQuote(input) } catch (error) { return toolError(error) }
    }
    case 'easyeda_pcb_metrics': {
      try { return await runPcbMetrics(input) } catch (error) { return toolError(error) }
    }
    case 'easyeda_pcb_stage': {
      try { return await runPcbStage(input) } catch (error) { return toolError(error) }
    }
    case 'easyeda_order_pack': {
      try { return await runOrderPack(input) } catch (error) { return toolError(error) }
    }
    default:
      return textResult({ error: '未知工具：' + name }, true)
  }
}

const server = new Server(
  { name: 'easyeda-official-mcp', version: '0.6.2' },
  {
    capabilities: { tools: {} },
    instructions: '使用官方嘉立创EDA专业版（EasyEDA Pro）桌面客户端内置 CLI 操作编辑器。开始前调用 easyeda_health；不得关闭用户会话（origin=user）。编辑前先读回现场，写后 save → reload → 回读 → 原生 DRC。doc 查询必须逐级（search → className → methodName），不要无过滤转储。工程级快捷工具：easyeda_drc（PCB/原理图原生 DRC）、easyeda_pcb_metrics（PCB 几何质量门 + 整件 bbox/丝印/位号 + DFM 工艺档位 + mechanical.json 机械约束，只读，返回 geomHash）、easyeda_pcb_stage（阶段状态机 PLAN→SCHEMATIC→LAYOUT→ROUTE→POUR→REVIEW→EXPORT→ORDER + 写前门禁，0.6.0）、easyeda_export（Gerber/BOM/坐标文件落盘，出口强制 metrics passed）、easyeda_order_pack（三件套 + BOM/坐标交叉核对 + ORDER.md 下单包，出口强制 metrics passed）、easyeda_bom_quote（工程 BOM → 立创商城询价）；器件查询：lcsc_search / lcsc_part / lcsc_bom_quote / lcsc_alternatives（无需 API key；国内源受限时自动降级国际源，currency 恒为 CNY，source="lcsc-intl" 时为 USD 折算估算并标 estimatedCny）。同一工程存在多个运行中会话时工程级工具会报 MULTI_SESSION 拒绝写入（.eprj3 双向同步，多写会损坏工程），须先关闭多余 headless 会话并用显式 sessionId；导出目录可用 outDir 或 EASYEDA_EXPORT_DIR 指定。布线阶段先 easyeda_pcb_stage({action:"set",stage:"ROUTE"})：之后每次写 easyeda_invoke 都要求现场几何 hash 与 metrics 检查点一致且 layout 组门禁通过，否则被拒（ok:false, blocked:true）。',
  },
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name
  const input = request.params.arguments && typeof request.params.arguments === 'object' ? request.params.arguments : {}
  try {
    return await callTool(name, input)
  } catch (error) {
    return textResult({ error: String(error?.message || error) }, true)
  }
})

const transport = new StdioServerTransport()
await server.connect(transport)
