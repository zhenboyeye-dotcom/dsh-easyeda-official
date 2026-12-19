#!/usr/bin/env node
/**
 * Smoke test for easyeda-official-mcp 0.6.2.
 *
 * Starts mcp/server.mjs over stdio with the official MCP SDK client and checks:
 *   1. tools/list: 19 tools registered (9 legacy + 4 lcsc_* + 3 project-level + 3 gate/stage/order)
 *   2. easyeda_health returns a readable tool result (even when the editor is closed)
 *   3. lcsc_search works online (domestic CNY source or intl USD fallback)
 * Optional:
 *   --full            also exercise lcsc_part / lcsc_alternatives / lcsc_bom_quote live
 *   --session <id>    also exercise project-level tools against an editor session:
 *                     easyeda_drc (pcb+sch), easyeda_export, easyeda_bom_quote
 *   --out <dir>       export output dir for easyeda_export (default: <tmp>/easyeda-smoke-export)
 *   --json            print only a JSON summary
 *
 * Usage:
 *   node test/mcp-smoke.mjs
 *   node test/mcp-smoke.mjs --full --session <editorSessionId> --out <tmp>/easyeda-smoke-export
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'
import { dirname, join, basename, resolve } from 'node:path'
import { existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'

const __dirname = dirname(fileURLToPath(import.meta.url))
const serverPath = join(__dirname, '..', 'mcp', 'server.mjs')

const EXPECTED_TOOLS = [
  // 9 legacy tools (must keep names + semantics)
  'easyeda_health', 'easyeda_sessions', 'easyeda_open', 'easyeda_close', 'easyeda_invoke',
  'easyeda_doc', 'easyeda_functions', 'easyeda_format_validate', 'easyeda_help',
  // 4 LCSC tools
  'lcsc_search', 'lcsc_part', 'lcsc_bom_quote', 'lcsc_alternatives',
  // 3 project-level tools
  'easyeda_drc', 'easyeda_export', 'easyeda_bom_quote',
  // 2 quality-gate / order tools (0.5.0) + stage state machine (0.6.0)
  'easyeda_pcb_metrics', 'easyeda_pcb_stage', 'easyeda_order_pack',
]

function parseArgs(argv) {
  const opt = { full: false, session: '', out: '', json: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--full') opt.full = true
    else if (a === '--json') opt.json = true
    else if (a === '--session') opt.session = String(argv[++i] ?? '')
    else if (a === '--out') opt.out = String(argv[++i] ?? '')
    else if (a === '--help' || a === '-h') opt.help = true
    else throw new Error('Unknown argument: ' + a)
  }
  return opt
}

const usage = `Usage: node test/mcp-smoke.mjs [--full] [--session <editorSessionId>] [--out <dir>] [--json]

  --full              also check lcsc_part / lcsc_alternatives / lcsc_bom_quote live
  --session <id>      also check easyeda_drc / easyeda_export / easyeda_bom_quote on that editor session
  --out <dir>         output dir for easyeda_export (default: <tmp>/easyeda-smoke-export)
  --json              print only the JSON summary
`

let opt
try { opt = parseArgs(process.argv.slice(2)) } catch (e) { console.error(String(e.message || e)); console.error(usage); process.exit(2) }
if (opt.help) { console.log(usage); process.exit(0) }
if (!existsSync(serverPath)) { console.error('server.mjs not found: ' + serverPath); process.exit(2) }

const results = []
function record(name, ok, detail, ms) {
  results.push({ name, ok: ok === null ? 'skip' : Boolean(ok), detail: String(detail ?? ''), ms: Math.round(Number.isFinite(ms) ? ms : 0) })
}
function withTimeout(promise, ms, label) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout after ' + ms + 'ms: ' + label)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath],
  cwd: join(__dirname, '..'),
  stderr: 'pipe',
})
let serverStderr = ''
if (transport.stderr) transport.stderr.on('data', (chunk) => { serverStderr += String(chunk) })

const client = new Client({ name: 'easyeda-mcp-smoke', version: '0.2.0' })
let connectError = null
let tools = []
let searchParts = []

try {
  await withTimeout(client.connect(transport), 30000, 'connect')
} catch (error) {
  connectError = error
}

async function callText(name, args, timeoutMs = 90000) {
  const res = await withTimeout(client.callTool({ name, arguments: args || {} }), timeoutMs, name)
  const text = Array.isArray(res.content) ? res.content.filter((c) => c && c.type === 'text').map((c) => c.text).join('\n') : ''
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { res, text, json, isError: Boolean(res.isError) }
}

function fmtJson(json) {
  if (!json || typeof json !== 'object') return ''
  const parts = []
  for (const k of ['error', 'hint', 'source', 'currency', 'ok', 'passed', 'count', 'outDir']) {
    if (json[k] !== undefined && json[k] !== null && typeof json[k] !== 'object') parts.push(k + '=' + String(json[k]).slice(0, 140))
  }
  return parts.join(', ')
}

if (connectError) {
  record('mcp connect', false, String(connectError.message || connectError), 0)
  if (serverStderr.trim()) console.error('--- server stderr ---\n' + serverStderr.trim().slice(-4000))
} else {
  // 1. tools/list -----------------------------------------------------------------
  {
    const t0 = Date.now()
    try {
      const res = await withTimeout(client.listTools(), 15000, 'tools/list')
      tools = Array.isArray(res.tools) ? res.tools : []
      const names = tools.map((t) => t.name)
      const missing = EXPECTED_TOOLS.filter((n) => !names.includes(n))
      const extra = names.filter((n) => !EXPECTED_TOOLS.includes(n))
      const dup = names.filter((n, i) => names.indexOf(n) !== i)
      const ok = missing.length === 0 && dup.length === 0 && names.length >= 16
      record('tools/list', ok, `${names.length} tools` + (missing.length ? `; missing=[${missing.join(', ')}]` : '') + (extra.length ? `; extra=[${extra.join(', ')}]` : '') + (dup.length ? `; dup=[${dup.join(', ')}]` : ''), Date.now() - t0)
    } catch (error) {
      record('tools/list', false, String(error.message || error), Date.now() - t0)
    }
  }

  // 2. easyeda_health ----------------------------------------------------------------
  {
    const t0 = Date.now()
    try {
      const { json, text, isError, res } = await callText('easyeda_health', {}, 60000)
      if (!json) {
        record('easyeda_health', false, 'unparseable result: ' + text.slice(0, 200), Date.now() - t0)
      } else if (json.error || !json.cli) {
        record('easyeda_health', false, (json.error || 'no cli field') + ' (isError=' + isError + ')', Date.now() - t0)
      } else {
        const dv = json.doctor && typeof json.doctor === 'object' ? json.doctor.value : undefined
        const connected = dv && dv.connected === true
        const mode = json.mode && json.mode.value && json.mode.value.mode
        const sessions = json.sessions && Array.isArray(json.sessions.value) ? json.sessions.value : []
        const alive = sessions.filter((s) => s && s.status === 'alive').length
        const ok = isError !== true || connected === false // editor closed is tolerated as long as the tool returned a result
        record('easyeda_health', ok, `cli=${basename(json.cli)} version=${json.version} connected=${connected} mode=${mode} aliveSessions=${alive}` + (isError ? ' (tool isError; editor/CLI not fully connected)' : ''), Date.now() - t0)
      }
    } catch (error) {
      record('easyeda_health', false, String(error.message || error), Date.now() - t0)
    }
  }

  // 3. lcsc_search (online) ----------------------------------------------------------
  {
    const t0 = Date.now()
    let last = ''
    let passed = false
    for (const query of ['NE555', 'AMS1117', 'STM32F103']) {
      try {
        const { json, text, isError } = await callText('lcsc_search', { query, limit: 3, inStockOnly: false }, 60000)
        last = JSON.stringify({ query, isError, ...(json || {}) }).slice(0, 500)
        if (json && json.ok === true && Array.isArray(json.parts) && json.parts.length > 0) {
          searchParts = json.parts
          record('lcsc_search', true, `query="${query}" source=${json.source || '?'} currency=${json.currency || '?'} returned=${json.returned ?? json.parts.length} first=${json.parts[0].productCode} ${json.parts[0].model || ''}`.trim(), Date.now() - t0)
          passed = true
          break
        }
        if (json && json.ok === false) last = `query="${query}" error=${json.error || (json.error && json.error.message)} ${json.hint || ''}`
      } catch (error) {
        last = 'query="' + query + '" exception=' + String(error.message || error)
      }
    }
    if (!passed) record('lcsc_search', false, last || 'no result', Date.now() - t0)
  }

  // 4. optional --full: other lcsc tools live ---------------------------------------
  if (opt.full) {
    const code = searchParts[0] && (searchParts[0].productCode || searchParts[0].product_code)
    const code2 = searchParts[1] && (searchParts[1].productCode || searchParts[1].product_code)
    if (!code) {
      record('lcsc_part', null, 'skipped: no productCode from lcsc_search')
      record('lcsc_alternatives', null, 'skipped: no productCode from lcsc_search')
      record('lcsc_bom_quote', null, 'skipped: no productCode from lcsc_search')
    } else {
      {
        const t0 = Date.now()
        try {
          const { json, text } = await callText('lcsc_part', { productCode: code }, 60000)
          const part = json && json.part
          const ok = Boolean(json && json.ok === true && part && (part.productCode || part.product_code))
          record('lcsc_part', ok, ok ? `${part.productCode} ${part.model || ''} ${part.brand || ''} stock=${part.stock} priceTiers=${Array.isArray(part.priceTiers) ? part.priceTiers.length : 0}` : (fmtJson(json) || text.slice(0, 200)), Date.now() - t0)
        } catch (error) {
          record('lcsc_part', false, String(error.message || error), Date.now() - t0)
        }
      }
      {
        const t0 = Date.now()
        try {
          const { json, text } = await callText('lcsc_alternatives', { productCode: code, limit: 5 }, 60000)
          const alts = json && Array.isArray(json.alternatives) ? json.alternatives : null
          const ok = Boolean(json && json.ok === true && alts)
          record('lcsc_alternatives', ok, ok ? `for ${code}: ${alts.length} alternatives` + (alts[0] ? ` first=${alts[0].productCode} ${alts[0].model || ''}` : '') : (fmtJson(json) || text.slice(0, 200)), Date.now() - t0)
        } catch (error) {
          record('lcsc_alternatives', false, String(error.message || error), Date.now() - t0)
        }
      }
      {
        const t0 = Date.now()
        try {
          const items = code2 ? [{ productCode: code, quantity: 10 }, { productCode: code2, quantity: 5 }] : [{ productCode: code, quantity: 10 }]
          const { json, text } = await callText('lcsc_bom_quote', { items }, 60000)
          const q = json && (json.quote || json)
          const lines = q && Array.isArray(q.lines) ? q.lines : null
          const ok = Boolean(json && json.ok === true && lines && lines.length > 0 && json.totals)
          record('lcsc_bom_quote', ok, ok ? `items=${items.length} source=${json.source || '?'} currency=${json.currency || '?'} lines=${lines.length} total=${json.totals.totalCny} shortage=${json.totals.shortageCount ?? '?'} missing=${(json.totals.missing || []).length} warnings=${(json.warnings || []).length}` : (fmtJson(json) || text.slice(0, 240)), Date.now() - t0)
        } catch (error) {
          record('lcsc_bom_quote', false, String(error.message || error), Date.now() - t0)
        }
      }
    }
  } else {
    record('lcsc_part', null, 'skipped (pass --full)')
    record('lcsc_alternatives', null, 'skipped (pass --full)')
    record('lcsc_bom_quote', null, 'skipped (pass --full)')
  }

  // 5. optional --session: project-level tools --------------------------------------
  if (opt.session) {
    const sid = opt.session
    const outDir = opt.out ? resolve(opt.out) : join(tmpdir(), 'easyeda-smoke-export')
    // easyeda_drc (pcb)
    for (const target of ['pcb', 'sch']) {
      const t0 = Date.now()
      try {
        const { json, text } = await callText('easyeda_drc', { target, sessionId: sid, maxViolations: 20 }, 200000)
        const ok = Boolean(json && json.ok === true && typeof json.passed === 'boolean' && Number.isFinite(json.count))
        const detail = ok
          ? `target=${target} passed=${json.passed} count=${json.count}` + (target === 'sch' ? ` errors=${json.errors} warnings=${json.warnings}` : ` state=${json.state}`) + (json.returned !== undefined ? ` returned=${json.returned}` : '') + (json.omitted ? ` omitted=${json.omitted}` : '') + (json.incomplete ? ' INCOMPLETE' : '') + (json.pages ? ` pages=${json.pages.length}` : '')
          : (fmtJson(json) || text.slice(0, 240))
        record('easyeda_drc(' + target + ')', ok, detail, Date.now() - t0)
      } catch (error) {
        record('easyeda_drc(' + target + ')', false, String(error.message || error), Date.now() - t0)
      }
    }
    // easyeda_export
    {
      const t0 = Date.now()
      try {
        const { json, text } = await callText('easyeda_export', { sessionId: sid, outDir, kinds: ['gerber', 'bom', 'pickplace'] }, 220000)
        const files = json && Array.isArray(json.files) ? json.files : []
        const badFiles = files.filter((f) => f && f.file && (!existsSync(f.file) || statSync(f.file).size !== f.bytes))
        const kinds = [...new Set(files.map((f) => f.kind))]
        const ok = Boolean(json && json.ok === true && files.length > 0 && badFiles.length === 0 && kinds.includes('bom') && kinds.includes('pickplace') && kinds.includes('gerber-zip') && kinds.includes('gerber'))
        const detail = ok
          ? `outDir=${json.outDir} files=${files.length} kinds=[${kinds.join(',')}] bomRows=${(files.find((f) => f.kind === 'bom') || {}).rows ?? '?'} gerberEntries=${json.gerber ? json.gerber.entries.length : '?'} bytes=[${files.map((f) => f.kind + ':' + f.bytes).join(' ')}]`
          : (badFiles.length ? 'missing/size-mismatch: ' + badFiles.map((f) => f.file).join(', ') + '; ' : '') + (fmtJson(json) || text.slice(0, 240))
        record('easyeda_export', ok, detail, Date.now() - t0)
      } catch (error) {
        record('easyeda_export', false, String(error.message || error), Date.now() - t0)
      }
    }
    // easyeda_bom_quote
    {
      const t0 = Date.now()
      try {
        const { json, text } = await callText('easyeda_bom_quote', { sessionId: sid }, 150000)
        const items = json && Array.isArray(json.items) ? json.items : []
        const q = json && json.quote
        const ok = Boolean(json && json.ok === true && items.length > 0 && q && q.ok !== false && json.totals)
        const detail = ok
          ? `source=${json.source} bomRows=${json.bom ? json.bom.length : '?'} items=${items.length} unmatched=${(json.unmatched || []).length} currency=${json.currency || '?'} lines=${q.lines ? q.lines.length : '?'} total=${json.totals.totalCny} shortage=${json.totals.shortageCount} missing=${(json.totals.missing || []).length}`
          : (fmtJson(json) || text.slice(0, 240))
        record('easyeda_bom_quote', ok, detail, Date.now() - t0)
      } catch (error) {
        record('easyeda_bom_quote', false, String(error.message || error), Date.now() - t0)
      }
    }
  } else {
    record('easyeda_drc(pcb)', null, 'skipped (pass --session <editorSessionId>)')
    record('easyeda_drc(sch)', null, 'skipped (pass --session <editorSessionId>)')
    record('easyeda_export', null, 'skipped (pass --session <editorSessionId>)')
    record('easyeda_bom_quote', null, 'skipped (pass --session <editorSessionId>)')
  }

  try { await client.close() } catch {}
}

const failed = results.filter((r) => r.ok === false)
const skipped = results.filter((r) => r.ok === 'skip')
const passed = results.filter((r) => r.ok === true)
const summary = {
  ok: failed.length === 0,
  passed: passed.length,
  failed: failed.length,
  skipped: skipped.length,
  tools: tools.map((t) => t.name),
  checks: results,
}

if (opt.json) {
  console.log(JSON.stringify(summary, null, 2))
} else {
  console.log('easyeda-official-mcp smoke test (v0.6.2 / plugin 0.6.2)')
  console.log('server: ' + serverPath)
  if (tools.length) console.log('tools (' + tools.length + '): ' + tools.map((t) => t.name).join(', '))
  console.log('')
  for (const r of results) {
    const tag = r.ok === true ? 'PASS' : r.ok === false ? 'FAIL' : 'SKIP'
    console.log(`${tag}  ${r.name}  [${r.ms}ms]` + (r.detail ? '  ' + r.detail : ''))
  }
  console.log('')
  console.log(`SUMMARY: ${passed.length} passed, ${failed.length} failed, ${skipped.length} skipped -> ${failed.length === 0 ? 'PASS' : 'FAIL'}`)
  if (failed.length && serverStderr.trim()) console.log('\n--- server stderr (tail) ---\n' + serverStderr.trim().slice(-3000))
}

process.exit(failed.length === 0 ? 0 : 1)
