---
name: easyeda-official
description: "通过 dsh 的 easyeda MCP 工具调用嘉立创EDA专业版（EasyEDA Pro）桌面客户端内置官方 CLI：会话管理、invoke 编辑器 API、渐进查询 doc、格式校验、原生 DRC、制造文件导出与 BOM 报价；立创商城官方 MCP（mcp__lcsc__*，需 API key，首次自动引导用户输入并本地保存）与免 key 公开接口（lcsc_*）双通道；含选型/采购门禁：优先立创有货且热门器件，无货/停售须停下向客户提问并给淘宝替代，确认后才继续。按工作流门禁完成原理图/PCB 的检查、保存、重载回读与 DRC，并路由到内置原理图/PCB/电源/评审/调试/固件子 skill。0.6.1 起原理图先交逐页分区框+器件归属表再放件，每页必须过 check_sch_rules.py、原生 ERC/DRC 与截图目检三项门；0.6.2 新增并联同网二脚件共轨直连（SCH-WR-11）与可见文字重叠（SCH-LB-11）硬检。适用于真实工程端到端设计与已有工程操作。触发词：嘉立创EDA、EasyEDA Pro、lceda-pro、原理图设计、PCB 布局布线、DRC、ERC、Gerber、BOM、立创商城、LCSC 选型、硬件工程。"
license: MIT
metadata:
  author: dsh-easyeda-official
  version: "0.2.0"
  derived-from: "workflow gates adapted from zhoushoujianwork/easyeda-agent (MIT)"
---

# EasyEDA Official CLI Agent

用官方 `lceda-pro` / `easyeda-pro` 桌面客户端内置 CLI（经 `mcp__easyeda__easyeda_*` 工具）操作编辑器。
不使用第三方 `easyeda` CLI、daemon 或连接器扩展。命令参数和 API 以当前安装版本为准。

本 skill 是插件内的**工程操作与门禁总入口**：它负责「怎么安全地在真实工程里做、做完怎么证明」；领域方法、评审与离线构建由下方子 skill 提供。
完整项目从需求到调试的路由见 `eda-fullflow`；单看工程操作继续读本文。

## 工具表

MCP `serverName=easyeda`，工具在 DSH 中暴露为 `mcp__easyeda__<name>`；下表省略统一前缀 `mcp__easyeda__`。

### 编辑器 / 工程（官方 CLI 封装）

| 工具 | 用途 | 关键参数 / 返回 |
| --- | --- | --- |
| `easyeda_health` | 探测官方 CLI、路径、版本、`doctor`、运行模式与会话；**开工先调用** | 无参；返回 CLI 状态与会话列表 |
| `easyeda_sessions` | 列出编辑器会话 | 注意 `origin`: `cli`（自己开的）/ `user`（用户的） |
| `easyeda_open` | 打开工程（`.eprj/.eprj2/.eprj3/.elib`，绝对路径）或空白编辑器 | `path?`、`headless?`；返回会话 ID |
| `easyeda_close` | 关闭会话；CLI 会话默认 `--destroy`；用户会话默认拒绝 | `sessionId`、`destroy?`、`confirmUserSession?`（须先获用户确认） |
| `easyeda_invoke` | 在会话中执行编辑器 JS（async 函数体，`__CLI__.args` 读参） | `sessionId`、`code`/`codeFile`、`args?`、`fn?`、`timeoutMs?`；外层 `ok` 不代表操作成功 |
| `easyeda_doc` | 渐进查询 API 参考（`mode=api`）或设计文件格式（`mode=format`） | `search` → `className` → `methodName`；不可无过滤转储命名空间 |
| `easyeda_functions` | 列出会话已知扩展索引（命令空间） | `sessionId` |
| `easyeda_format_validate` | 校验 eprj3 源文本文件（`.esch2`/`.epcb2` 等）：结构、JSON、文档头、必填字段、交叉引用 | `file`、`lenient?`、`noSchema?`、`maxProblems?`、`failOnProblem?` |
| `easyeda_help` | 查询当前安装版本 CLI 子命令帮助 | `command?`（如 `["invoke"]`、`["doc","api"]`） |

### 工程级检查、导出与报价

