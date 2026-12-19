# dsh-easyeda-official

借助嘉立创EDA专业版 / EasyEDA Pro 桌面客户端自带的官方 CLI（`lceda-pro` / `easyeda-pro`），让 AI agent 能在真实工程里完成原理图 → PCB 布局 → 布线 → 检查 → 导出 → 下单包的全链路操作。

提供两个标准 stdio MCP server，加上一套配套 Skill（工作流门禁、布局/布线/评审/选型规则）：

- **`easyeda`**（19 个工具）：会话与编辑器 API 调用、原生 DRC、制造文件导出、BOM 询价、几何质量门 `easyeda_pcb_metrics`、阶段状态机 `easyeda_pcb_stage`、下单包 `easyeda_order_pack`。
- **`lcsc`**（14 个工具）：立创商城官方 MCP 代理（需 API Key），与免 Key 的公开查料工具（`lcsc_*`）互为降级。

## 安装

### dsh（DeepSeek Harness）

本仓库附带 `cordis.patch.yml`，可作为一个 dsh bundle 安装：

```powershell
npm pack                       # 生成 dsh-easyeda-official-0.6.2.tgz（仅 files 白名单内文件）
dsh plugin --profile desktop add -w <path-to-dsh-easyeda-official-0.6.2.tgz>
```

### 其他 MCP 宿主（Claude Code / WorkBuddy / Codex / Cursor 等）

在宿主的 MCP 配置里加两个 stdio server，name 用 `easyeda` 与 `lcsc`：

```json
{
  "mcpServers": {
    "easyeda": {
      "type": "stdio",
      "command": "node",
      "args": ["<repo>/mcp/server.mjs"]
    },
    "lcsc": {
      "type": "stdio",
      "command": "node",
      "args": ["<repo>/mcp/lcsc-bridge.mjs"]
    }
  }
}
```

依赖 `@modelcontextprotocol/sdk`（`package.json` 已声明）。若宿主不自动安装依赖，在仓库目录执行 `npm install --omit=dev`。

Skill 目录 `skill/` 按宿主约定挂载即可（例如放到 `~/.claude/skills/`、`~/.workbuddy/skills/`，或做软链接）；技能文本里的工具名前缀按宿主实际暴露的名字理解（如 `mcp__easyeda__`、`mcp__easyeda-mcp__`）。

### 前置条件

- 本机安装并运行嘉立创EDA专业版 / EasyEDA Pro 桌面客户端（`easyeda_health` 可自检）。
- 立创商城工具首次使用按引导到 <https://www.szlcsc.com/lc_agent.html> 生成 API Key，按提示写入本地凭据文件即可；Key 只存本机、不回显、不入库。

## 工具一览（serverName: `easyeda`）

| 工具 | 用途 |
| --- | --- |
| `easyeda_health` | 探测官方 CLI、版本、`doctor`、运行模式、会话列表；**开工先调用** |
| `easyeda_sessions` | 列出编辑器会话（含 origin、状态、工程路径） |
| `easyeda_open` | 打开工程或空白编辑器（`--path` / `--headless`） |
| `easyeda_close` | 关闭会话（默认 `--destroy`；拒绝未经确认关闭用户会话） |
| `easyeda_invoke` | 在会话中执行编辑器 JS（`code` / `codeFile`、`args`、`fn`、`timeoutMs`）；stage ≥ ROUTE 时写操作走写前门禁 |
| `easyeda_doc` | 渐进查询 `doc api` / `doc format`（必须带 `search` 或 `className`） |
| `easyeda_functions` | 列出扩展索引 |
| `easyeda_format_validate` | 校验 eprj3 源文件 |
| `easyeda_help` | 查询当前版本子命令帮助 |
| `easyeda_drc` | 原生 DRC：`{target:"pcb"\|"sch", sessionId?, uuid?, maxViolations?}` |
| `easyeda_export` | 导出 Gerber / BOM / 坐标并落盘（kinds 含 `gerber`/`pickplace` 时过出口门禁） |
| `easyeda_bom_quote` | 从工程 BOM（或 `items`）解析料号并询价 |
| `lcsc_search` / `lcsc_part` / `lcsc_bom_quote` / `lcsc_alternatives` | 立创商城免 Key 公开查料、询价、替代料（国际源降级时 `estimatedCny:true`） |
| `easyeda_pcb_metrics` | **PCB 几何质量门**：25 项硬门 + 3 条 advisory + DFM 工艺档位 + `mechanical.json` 机械约束；返回 `geomHash` |
| `easyeda_pcb_stage` | **阶段状态机 + 写前门禁**：`get` / `set` / `reset`，状态存 `~/.easyeda-gate/<sha1(工程路径)[:16]>.json` |
| `easyeda_order_pack` | **下单包**：过出口门禁后导出三件套 + BOM/坐标位号交叉核对 + `ORDER.md` |

