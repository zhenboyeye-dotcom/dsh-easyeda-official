// LCSC official MCP bridge tests.
//   node test/lcsc-bridge.test.mjs            offline checks (no key needed)
//   node test/lcsc-bridge.test.mjs --live     also run a real search_components call
// Env: LCSC_SKIP_LIVE=1 disables the live part; LCSC_API_KEY / LCSC_API_KEY_FILE honored.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const BRIDGE = path.join(ROOT, 'mcp', 'lcsc-bridge.mjs')
const LIVE = process.argv.includes('--live') && process.env.LCSC_SKIP_LIVE !== '1'
let failed = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
  if (!ok) failed++
}

function textOf(r) {
  return (r && Array.isArray(r.content) ? r.content.map((c) => c.text || '').join('\n') : '') || ''
}

async function withClient(env, fn) {
  const t = new StdioClientTransport({ command: process.execPath, args: [BRIDGE], env, stderr: 'pipe' })
  const c = new Client({ name: 'lcsc-bridge-test', version: '1.0.0' })
  await c.connect(t)
  try { return await fn(c) } finally { try { await c.close() } catch { /* ignore */ } }
}

// ---------- 1) no-key machine: static tool list + actionable guidance ----------
const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lcsc-empty-'))
const noKeyEnv = { ...process.env, USERPROFILE: emptyHome, HOME: emptyHome }
delete noKeyEnv.LCSC_API_KEY
delete noKeyEnv.LCSC_API_KEY_FILE
let staticCount = 0
await withClient(noKeyEnv, async (c) => {
  const l = await c.listTools({}, { timeout: 30000 })
  staticCount = l.tools.length
  check('no-key: tools are still listed (bundled schema fallback)', staticCount === 14, `${staticCount} tools`)
  check('no-key: schema has search_components', l.tools.some((t) => t.name === 'search_components'))
  const r = await c.callTool({ name: 'search_components', arguments: { keyword: 'STM32F103C8T6' } }, undefined, { timeout: 30000 })
  const txt = textOf(r)
  check('no-key: call returns isError with guidance', r.isError === true && txt.includes('API Key'), txt.split('\n')[0])
  check('no-key: guidance names the key page', txt.includes('https://www.szlcsc.com/lc_agent.html'))
  check('no-key: guidance names a save location', txt.includes('lcsc_apikey') || txt.includes('lcsc-api-key'))
  check('no-key: guidance mentions keyless fallback', txt.includes('lcsc_search'))
})
try { fs.rmSync(emptyHome, { recursive: true, force: true }) } catch { /* ignore */ }

// ---------- 2) key file read (real key on this machine, or LCSC_API_KEY) ----------
const hasKey = Boolean(
  (process.env.LCSC_API_KEY || '').trim() ||
  fs.existsSync(path.join(os.homedir(), '.agents', 'skills', 'lcsc-agent', '.credentials', 'lcsc_apikey')) ||
  fs.existsSync(path.join(os.homedir(), '.dsh', 'secrets', 'lcsc-api-key')) ||
  (process.env.LCSC_API_KEY_FILE && fs.existsSync(process.env.LCSC_API_KEY_FILE)),
)
if (!LIVE) {
  console.log('SKIP  live checks (pass --live to enable)')
} else if (!hasKey) {
  console.log('SKIP  live checks (no API key found on this machine)')
} else {
  await withClient({ ...process.env }, async (c) => {
    const l = await c.listTools({}, { timeout: 45000 })
    check('live: tools/list from official LCSC MCP', l.tools.length >= 13, `${l.tools.length} tools`)
    const r = await c.callTool(
      { name: 'search_components', arguments: { keyword: 'STM32F103C8T6', page_no: 1, page_size: 2 } },
      undefined,
      { timeout: 90000 },
    )
    const txt = textOf(r)
    check('live: search_components returns data', !r.isError && /C\d{4,}/.test(txt), txt.slice(0, 120).replace(/\s+/g, ' '))
    check('live: result mentions STM32F103C8T6', /STM32F103C8T6/i.test(txt))
  })
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed')
process.exit(failed ? 1 : 0)