| 工具 | 用途 | 关键参数 / 返回 |
| --- | --- | --- |
| `easyeda_drc` | 当前工程原生 DRC 结构化结果 | `target:"pcb"\|"sch"`、`sessionId?`、`uuid?`、`maxViolations?`；返回 `{ok,target,passed,count,violations}`。PCB 用 `pcb_Drc.checkDetailed()`，SCH 逐页 `sch_Drc.check(true,false,true)` 聚合；`passed` 仅在无 error/fatalError 时为 true |
| `easyeda_export` | 导出制造文件并落盘（不返回文件内容） | `kinds?:["gerber","bom","pickplace"]`、`outDir?`、`sessionId?`、`bomSource?:"auto"\|"pcb"\|"sch"`；返回 `outDir` 与 `files:[{kind,file,bytes}]`；默认目录 `EASYEDA_EXPORT_DIR` 或系统临时目录 `easyeda-export`。**0.6.0 出口门禁**：kinds 含 `gerber` 或 `pickplace` 时先跑 `easyeda_pcb_metrics`，未 `passed:true` 返回 `{ok:false,blocked:true,blockedBy:"easyeda_pcb_metrics",failedGates[]}` 且不落盘（BOM-only 不拦） |
| `easyeda_bom_quote` | 从工程 BOM（或 `items`）解析料号并调立创商城询价 | `sessionId?`、`source?:"auto"\|"pcb"\|"sch"`、`quote?`（false 仅解析 BOM）、`items?:[{productCode,quantity}]`；返回 `{bom,quote,totals,unmatched,warnings}`；BOM 编码 UTF-16LE TSV，Supplier Part 列作 LCSC 料号，无料号行入 `unmatched` |
| `easyeda_pcb_metrics` | **PCB 几何质量门**（只读）：编辑器内直接读 `pcb_PrimitiveLine/Via/Component/Pad/Attribute/Pour` 计算，不依赖只认 V3 的 `epru_reader.py` | `sessionId?`、`pcbUuid?`、`process?`（`jlc-2layer` 默认 / `jlc-2layer-2oz` / `jlc-4layer`）、`mechanical?` 或 `mechanicalFile?`（缺省自动在工程目录/上级目录找 `mechanical.json`）、`limits?`；返回 `{ok,passed,failed[],gates[],advisories[],geomHash,metrics,dfm,perNet,mechanical}`。默认 25 项硬门：90° 拐角=0、非 45° 角=0、任意斜线=0、<0.5mm 碎段=0、段数≤800、过孔≤40、单网≤2、异网 via-in-pad=0、顶+底覆铜、GND 过孔（缝合孔）≥15、器件重叠=0、出框=0、**整件 bbox 重叠/出框 `bodyOverlap`/`bodyOutOfBoard`=0、丝印压别家焊盘 `silkOverlapPad`=0、位号压别家焊盘 `labelOverlapPad`=0、位号压别家本体 `labelOverlapBody`=0、位号出框 `labelOutOfBoard`=0**；DFM：线宽/孔径/焊盘/环宽/铜到边下限；mechanical：keepouts（tracks/vias/components，可 `except`；器件判定用整件 bbox）、requiredOutside（整件 bbox 在禁布区外 + 中心距板边 `edgeMarginMil`）、`expected:[{d,x,y,tol}]` 期望坐标、`allowOverhang`。`advisories` 不阻断：`labelOnOwnPad`（位号压自己焊盘）/`labelOverlapLabel`/`labelInKeepout`。**DRC passed 不能替代本门** |
| `easyeda_pcb_stage` | **阶段状态机 + 写前门禁**（0.6.0）：`get` / `set` / `reset`，状态存 `~/.easyeda-gate/<sha1(工程路径)[:16]>.json` | `action?:"get"\|"set"\|"reset"`、`stage?:PLAN\|SCHEMATIC\|LAYOUT\|ROUTE\|POUR\|REVIEW\|EXPORT\|ORDER`、`process?`、`note?`、`verify?`。`set` 前进到 ROUTE 及以后先重跑 metrics，门禁组未过返回 `{ok:false,code:"STAGE_BLOCKED",missingGroups,failedGates}` 且不改状态；`get` 返回阶段、检查点、`writeGateActive`、`next`、history，`verify:true` 现算现场 hash 对照。stage ≥ ROUTE 时 `easyeda_invoke` 写操作（create/modify/delete/save/set* 等）被强制校验：几何 hash 与检查点不一致自动重跑 metrics，组未过则 `{ok:false,blocked:true,blockedBy:"easyeda_pcb_stage",code:"GATE_BLOCKED"}`；只读 invoke 放行。组定义：ROUTE=layout 组；POUR=layout+route；REVIEW/EXPORT/ORDER=layout+route+final |
| `easyeda_order_pack` | 下单包：导出三件套 + BOM/坐标交叉核对 + `ORDER.md` | `sessionId?`、`outDir?`、`bomSource?`、`process?`、`board?:{layers,thicknessMm,copperOz,solderMask,silkscreen,surfaceFinish,qty,assembly}`；返回 `{ok,outDir,orderFile,spec,board,files,bom,cpl,crossCheck,warnings}`。**先过出口门禁**：metrics 未 `passed:true` 返回 `blocked:true` 不落盘。只到"文件 + 参数"为止——登录/上传/计价/支付无 API，必须人工 |