`easyeda_pcb_metrics` 的 25 项硬门：`rightAngles90`、`otherAngles`、`arbitraryDiagonals`、`shortSegments`、`totalSegments`、`totalVias`、`viasPerNetMax`、`viaInPadDiffNet`、`gndPourTopBottom`、`stitchingVias`、`componentOverlap`、`componentOutOfBoard`、`bodyOverlap`、`bodyOutOfBoard`、`silkOverlapPad`、`labelOverlapPad`、`labelOverlapBody`、`labelOutOfBoard`、`dfmLayers`、`dfmTrackWidthMinMil`、`dfmViaDrillMinMil`、`dfmViaPadMinMil`、`dfmAnnularRingMinMil`、`dfmCopperToEdgeMinMil`、`mechanicalConflicts`。advisory（不阻断）：`labelOnOwnPad`、`labelOverlapLabel`、`labelInKeepout`。

### 阶段与门禁（核心工作流）

```
PLAN → SCHEMATIC → LAYOUT → ROUTE → POUR → REVIEW → EXPORT → ORDER
```

- 阶段组：`layout`（器件/整件 bbox 重叠出框、丝印/位号、mechanicalConflicts）、`route`（角度/碎段/段数/过孔/DFM）、`final`（双面 GND 覆铜 + 缝合孔）。
- `easyeda_pcb_stage({action:"set",stage:"ROUTE"})` 起会先重跑 metrics，组未过返回 `STAGE_BLOCKED` 且不改状态。
- stage ≥ ROUTE 后，`easyeda_invoke` 的写操作在写入前校验现场几何 hash 与检查点一致（不一致自动重跑 metrics），组未过直接 `blocked:true, blockedBy:"easyeda_pcb_stage"`；只读调用放行。
- `easyeda_export`（gerber/pickplace）与 `easyeda_order_pack` 强制 metrics `passed:true` 才落盘。
- 红线：能从 `mechanical.json` / 网表严格推导的才做硬门，启发式只报 advisory。

### 原理图阶段门禁（0.6.1 起，0.6.2 增补）

- 进入/重画原理图前，先读 canonical `lceda-sch-rules`、`schematic-design` 与 `LESSONS §1`；先交逐页 **2–4 个分区框**（坐标/标题/说明）+ **每框器件归属表**（位号 → 服务芯片/引脚 → PCB 贴放）+ 从左到右的信号流，用户/设计冻结后才放第一颗器件。
- 禁止先写全脚扇出脚本再套框；禁止把整颗 MCU 的所有脚排成等高长清单（`SCH-WR-05` 会告警）。
- 每页收口三项同时满足：`python skill/lceda-sch-rules/scripts/check_sch_rules.py <工程或.esch2> --json` 的 `errors=0`（WARN 需逐条处理/说明）、原生 ERC/DRC `passed:true`、截图人工目检（`lceda-sch-rules/references/VISUAL-REVIEW-CHECKLIST.md`）。
- 0.6.1 checker 新增：可见 wire NET 名去重告警（修 3× 重复/隐藏标签误报）、标题/说明框 ERROR SCH-BX-10、悬空 net symbol ERROR SCH-NF-09、符号朝向 ERROR SCH-NF-10（SYMBOL POLY 几何回看：GND 宽杠应朝外、NetPort 箭头应背离入线；见 SCH-AP-11）、整颗 IC 全脚直连启发式 WARN SCH-WR-05、`--json` / `--skip` / 多路径 / UTF-8 输出。
- 0.6.1 评审补充：`SCH-NF-08` 仍指电源/地复用合并（悬空网络符号更正为 `SCH-NF-09`）；新增 `SCH-NF-10`、`SCH-AP-11` 与审图清单 A13 网络符号朝向；`test/check_sch_rules.test.py` 含 GND/NetPort 朝向回归用例。
- 0.6.2 人类画法硬门：同框内共享同一对网络的 ≥2 个二脚件必须共轨直连（共享电源/地母线、T 节点分接，不能每件各自挂一对端口/地符；ERROR `SCH-WR-11` / `SCH-AP-12`）；新增可见文字重叠几何检查（Designator/Name、可见 wire NET 名、TEXT 注释；宽度估算 ×0.82；ERROR `SCH-LB-11` / `SCH-AP-13`）；checker 单测增至 14 项。

