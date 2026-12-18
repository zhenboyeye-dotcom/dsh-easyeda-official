#!/usr/bin/env node
// dsh-easyeda-official — LCSC official MCP stdio bridge (v0.3.0).
//
// DSH connects to this stdio server; it proxies tools/list & tools/call to the
// official LCSC MCP endpoint (https://agent.szlcsc.com/mcp) using a Bearer API
// key that is read at call time from local storage (see KEY_LOCATIONS below).
//
// Design goals:
//  - Turnkey on a new machine: tools are always listed (bundled schema fallback
//    in lcsc-tools.json), so the agent can guide the user to add an API key.
//  - Key added later takes effect on the next call — no DSH restart needed.
//  - The API key is never printed, logged, or included in error text.
//  - Missing/invalid key returns actionable guidance as an MCP tool error instead
//    of crashing the server (failOnStartupError can stay false).
//
// Environment:
//  LCSC_API_KEY        API key value (takes precedence)
//  LCSC_API_KEY_FILE   path to a file containing the API key
//  LCSC_MCP_URL        override endpoint (default https://agent.szlcsc.com/mcp)
//  LCSC_MCP_TIMEOUT_MS per-call timeout in ms (default 90000)
//  LCSC_BRIDGE_OFFLINE=1  never contact the remote endpoint (tests)

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'

const VERSION = '0.3.0'
const ENDPOINT = process.env.LCSC_MCP_URL || 'https://agent.szlcsc.com/mcp'
const TIMEOUT_MS = Number(process.env.LCSC_MCP_TIMEOUT_MS || 90000)
const OFFLINE = process.env.LCSC_BRIDGE_OFFLINE === '1'
const KEY_PAGE = 'https://www.szlcsc.com/lc_agent.html'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const STATIC_TOOLS_FILE = path.join(HERE, 'lcsc-tools.json')

function staticTools() {
  try {
    const t = JSON.parse(fs.readFileSync(STATIC_TOOLS_FILE, 'utf8'))
    return Array.isArray(t) ? t : []
  } catch {
    return []
  }
}

// Key storage locations, checked in order. The first non-empty value wins.
// 1) env LCSC_API_KEY
// 2) env LCSC_API_KEY_FILE
// 3) ~/.agents/skills/lcsc-agent/.credentials/lcsc_apikey  (official lcsc-agent skill location)
// 4) ~/.dsh/secrets/lcsc-api-key
// 5) ~/.lcsc/api-key
export function keyLocations() {
  const home = os.homedir()
  const list = []
  if (process.env.LCSC_API_KEY_FILE) list.push({ label: 'env LCSC_API_KEY_FILE', file: process.env.LCSC_API_KEY_FILE })
  list.push({ label: path.join(home, '.agents', 'skills', 'lcsc-agent', '.credentials', 'lcsc_apikey'), file: path.join(home, '.agents', 'skills', 'lcsc-agent', '.credentials', 'lcsc_apikey') })
  list.push({ label: path.join(home, '.dsh', 'secrets', 'lcsc-api-key'), file: path.join(home, '.dsh', 'secrets', 'lcsc-api-key') })
  list.push({ label: path.join(home, '.lcsc', 'api-key'), file: path.join(home, '.lcsc', 'api-key') })
  return list
}

export function readKey() {
  const env = String(process.env.LCSC_API_KEY || '').trim()
  if (env) return { key: env, source: '环境变量 LCSC_API_KEY' }
  for (const loc of keyLocations()) {
    try {
      const raw = fs.readFileSync(loc.file, 'utf8').replace(/^\uFEFF/, '')
      const key = (raw.split(/\r?\n/).map((s) => s.trim()).find(Boolean)) || ''
      if (key) return { key, source: loc.label }
    } catch { /* not present */ }
  }
  return null
}