### 立创商城官方 MCP（serverName `lcsc`，需 API key，插件内置）

`mcp__lcsc__*` 由插件自带的 stdio 桥接器 `mcp/lcsc-bridge.mjs` 代理到立创商城官方端点 `https://agent.szlcsc.com/mcp`。它是**权威数据源**：库存状态（有货/无货/充足）、阶梯价（人民币）、起订量、替代料、BOM 配单、规格书、其他渠道。

常用工具（完整清单与参数以 `tools/list` 的 inputSchema 为准）：`search_components`（关键词/型号/C 编号搜索）、`get_component_detail`（详情、阶梯价、库存、参数、手册）、`get_component_details_list`（批量详情）、`find_alternatives`（替代料）、`get_datasheet_info`（规格书）、`create_bom` / `get_bom_progress` / `get_bom_page_url`（官方配单与报价）、`match_components`（型号码匹配）、`get_more_channels` / `search_channel_products`（海外/其他渠道）、`get_spot_pre_order_url`（现货下单链接）、`convert_product_code`（编号↔ID）。

**API Key 引导**（首次使用或 Key 失效时）：不手改 DSH 配置、不重启。让用户到 <https://www.szlcsc.com/lc_agent.html> 获取 Key，发到对话或写入 `~/.agents/skills/lcsc-agent/.credentials/lcsc_apikey` 或 `~/.dsh/secrets/lcsc-api-key`（或设 `LCSC_API_KEY` 环境变量）。收到用户贴出的 Key 后**只写文件不回显**，立即用 `search_components` 验证。未配置时 `mcp__lcsc__*` 仍会列出，调用会返回引导文案。完整规则与话术见 `lcsc-sourcing`。

### 立创商城选型与成本（免 API key 降级通道）

| 工具 | 用途 | 关键参数 / 返回 |
| --- | --- | --- |
| `lcsc_search` | 按型号/器件名/参数搜索 LCSC 料号 | `query`、`limit?`（1–20，默认 8）、`page?`、`inStockOnly?`（默认 true）；返回料号、品牌、封装、库存、起订量、参考价、手册/商品链接；国内源受限时降级国际源并标注 `source/currency` |
| `lcsc_part` | 单个 LCSC 料号详情 | `productCode`（如 `C8734`）；含阶梯价、参数表、手册链接 |
| `lcsc_bom_quote` | 按料号清单批量询价 | `items:[{productCode,quantity}]`；返回逐料号单价/小计/库存是否充足、总价与缺料汇总；要直接从工程 BOM 询价用 `easyeda_bom_quote` |
| `lcsc_alternatives` | 查找替代料 | `productCode`、`limit?`（1–15，默认 5）；候选料需再核对规格书与封装 |

> 本机**没有** KiCad CLI；工程证据优先走 `mcp__easyeda__*`（官方 CLI），器件数据优先走 `mcp__lcsc__*`（官方商城 MCP，需 API Key），免 Key 的 `lcsc_*` 仅作降级。降级时若 `estimatedCny:true`，必须标注“估算”，不可当官方价。

## 子 skill 路由表

按任务加载对应子 skill；可同时加载多个。路由原则：**工程操作与门禁以本 skill 为准**，领域方法论、评审清单与离线文件构建由子 skill 提供；子 skill 与本 skill 的门禁冲突时，以本 skill 和现场 API 实测为准。