### 立创商城官方 MCP（serverName: `lcsc`，14 个工具，需 API Key）

`mcp/lcsc-bridge.mjs` 以 stdio 代理到官方端点 `https://agent.szlcsc.com/mcp`（`Authorization: Bearer <key>`）。工具：`search_components`、`get_component_detail`、`get_component_details_list`、`find_alternatives`、`get_datasheet_info`、`create_bom` → `get_bom_progress` → `get_bom_page_url`、`match_components`、`convert_product_code`、`get_more_channels`、`search_channel_products`、`get_spot_pre_order_url`、`refresh_permission`。

API Key 按序读取（单行文本）：

1. `~/.agents/skills/lcsc-agent/.credentials/lcsc_apikey`
2. `~/.dsh/secrets/lcsc-api-key`
3. 环境变量 `LCSC_API_KEY`（或 `LCSC_API_KEY_FILE` 指向文件）

键写入后每次调用重新读取，无需重启；未配置时工具仍列出，首次调用返回引导。无 Key / 失败时可降级免 Key 的 `lcsc_*` 公开接口。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `EASYEDA_CLI` | 官方 CLI 可执行文件路径（缺省自动在 PATH 与常见安装目录查找 `lceda-pro` / `easyeda-pro`） |
| `EASYEDA_SESSION_ID` | 工程级工具未显式传 `sessionId` 时的默认会话 |
| `EASYEDA_ALLOW_SHARED_PROJECT` | 设为 `1` 绕过同工程多 alive 会话的 `MULTI_SESSION` 拦截 |
| `EASYEDA_MECHANICAL_FILE` | `mechanical.json` 默认路径（也可放工程目录/上级目录自动发现） |
| `EASYEDA_EXPORT_DIR` | `easyeda_export` / `easyeda_bom_quote` 默认落盘目录 |
| `LCSC_API_KEY` / `LCSC_API_KEY_FILE` | 立创商城官方 MCP 的 API Key |
| `LCSC_MCP_URL` / `LCSC_MCP_TIMEOUT_MS` / `LCSC_BRIDGE_OFFLINE` | 端点覆盖、超时、离线 schema 回退 |

## 目录

| 路径 | 说明 |
| --- | --- |
| `mcp/server.mjs` | `easyeda` MCP server（19 个工具） |
| `mcp/lcsc.mjs`、`mcp/lcsc-bridge.mjs`、`mcp/lcsc-tools.json` | 立创商城公开客户端与官方 MCP 桥接 |
| `mcp/process-profiles.json` | DFM 工艺档位（jlc-2layer / jlc-2layer-2oz / jlc-4layer） |
| `skill/` | 24 个配套 Skill（总入口 `easyeda-official`，流程 `eda-fullflow`，布局 `pcb-layout` 等） |
| `cordis.patch.yml`、`index.js` | dsh bundle 声明 |
| `test/` | 冒烟测试（不随 npm 包发布） |

## 冒烟测试

```bash
node test/mcp-smoke.mjs                      # 工具清单 19 项 + easyeda_health + 线上 lcsc_search
node test/mcp-smoke.mjs --full               # 追加 lcsc_part / lcsc_alternatives / lcsc_bom_quote
node test/mcp-smoke.mjs --full --session <编辑器会话ID> --out <导出目录>
node test/lcsc-bridge.test.mjs               # 桥接无 Key 场景
node test/lcsc-bridge.test.mjs --live        # 追加远程 tools/list 与 search_components 实测
python test/check_sch_rules.test.py           # 0.6.2 原理图门禁 checker 单元/回归（14 项，先 py_compile）
```

## 已知限制

- **LCSC 数据源**：价格/库存为查询时点快照，以商城页面为准；国际源降级时 `estimatedCny:true` 必须标注估算。
- **采购门禁**：无货/停售须停下问客户（立创替代 + 淘宝候选）是 Skill 约束，工具本身不阻断。
- **DRC 语义**：`state==="passed"` 且计数为 0 才算通过；INCOMPLETE 视为不通过。`easyeda_drc` 通过不能替代 `easyeda_pcb_metrics`。
- **导出**：同名文件会被覆盖，`gerber/` 子目录每次重建；导出不保存工程。
- **会话安全**：不关闭未经确认的用户会话；单工程多 alive 会话会报 `MULTI_SESSION` 拒绝写。

## 许可

MIT。工作流门禁的表述参考并改编自 `zhoushoujianwork/easyeda-agent`（MIT），详见 `NOTICE`。版本记录见 `CHANGELOG.md`。