export function keyGuidance() {
  const home = os.homedir()
  const p1 = path.join(home, '.agents', 'skills', 'lcsc-agent', '.credentials', 'lcsc_apikey')
  const p2 = path.join(home, '.dsh', 'secrets', 'lcsc-api-key')
  return [
    '未配置立创商城（LCSC）API Key，官方商城 MCP 工具暂时不可用。',
    '',
    '获取方法：打开 ' + KEY_PAGE + '（立创商城 AI 助手页面），登录后生成并复制 API Key。',
    '保存位置（任选其一，按顺序读取；单行文本即可）：',
    '  1. ' + p1,
    '  2. ' + p2,
    '  3. 环境变量 LCSC_API_KEY（需重启 DSH）',
    '',
    '把 Key 写入文件后无需重启 DSH，直接重试本工具即可。',
    '安全要求：不要在对话、日志、提交或代码里回显/粘贴 Key 的完整内容或片段；由用户提供时，代理应直接写入文件并只回复"已保存"类确认。',
    '',
    '如果暂时无法配置：可降级使用 mcp__easyeda__lcsc_search / lcsc_part / lcsc_alternatives / lcsc_bom_quote（免 Key 的公开接口；国际源降级时价格为 USD×汇率估算，务必标注 estimatedCny）。',
  ].join('\n')
}

function explainError(e) {
  const msg = String((e && e.message) || e || 'unknown error')
  const code = e && e.code
  if (code === 'NO_API_KEY') return keyGuidance()
  if (/\b(401|403)\b|unauthorized|forbidden|invalid.*token|token.*invalid/i.test(msg)) {
    return [
      '立创商城 API Key 无效或已失效（HTTP 401/403）。',
      '请到 ' + KEY_PAGE + ' 重新生成 API Key，并覆盖保存到本地凭据文件（位置见 lcsc-sourcing skill，或重新调用本工具查看引导）。',
      '不要把 Key 回显到对话/日志。更新文件后直接重试，无需重启。',
      '',
      '原始错误摘要：' + msg.slice(0, 300),
    ].join('\n')
  }
  return [
    '调用立创商城官方 MCP 失败：' + msg.slice(0, 500),
    '',
    '排查：① 网络能否访问 ' + ENDPOINT + '；② Key 是否有效（见 ' + KEY_PAGE + '）；③ 稍后重试。',
    '降级：可用 mcp__easyeda__lcsc_search / lcsc_part / lcsc_alternatives / lcsc_bom_quote（免 Key 公开接口，估算价格需标注）。',
  ].join('\n')
}

async function withRemote(fn) {
  if (OFFLINE) {
    const err = new Error('offline')
    err.code = 'OFFLINE'
    throw err
  }
  const k = readKey()
  if (!k) {
    const err = new Error('no API key')
    err.code = 'NO_API_KEY'
    throw err
  }
  const client = new Client({ name: 'dsh-lcsc-bridge', version: VERSION })
  const transport = new StreamableHTTPClientTransport(new URL(ENDPOINT), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${k.key}`,
        'MCP-Protocol-Version': '2025-06-18',
      },
    },
  })
  try {
    await client.connect(transport)
    return await fn(client)
  } finally {
    try { await client.close() } catch { /* ignore */ }
  }
}

const server = new Server(
  { name: 'dsh-lcsc-bridge', version: VERSION },
  { capabilities: { tools: {} } },
)

server.setRequestHandler(ListToolsRequestSchema, async () => {
  try {
    const tools = await withRemote(async (client) => {
      const r = await client.listTools({}, { timeout: 30000 })
      return r && Array.isArray(r.tools) ? r.tools : []
    })
    if (tools.length) return { tools }
  } catch { /* fall back to bundled schema */ }
  return { tools: staticTools() }
})

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const name = req.params && req.params.name
  const args = (req.params && req.params.arguments) || {}
  try {
    const result = await withRemote(async (client) => {
      return await client.callTool({ name, arguments: args }, undefined, { timeout: TIMEOUT_MS })
    })
    return result
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: explainError(e) }] }
  }
})

const transport = new StdioServerTransport()
await server.connect(transport)