| 场景 | 加载 skill | 何时用 / 说明 |
| --- | --- | --- |
| 端到端项目总路由 | `eda-fullflow` | 从需求/电源树 → 分页原理图 → 选型成本 → PCB → 评审 → 调试/固件，按阶段给工具、产物、验收判据 |
| **选型/采购/缺货处置/API Key 引导** | `lcsc-sourcing` | **选型与采购门禁**：立创有货且热门优先；官方 `mcp__lcsc__*` 使用与 Key 引导；无货/停售/买不到必须停下问客户并给淘宝替代，确认后才继续 |
| 立创商城官方业务规则 | `lcsc-agent` | 需要官方任务卡模板（查询/替代/规格书问答/BOM 配单/渠道/下单链接/编号转换）与官方返回字段口径时加载；工具经 `mcp__lcsc__*` 调用 |
| 需求/方案/电源树/接口预算 | `hardware-architecture` | 进入具体原理图前三思：需求→可验证指标、系统框图、电源树、关键器件初选、BOM 成本与风险 |
| 原理图设计/计算/逐脚审查 | `schematic-design` | 分功能页、外围器件值计算、引脚/网络/NC、原理图 ERC/DRC 前的网表与封装检查 |
| 原理图制图规范 | `lceda-sch-rules` | 多页组织、A4 标题栏、模块分区框、网络端口/地符号、走线与标注规范、`.esch2` 检查清单 |
| 离线 `.eprj3` 构建/批量改写 | `easyeda-eprj3` | 从库解析、精确几何/网表生成到验证；配 `easyeda-format` 与 `easyeda_format_validate` |
| 设计文件格式/schema/校验 | `easyeda-format` | 生成/修改 EasyEDA 文档源格式前的类型索引、图元字段、Schema、示例与 `validate.js`/`validate-source.js` |
| 工程访问路线与验收证据 | `easyeda-project` | 选择 V4 本地文件/GUI/旧路线、定义验收证据与质量门禁；V4 实操读其 `references/v4-local-workflow.md` |
| 直接命令行驱动编辑器 | `easyeda-cli` | 需要 `lceda-pro` 子命令细节/脚本批处理（`open`/`invoke`/`doc`/`export`）时；与 MCP 同一套官方 CLI |
| 编辑器 API 词典/扩展开发 | `easyeda-api` | 查 `eda.*` 类方法/枚举/接口、扩展开发与 API 层排障（本插件用 `mcp__easyeda__easyeda_doc` 渐进查询） |
| PCB 布局布线/层叠/铺铜/审板 | `lceda-layout-skill` + `pcb-layout` | 前者为嘉立创 EDA 工程级绘板/审板（Phase 0-4 门禁、原生 DRC 闭环、工艺防呆）；后者为通用布局/布线/热/EMC/DFM 方法论 |
| 器件选型、手册核对与替代 | `datasheet-and-alternate-analyzer` | 手册参数表、引脚/电气裕量、替代条件核对；配合 `lcsc_search/lcsc_part/lcsc_alternatives` |
| BOM 审查与成本 | `bom-reviewer` | 位号/数量/DNP/封装/料号核对，阶梯价与库存；配合 `easyeda_export`/`easyeda_bom_quote`/`lcsc_*` |
| 原理图评审 | `schematic-reviewer` | 按页/位号/引脚审查供电、复位、启动、接口；配合 `easyeda_invoke` 取网表与 `easyeda_drc(target:"sch")` |
| 嵌入式硬件评审 | `embedded-hardware-reviewer` | MCU/MPU 最小系统、复位/时钟/启动配置、下载调试接口、外设/电平/保护与量产测试入口 |
| 电源专项评审 | `power-electronics-reviewer` | AC/DC、DC/DC、LDO、电源树、功率器件、磁件、环路、纹波/瞬态/热/EMI 与功率布局 |
| 投板前综合评审 | `pcb-implementation-reviewer` | 原理图/PCB/叠层/阻抗/回流/DFM/DFA/BOM/测试点/量产资料，按 Blocker/Major/Minor/Question 输出 |
| 调试与固件架构 | `embedded-skill` → `embedded-debug-agent-matrix` | 前者做板级约束/引脚心智模型/代码架构；后者做固件-硬件联合调试与故障闭环 |
| 日志/波形证据分析 | `embedded-log-analyzer`、`oscilloscope-waveform-analyzer` | 多源日志对齐与首处分歧；示波器 CSV/截图计算上升沿、周期、纹波、延迟 |

## 真实工程推荐流程

完整版见 `eda-fullflow`。单工程操作的推荐顺序：

1. **开工核对**：`easyeda_health` → `easyeda_sessions`；确定目标工程/文档；用户会话只读不动。需要新工程时 `easyeda_open`（`headless` 或独立 CLI 会话）。
2. **先看后改**：`easyeda_doc` 查 API/格式，`easyeda_invoke` 读回工程、当前文档、连接与几何基线；记录版本与快照。
3. **方案与分页**：需求/电源树走 `hardware-architecture`；分功能页（如 PWR/MCU/IO）与网络命名走 `schematic-design` + `lceda-sch-rules`；离线批量生成走 `easyeda-eprj3` + `easyeda-format`。
4. **原理图阶段硬门（0.6.1，先图后件）**：进入原理图绘制或重画前，必须在本会话实际加载 `lceda-sch-rules`、`schematic-design` 并读 `references/LESSONS.md` §1（不要凭记忆或旧拷贝）；先交逐页计划——**2–4 个分区框（坐标、标题、框底说明）+ 每框器件归属表（位号 → 服务芯片/引脚 → PCB 贴放）+ 从左到右的信号流**，经用户/设计冻结后才放第一颗器件。禁止先写全脚扇出脚本再套框；禁止把整颗 MCU 的引脚不分功能排成一列等高扇出清单（SCH-WR-05 仅限同功能总线或局部高密接口）。每页收口必须同时过三项：`python skill/lceda-sch-rules/scripts/check_sch_rules.py <该页.esch2>` 0 ERROR、原生 ERC/DRC `passed:true`、截图人工目检（`lceda-sch-rules` §8.2 审图清单，含网络符号朝向：GND 最宽横杠靠锚点、NetPort 箭头背离入线；SCH-NF-10/SCH-AP-11）。缺一不算完成。若 `tools.skill` 加载的是 `~/.agents/skills` 旧拷贝（与插件 `skill/` 内容 hash 不一致），以插件 canonical 文件为准并明确报告，不要静默照旧执行。0.6.2 增补：同框同网并联二脚件必须共轨直连（一条电源轨/一条地轨、每轨一个网络符号、T 节点分接；不得每件各自挂端口/地符，SCH-WR-11/SCH-AP-12）；可见文字不得相交，checker 以估算 bbox 报 SCH-LB-11/SCH-AP-13。
5. **选型与成本（采购门禁）**：先加载 `lcsc-sourcing`；有 Key 时用官方 `mcp__lcsc__*`（`search_components` → `get_component_detail` / `get_component_details_list` → `find_alternatives` → `create_bom` 配单/报价）；无 Key 时引导用户输入 Key，或降级 `mcp__easyeda__lcsc_*` 并标注估算。**任何料号无货/停售/买不到：停下向用户提问（给立创替代 + 淘宝可购候选），确认后才继续**；不得擅自换料或把无货料写进完成版 BOM。BOM 核对走 `bom-reviewer`。
6. **写入与落盘**：经 `easyeda_invoke` 调用编辑器 API 写入；每次稳定检查点显式保存并拿到 `saved:true`，再重载 fresh readback 对账。
7. **检查与 DRC**：`easyeda_drc({target:"sch"})` / `easyeda_invoke` 检查；原理图另外必须跑 `check_sch_rules.py` 并逐条清理 WARN（不允许只靠 DRC）；PCB 完成布局/走线/铺铜后 `easyeda_drc({target:"pcb"})`；`passed:false` 必须修复或如实报告。
8. **导出与报价**：`easyeda_export` 落盘 Gerber/BOM/坐标；`easyeda_bom_quote` 给出实时 BOM 报价与缺料；结构评审走 `schematic-reviewer` / `pcb-implementation-reviewer` / `power-electronics-reviewer` / `embedded-hardware-reviewer`。
9. **调试与固件交接**：上电/测试点/故障树走 `embedded-debug-agent-matrix`；引脚与代码架构走 `embedded-skill`；日志与波形走 `embedded-log-analyzer` / `oscilloscope-waveform-analyzer`。
10. **收尾**：交付具体结果、证据（版本、会话 UUID、保存回读、DRC 计数、导出文件、报价）与未覆盖项；清理自己创建的会话（`easyeda_close`），不要退出/关闭用户会话。

## 工作循环（门禁）

1. **开工核对**：先 `mcp__easyeda__easyeda_health` 确认 CLI、`doctor` 连接、运行模式和会话；选定目标工程与文档，歧义时向用户确认。不要关闭或中断用户打开的会话（`origin: user`）。
2. **现场发现，不凭记忆**：用 `easyeda_doc` / `easyeda_help` / `easyeda_functions` 核对 API 与命令（`--search` → `--class-name` → `--method-name`），并记录版本；不要无过滤转储整个命名空间。
3. **先查后改（inspect before edit）**：编辑前用 `easyeda_invoke` 读回工程/文档标识、原理图连接或 PCB 几何/规则/DRC 基线，保留原始快照；未知不能当作空或 NC。
4. **先计划后写入**：从新鲜快照生成修改计划，能 dry-run/预览就先检查；只通过编辑器 API 写入，不用 GUI 自动化或 `debug.exec_js` 绕过缺失的设计接口。
5. **invoke 语义**：代码是 async 函数体，返回值按 JSON 回传；业务失败要在代码中 throw（或返回 `ok:false` 并在外层检查）。外层 `ok:true` 只表示代码执行了，不代表操作成功。大段源码用 `codeFile`，避免 Windows 命令行 32KB 限制。
6. **异步屏障**：写入后 await 正确的等待——`SCH_Document.waitForAllDocsConsistent()`、`DMT_EditorControl.waitForDocumentReady(tabId)`、Source 等待 API；不要固定 sleep。`easyeda_invoke` 的 `timeoutMs` 超时不会中断仍在运行的代码。
7. **保存证据**：稳定检查点显式保存，必须得到布尔 `saved:true`；`saved:false`、缺失或其他类型都算失败；外层 `ok:true` 和 autosave 不能替代保存证据。
8. **保存 → 重载 → 回读**：保存后重新加载/打开并 fresh readback，对账身份、逐脚连接、实际几何和规则；部分成功、超时或旧 ID 时先回读，再修源重算。
9. **检查与 DRC**：每次布局/布线写入后，运行原理图/PCB 检查与原生 DRC（优先 `mcp__easyeda__easyeda_drc`：PCB `target:"pcb"`、原理图 `target:"sch"`，或经 `invoke` 调用原生 DRC）并落盘；`pcb drc` 的 `passed:false` 是失败，SCH 的 INFO 不是错误。分别说明 DRC、连接、几何与图面的覆盖范围；导出成功或截图不能替代持久化和验证。
10. **PCB 门禁**：布线前先做布局检查（重叠、短路、出框、间距、机械禁布区），存在包络重叠先移开器件再布线；按机械、回流和器件要求布局。默认由 AI 走线，官方自动布线仅在用户明确要求时使用，**禁止任何自研网格路由器（逐格 A*）**——布线 = 你亲自给出每根网的折线点（直线 + 45°），用 `pcb_PrimitiveLine.create` 落线。布线要增量进行：每轮 save → 读回 → `easyeda_pcb_metrics`，只补未连通网络、只拆点名挡路的网，不整板拆光重来。**收尾双门：`easyeda_pcb_metrics` `passed:true` 且 `easyeda_drc({target:"pcb"})` `passed:true`，两者互不替代**（DRC 只查间距/连通，不查 90° 拐角、碎段、过孔堆积、无铺铜、按键被挡）。
    - **阶段机（0.6.0）**：布局收口后 `easyeda_pcb_stage({action:"set",stage:"LAYOUT"})`；**进布线前必须 `set stage:"ROUTE"`**——它先重跑 metrics，layout 组（器件/整件 bbox 重叠出框、丝印压焊盘、位号压别家焊盘/本体/出框、mechanicalConflicts）未过会返回 `STAGE_BLOCKED`；ROUTE 之后每次 `easyeda_invoke` 写操作都被 `preWriteGate` 校验（现场 hash ≠ 检查点自动重跑 metrics，组未过直接 `blocked:true`）。布线完成 `set stage:"POUR"`（要 layout+route 组过）、铺铜缝合后 `set stage:"REVIEW"`（要 final 组过）。不要绕过：stage ≥ ROUTE 时先修 metrics 再写，或明确 `reset`/回退 stage。
    - **出口门禁（0.6.0）**：`easyeda_export({kinds` 含 gerber/pickplace`})` 与 `easyeda_order_pack` 都会先跑 metrics，未 `passed:true` 返回 `blocked:true` 不落盘——先修 failed 项，不能用 `easyeda_drc` passed 替代。
    - **独立复核（REVIEW 阶段，一次即可）**：metrics passed 且 stage 到 REVIEW 后，开一个不带继承上下文的只读子 agent（`subagent`，给明确 name/description）复核：只给 `easyeda_pcb_metrics` 原始 JSON + `easyeda_drc` 结果 + 一句话板型目标；**不要给它你的修改历史和结论**（那正是盲点）。要求按 `pcb-layout` 实战门禁逐条给 Blocker/Major/Minor，带位号/网名/坐标证据，最后一行 `VERDICT: pass|changes`。返回 changes：改完重跑 metrics，再开新的子 agent 复核；同一版连续两次 changes 就停下问用户。子 agent 的 pass 只作记录，**不替代 metrics / DRC 硬门**。
11. **收尾**：交付具体结果、证据（版本、保存回读、DRC 计数、`easyeda_pcb_metrics` gates、`easyeda_export` 文件列表、`easyeda_bom_quote` 报价与缺料）和未覆盖项；清理自己创建的会话（`easyeda_close`），不要退出/关闭用户会话。
12. **选型与采购门禁**：器件必须**立创商城有货且热门/主流**（自营/基础库/销量/常见参考设计，并留证据或注明“经验判断”）；BOM 每行给立创编号、库存状态、对应数量档单价与查询时间；**无货/停售/不在售/买不到必须停下向客户提问**，给出立创替代与淘宝可购候选（2~3 个，需用户在淘宝核实），客户确认后才继续——不得擅自替换、不得把无货料当完成品、不得编造链接/库存/价格；API Key 只存本地凭据文件、绝不回显。细则见 `lcsc-sourcing`。

13. **原理图阶段硬门与可读性归属（0.6.1，先图后件）**：进入原理图绘制/重画前必须在当前会话加载 `lceda-sch-rules`、`schematic-design` 并读 `references/LESSONS.md` §1；先交逐页计划 = 2–4 个分区框（坐标、标题、框底说明）+ 每框器件归属表（位号 → 服务芯片/引脚 → PCB 贴放）+ 从左到右的信号流，经用户/设计冻结后才放第一颗器件。禁止先写全脚扇出脚本再套框；不得把整颗 MCU 的引脚不分功能地排成左右两列等长扇出清单（SCH-WR-05 仅限同功能总线或局部高密接口，其余按功能分组、就近外围、短桩接端口）。归属型无源件同页同框、紧邻所服务引脚、用可见导线接成 pin→cap→GND，框说明写清归属（位号 → 器件与引脚号）与 PCB 贴放位置；禁止集中成与芯片分离的“去耦电容组”孤立块、禁止只挂悬空 flag。每页收口三项缺一不可：`python skill/lceda-sch-rules/scripts/check_sch_rules.py <该页.esch2> --json` 0 ERROR（WARN 逐条清零或说明）、原生 ERC/DRC `passed:true`、按 `lceda-sch-rules` §8.2 的截图人工目检（分框、信号流、归属、无重叠、网络符号朝向：GND 宽杠靠锚点/逐级变短、NetPort 箭头背离入线；SCH-NF-10/SCH-AP-11）。细则见 `lceda-sch-rules` SCH-PL-08/13、SCH-BX-10、SCH-WR-05、SCH-AP-08/09/10 与 `schematic-design`。0.6.2 另增 SCH-WR-11（同框同网二脚件共轨直连）、SCH-LB-11（可见文字重叠）与 checklist A14/A15。
14. **重建用户工程的安全门禁**：用户正在编辑器里打开的文件夹工程，禁止跑 `build.js --force` 直接重建（会触发 folder-recover 产生重复 Board/合并损坏）；先让用户关闭或建到 scratch 新目录确认后再写入/打开。**更根本的原则（0.5.0）**：用户要的是"每一步直接落进我打开的工程"——一律用 `easyeda_invoke` 在目标会话里调图元 API 就地增量改（删/建/改 `pcb_Primitive*`），save 后 `.eprj3` 自动落盘；"离线生成 → 整包导入/重建"只在用户明确要求离线构建、或工程尚未被打开时使用。实机踩坑见 `references/LESSONS.md`。
15. **多会话保护（0.5.0）**：同一 `.eprj3` 工程存在多个 alive 会话时（用户可见窗口 + 自己留下的 headless），工程级工具（`easyeda_drc` / `easyeda_export` / `easyeda_pcb_metrics` / `easyeda_order_pack` / `easyeda_bom_quote`）一律报 `MULTI_SESSION` 并列出关闭命令——不要自行关闭用户窗口，先关自己创建的 headless 会话（`lceda-pro session close --session <id> --destroy` 或 `easyeda_close`），再显式传 `sessionId` 重试；确需并行只读时才用 `EASYEDA_ALLOW_SHARED_PROJECT=1`。

## 设计与执行边界

- 不做库身份与封装核对的器件不能复用；相近型号须核对引脚和封装；多变体未指定选择时拒绝而不是默认取第一项。
- 保留全部物理引脚并显式 NC；未知、歧义不能转成未连接。同名网络、同框或高分不能代替实际外围直连。
- 原始观测不可改写；不手改回读或渲染结果来掩盖差异。
- 临时隐藏属性只能使用可恢复的接口，保存旧值、恢复并回读。
- 需要更细的官方命令用法时，可结合已安装的官方 `easyeda-cli` skill 与 `easyeda_doc` 的当前版本输出；本 skill 负责把第三方增强的工作流门禁落到官方 CLI 上。

## 环境适配备注（v0.3.0）

- 工程证据来源：本机优先 `mcp__easyeda__easyeda_*`（底层即官方 `lceda-pro` CLI，路径通常为 `C:\Program Files\lceda-pro\lceda-pro.exe`）。本机**无 KiCad CLI**；`easyeda-cli` / `easyeda-api` 的文档仍可作为 CLI/API 词典，但评审类 skill 的取数已改为 `easyeda_*` 与 `lcsc_*` 工具。
- 器件数据：权威通道是 `mcp__lcsc__*`（插件内置 `mcp/lcsc-bridge.mjs` 代理官方 `https://agent.szlcsc.com/mcp`，需立创商城 API Key；首次由 `lcsc-sourcing` 引导用户输入并保存到本地凭据文件，之后免重启生效）；免 Key 的 `mcp__easyeda__lcsc_*` 为降级通道（国际源降级时 `estimatedCny:true`，必须标注估算）。换机器只需安装本插件并输入一次 Key，其余 skill/工具随包自带，开箱即用。报价为查询时刻参考，量产前须复核库存与阶梯价。
- 离线文件：`easyeda-eprj3` + `easyeda-format` 可在不启动客户端的情况下构建/校验 `.eprj3` 源文件；写后先 `mcp__easyeda__easyeda_format_validate`，进客户端后再走保存 → 重载回读 → DRC。
- 组件/版本证据以 `easyeda_health`、`easyeda_help`、`easyeda_doc` 的当前版本输出为准；`references/` 中的旧笔记仅作背景。

## 实机经验（先读）

- `references/LESSONS.md`：本插件在 EasyEDA Pro 4.1.128 + `easyeda-eprj3` 上实测沉淀的踩坑与后处理（原理图可读性/去耦归属、`--schematic-only` 需 `pcb:false`、`postfix_esch2.py`、port.dir 补丁、screenshot 返回 zip、TF_A 引脚坐标、密脚 USB-C 符号等）。开始画图/写工程前先读它。
- `references/ONLINE-INCREMENTAL-WORKFLOW.md`（0.5.0，0.6.0 更新）：**每一步直接落进用户打开的工程**的在线增量改板法、`easyeda_pcb_metrics` 门槛表（含 0.6.0 整件/丝印/位号门与 advisories）、`mechanical.json` 结构示例（含 `expected[]`）、`easyeda_pcb_stage` 阶段机与出口门禁、`easyeda_order_pack` 下单包边界。动 PCB 前先读。


## 实机经验更新（2026-12-17，ESP32-S3 全链路）

`references/LESSONS.md` §5 记录了完整链路经验：build→postfix `--no-name`→validate→（清 headless 会话）客户端 DRC→导出→截图；**build 后改 Name 会让客户端 Import Changes 报网表不匹配**；多会话存活会让 DRC 报"没有相关订阅"或 `SERVER_SHUTTING_DOWN`（`lceda-pro activate` 重启）；客户端 DRC 单位为 10 mil；`PCB_Drc.checkDetailed()` 的 state=passed 且 totalCount=0 才算通过；`easyeda_export` 一次导出 gerber/bom/pickplace 并落盘。

### 0.5.0 质量门（2026-12-17 晚，针对"DRC 过但布线烂/按键被挡"）

- `easyeda_pcb_metrics` 是几何+DFM+机械的硬门：90° 拐角、非 45° 角、任意斜线、<0.5mm 碎段、段数/过孔预算、单网过孔、异网 via-in-pad、顶底 GND 覆铜、GND 缝合孔、器件 bbox 重叠/出框、DFM 档位（`process-profiles.json`）、`mechanical.json` 禁布区与按键可达——全部有 `actual/required`，`passed:false` 必须修完重跑。**DRC passed 不能替代它**。
- `mechanical.json`（放工程目录或工程上级目录即可自动发现）：`keepouts[{name,x1,y1,x2,y2,forbid,except}]`、`requiredOutside[{designators,edgeMarginMil}]`、`allowOverhang[]`，单位 mil、与板框同坐标系。**没有它就别宣称"按键不会被挡"**——屏幕投影尺寸要问用户。
- `easyeda_order_pack` 把"导出 → 位号交叉核对 → ORDER.md"一次做完；下单/支付没有公开 API，交付边界就是三件套 + 参数表。
- 同一工程多个 alive 会话会被工程级工具以 `MULTI_SESSION` 拦下（列出可关闭的 headless 会话命令），不再自动挑"最新会话"误写。

### 0.6.0 硬门与阶段机（2026-12-18）

- `easyeda_pcb_metrics` 新增整件/丝印/位号硬门：`bodyOverlap`、`bodyOutOfBoard`、`silkOverlapPad`、`labelOverlapPad`（只计压别家焊盘；压自己焊盘 16 处这类封装内置情况降为 advisory `labelOnOwnPad`）、`labelOverlapBody`、`labelOutOfBoard`；advisory：`labelOverlapLabel`、`labelInKeepout`。返回 `geomHash`（`xxxxxxxx-件数-线数-孔数`）。`mechanical.json` 加 `expected:[{d,x,y,tol}]`（期望坐标偏离计入 `mechanicalConflicts` 的 `expectedMismatch`）。
- `easyeda_pcb_stage`（第 19 个工具）：`PLAN → SCHEMATIC → LAYOUT → ROUTE → POUR → REVIEW → EXPORT → ORDER`，状态存 `~/.easyeda-gate/<sha1(工程路径)[:16]>.json`（**不写工程目录**，避免编辑器扫描）。`set ROUTE` 起先重跑 metrics 校验门禁组；stage ≥ ROUTE 后 `easyeda_invoke` 写操作被 `preWriteGate` 拦截（只读放行）。
- 出口门禁：`easyeda_export`（gerber/pickplace）/`easyeda_order_pack` 强制 metrics passed 才落盘。
- 红线：**能从 mechanical.json / 网表严格推导的才做硬门，启发式只报 advisory 不阻断**。
