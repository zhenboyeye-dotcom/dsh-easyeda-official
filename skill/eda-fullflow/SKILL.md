---
name: eda-fullflow
description: "端到端资深硬件工程师工作流路由：从需求/电源树、分功能页原理图、器件选型与成本、PCB 布局布线/层叠阻抗/铺铜/DRC、投板前评审，到调试与固件架构，逐阶段给出输入、MCP 工具与子 skill、产物文件与验收判据。配合 easyeda-official 的 mcp__easyeda__*（EDA）、mcp__lcsc__*（官方立创商城，需 API key，首次自动引导）与 lcsc_*（免 key 降级）在真实嘉立创EDA工程里落地；选型优先立创商城有货且热门，无货/停售须停下向客户提问并给淘宝替代，确认后才继续。触发词：端到端硬件设计、从需求到调试、原理图到PCB、全流程硬件项目、板级开发流程、硬件项目交付、eda-fullflow。"
license: MIT
metadata:
  author: dsh-easyeda-official
  version: "0.3.0"
---

# EDA Fullflow — 端到端硬件工程工作流

把「一个板子从想法到能上电调试」拆成六个阶段。每个阶段都有**输入、执行（工具/skill）、产物文件、验收判据**；未过验收不进入下一阶段（除非用户明确接受风险并记录）。
所有 `mcp__easyeda__*` 工具来自本插件 easyeda MCP（serverName `easyeda`）；`mcp__lcsc__*` 来自本插件内置的立创商城官方 MCP 桥接（serverName `lcsc`，需 API key，首次由 `lcsc-sourcing` 引导用户输入并本地保存）；`mcp__easyeda__lcsc_*` 是免 API key 的降级通道（国内源被限流时降级国际源并标 `estimatedCny:true`，必须注明估算）。工程操作门禁以 `easyeda-official` 为准，选型/采购门禁以 `lcsc-sourcing` 为准；本 skill 只负责统筹阶段、路由子 skill 与定义交付物。

## 阶段总览

| # | 阶段 | 主责 skill | 关键工具 | 产物 | 出口判据（Gate） |
| --- | --- | --- | --- | --- | --- |
| 1 | 需求 / 电源树 | `hardware-architecture` + `lcsc-sourcing` | `mcp__lcsc__search_components`、`mcp__lcsc__get_component_detail`（初选冒烟；无 Key 时引导或降级 `lcsc_search`/`lcsc_part`） | `out/01-requirements.md`、`out/02-power-tree.md` | 需求可测、接口/供电/功耗预算闭合、电源树每路有压差/电流/余量；初选料立创有货且主流，或已按门禁向客户提问 |
| 2 | 分功能页原理图 | `schematic-design` + `lceda-sch-rules` + `easyeda-eprj3`/`easyeda-format`/`easyeda-official` | `easyeda_health`、`easyeda_doc`、`easyeda_invoke`、`easyeda_format_validate`、`easyeda_drc(target:"sch")` | 多页 `.eprj3`（如 `PWR`/`MCU`/`IO`）、`out/03-schematic-review.md`、网表/ERC 证据 | 每页网络/引脚逐脚核对，无未解释 NC，电源/地/标签规范，SCH DRC 无 error，保存回读对账；**可读性/归属**：去耦/上拉等归属型无源件与所服务芯片同框紧邻、可见连线、块说明写清归属与贴放位置（SCH-PL-08/13） |
| 3 | 器件选型与成本 | `lcsc-sourcing` + `datasheet-and-alternate-analyzer` + `bom-reviewer` | `mcp__lcsc__*`（`search_components`/`get_component_detail(s)_list`/`find_alternatives`/`create_bom`）；降级 `lcsc_*`；`easyeda_bom_quote` | `out/04-bom-selection.md`、`out/bom.csv`、`out/05-cost-quote.md`、`out/06-sourcing-questions.md`（如有） | 每个料号有 LCSC 料号/封装/库存/对应数量档阶梯价与查询时间；替代核对引脚与参数；BOM 位号数量一致、DNP 明确、报价含缺料；**无货/停售/买不到已停下问客户并获确认（或标待确认且未推进）** |
| 4 | PCB 布局布线 / 层叠 / 铺铜 / DRC | `lceda-layout-skill`（工程级）+ `pcb-layout`（方法论） | `easyeda_invoke`、`easyeda_pcb_metrics`、`easyeda_drc(target:"pcb")`、`easyeda_export`、`easyeda_order_pack` | `.eprj3` 内 PCB 文档、`out/pcb-snapshot.*`、`out/06-drc.txt`、`out/manufacture/`（gerber/bom/pickplace + ORDER.md） | 器件不重叠/不出框/安装孔与接口定位合规；层叠/线宽/间距/阻抗有依据；铺铜/过孔完成；**`easyeda_pcb_metrics` passed:true**（90° 拐角=0、非 45° 角=0、<0.5mm 碎段=0、段数≤800、过孔≤40（单网≤2）、异网 via-in-pad=0、双面 GND 铺铜+缝合孔≥15、DFM 档位、机械禁布区；阈值可用 limits 覆盖）；PCB DRC `passed:true`（0 error）；导出成功并回读文件列表 |
| 5 | 投板前评审 | `schematic-reviewer`、`embedded-hardware-reviewer`、`power-electronics-reviewer`、`pcb-implementation-reviewer`（按需） | `easyeda_invoke`（网表）、`easyeda_drc`、`easyeda_export`、`lcsc_part` | `out/07-review-report.md` | 按 Blocker/Major/Minor/Question 分级；Blocker=0 或有用户在案的风险接受；每条意见有证据位置 |
| 6 | 调试与固件架构 | `embedded-skill` → `embedded-debug-agent-matrix`；证据分析 `embedded-log-analyzer` / `oscilloscope-waveform-analyzer` | `easyeda_invoke`（测试点/引脚）、`lcsc_part`（手册） | `out/08-bringup-plan.md`、`out/09-firmware-architecture.md`、`out/10-debug-log.md` | 上电顺序/限流/测试点/故障树齐全；引脚与外设映射和原理图一致；首轮 bring-up 有可执行步骤与判据 |
| 交付 | 汇总 | 本 skill | 全部 | `out/REPORT.md`、`out/API_NOTES.md`（若用了非显然 API） | 产物可追溯：版本、会话/文档标识、保存回读、DRC 计数、导出文件、报价时间与来源、未覆盖项 |

**通用开工**（所有阶段）：`easyeda_health` → `easyeda_sessions` → 明确目标工程与文档。用户会话（`origin:user`）默认只读；**只读不动的例外只有一个**：用户明确要求"每一步直接做到我打开的工程里"时，可以写用户可见的那个会话，但必须显式传 `sessionId`、不得关闭该窗口、且每步 save → 读回。同一工程存在多个 alive 会话时工程级工具报 `MULTI_SESSION`（.eprj3 双向同步，多写会互相覆盖）：先关闭多余 headless 会话再用显式 sessionId。自己开的会话收尾时 `easyeda_close`。每次写入前读回基线，写入后保存（`saved:true`）→ 重载回读 → 对应检查。

---

## 阶段 1 — 需求 / 电源树

**输入**：产品需求、接口清单、机械/供电约束、成本与交期目标、目标板尺寸/层数上限。

**执行**
1. 加载 `hardware-architecture`。把需求转成可验证指标（输入电压范围、各路电压/电流/纹波、接口协议与电平、环境温度、尺寸/安装孔、目标 BOM 成本）。
2. 画系统框图与**电源树**：输入保护 → 变换级（LDO/DC-DC）→ 各负载域；逐路列出 `Vin/Vout/Iout/效率/余量/上电时序/保护`，计算压差与功耗预算。
3. 关键器件初选起手（加载 `lcsc-sourcing`）：有官方 Key 时用 `mcp__lcsc__search_components` 找主控/电源/接口器件，`mcp__lcsc__get_component_detail` 核对库存、封装、价格档与手册；无 Key 时先按 `lcsc-sourcing` 引导用户输入（或降级 `mcp__easyeda__lcsc_*` 并标注估算）。**初选阶段就排除无货/停售料**；若功能必需器件立创买不到，立即按门禁向客户提问（立创替代 + 淘宝可购候选），不要拖到阶段 3。
4. 识别风险：供货、封装可焊性、热、电平兼容、认证；写清假设与待确认项。

**产物**：`out/01-requirements.md`（指标表 + 待确认问题）、`out/02-power-tree.md`（含预算计算与选型初表）。

**验收判据**
- 每条需求可测（有数值、条件、判据），无“高性能/稳定”类空话。
- 电源树每路有电压/电流/余量（≥20% 或写明理由）、每级压差与热耗估算。
- 框图覆盖全部接口与电源域；未确认假设单列，不隐含。
- 成本/尺寸/层数目标可量化，与后续阶段一致。

**常见坑**：跳过电源预算直接画图；把 3.3V 负载挂在 LDO 上却不算热；接口电平未核对就选器件。

---

## 阶段 2 — 分功能页原理图

**输入**：阶段 1 产物；器件初选；嘉立创 EDA 库/封装约束。

**执行**
1. 读 `easyeda-official` 门禁；按功能分页（典型：`PWR` 电源与保护、`MCU` 最小系统、`IO` 外设/接口），每页可独立评审。
2. 设计方法与运算：`schematic-design`；制图规范：`lceda-sch-rules`（标题栏、分区框、网络端口/地符号、线宽配色、位号编号、属性可见性）。
3. 离线生成/批量改写：`easyeda-eprj3` 组织页与库解析、`easyeda-format` 查文档格式/schema/示例；写后 `easyeda_format_validate` 校验源文件；生成脚本的坏引用规则见各 skill。
4. 写进真实工程：`easyeda_health` → `easyeda_doc` 查 API → `easyeda_invoke`（大段代码用 `codeFile`）写入 → 保存 `saved:true` → 重载 → fresh readback。只走编辑器 API/源文件，不绕 GUI 自动化。
5. 检查：先用 `easyeda_invoke` 读网表逐脚核对，再用 `easyeda_drc({target:"sch"})`（或 invoke `sch_Drc.check(true,false,true)`）；SCH 的 INFO 不是错误，error 必须清零或解释。核对封装与库身份（引脚号/焊盘/变体），未知引脚显式 NC。
6. **可读性/归属自检（硬门禁）**：按 `lceda-sch-rules` SCH-PL-08/13、SCH-BX-10、SCH-AP-08/09 对照交付图：去耦/旁路/上拉/下拉/滤波等归属型无源件必须与所服务芯片同框、紧邻其引脚且有可见连线接入该脚电源/信号；分区框标题与说明写清归属位号→引脚与 PCB 贴放位置；禁止集中成与芯片分离的“去耦电容组”孤立块。原理图是给用户阅读的交付物，用户可能只要原理图、不做 PCB。

**产物**：工程内多页原理图（如 `eda_work/project/*.eprj3` 或既有工程文档）；`out/03-schematic-review.md`（逐页网络/引脚/NC 清单、DRC 计数、保存回读对账）。

**验收判据**
- 每个功能页有明确供电/地/去耦；关键网络命名与跨页标签一致。
- 逐脚核对完成：无“未知=NC”的默认化，无同名网络代替直连的误判。
- readback 与计划一致；`saved:true` 有证据；SCH DRC 无 error/fatalError，警告逐条解释。
- 制图规范满足（`lceda-sch-rules` 检查清单）；位号唯一、属性不遮挡关键走线。
- **交付可读性**：去耦/上拉/RC 等归属型无源件就近同框且可见连线，块标题/说明写清归属与 PCB 贴放位置（不是只给网表/PCB 用）。

**常见坑**：先摆器件后不查封装；跨页靠同名网络却未实际连接；NRST/BOOT 等启动脚漏接或漏上下拉；保存后不重载，旧 UUID 写空。

---

## 阶段 3 — 器件选型与成本

**输入**：阶段 2 原理图与网络表；性能和供货约束。

**执行**
1. 从原理图导出/解析 BOM：`easyeda_bom_quote({source:"sch"|"pcb"|"auto", quote:true})`（或 `easyeda_export({kinds:["bom"]})` 取文件）；无料号行进入 `unmatched`，逐条补齐。
2. **加载 `lcsc-sourcing` 执行选型门禁**：官方 `mcp__lcsc__get_component_details_list` 批量核对库存状态、对应数量档阶梯价、起订量、品牌/参数与手册；关键器件用 `get_datasheet_info` + `datasheet-and-alternate-analyzer` 核对引脚、耐压/电流/精度/温度/封装。优先立创自营/基础库/销量高的热门件，并记录依据。
3. 替代料：`mcp__lcsc__find_alternatives` 找候选，按手册逐项核对（引脚兼容、封装、参数裕量、极性/通道）；不可仅凭“相似型号”替换。
4. **缺货/停售处置（硬门禁）**：任何料号无货/停售/查无此料/仅第三方渠道 → **停下向客户提问**：写清事实、立创替代方案 A、淘宝可购候选 B（2~3 个，注明需淘宝核实）、明确问题；客户确认后才继续，并把确认记录写入 `out/04-bom-selection.md` 与评审报告。未确认前状态“待客户确认”，不推进投板。
5. 成本：`mcp__lcsc__create_bom` → `get_bom_progress` → `get_bom_page_url` 拿官方配单/报价；或 `get_component_details_list` 实时阶梯价核算（1+ 零售价与批量价分列）；备选 `easyeda_bom_quote` / 免 key 降级 `lcsc_bom_quote`（降级必须标估算）。写明报价时间、`source`、`currency`。
6. 复核：`bom-reviewer` 检查位号/数量/DNP/封装/料号一致性，区分“不装配/DNP”与“从 BOM 排除”。

**产物**：`out/04-bom-selection.md`（位号→料号→封装→参数→库存/价格→替代与理由）、`out/bom.csv`、`out/05-cost-quote.md`（总价、缺料、报价时刻与来源）。

**验收判据**
- 每个采购项都有 LCSC 料号（或明确“不采购/自备/DNP”）；`unmatched` 清零或逐条说明。
- 每个实装料立创商城**有货且主流**（自营/基础库/销量或“经验判断+理由”有记录）；库存状态、对应数量档价格、查询时间与来源齐全。
- 无货/停售/淘宝件已向客户提问并获确认（或有“待客户确认、未推进”的明确记录）；未擅自换料、未把无货料写进完成版 BOM。
- 替代料有逐项核对记录，引脚与封装兼容有依据。
- 数量与原理图/PCB 一致；DNP/不装配/替代料状态三态清晰。
- 总价、阶梯价、起订量与库存状态有原始返回证据；价格标注为参考价与查询时间。

**常见坑**：只看商品标题不看阶梯价/起订量；替代料没核对引脚定义与封装；BOM 里 DNP 与 NC 混淆；忽略国际/国内源降级导致的币种变化；遇到无货料静默替换或直接写淘宝件而不问客户；把估算价当官方价；API Key 回显到对话/文件。

---

## 阶段 4 — PCB 布局布线 / 层叠 / 阻抗 / 铺铜 / DRC

**输入**：阶段 2 原理图与阶段 3 封装/料号确认；机械尺寸/安装孔/接口位置；层数与工艺约束。

**执行**
1. 加载 `lceda-layout-skill`（Phase 0-4 门禁、工艺防呆、原生 DRC 闭环）与 `pcb-layout`（布局/热/EMC/DFM 方法论）；高精度/高速专题按需参考 `high-speed-pcb-engineer` / `sipi-engineer`（若环境提供）。
2. **层叠与规则先行**：确认层数（如 2 层 1.6mm）、板框/安装孔、线宽/间距/过孔/铜厚/阻焊；需要阻抗/等长/差分时先算再布，写清参考平面与回流路径。
3. **布局门禁**：按 `easyeda_invoke` 回读板框/封装，先查重叠、短路、出框、间距；器件分组（电源区/主控/接口/连接器）、去耦近芯片、接口靠边、测试点与丝印可读。存在包络重叠先移开再布线。
4. **布线（默认 AI 亲自逐网走线；禁止自动布线）**：禁止 `startAutoRouting` / `autoRouting` / `importAutoRoute*` 与任何网格路由器脚本（逐格 A* 会产出成千上万个 90° 拐角、<0.5mm 碎段与几百个过孔）。每根网由你给出折线点表（直线 + 45° 拐角，先报点表再落线），用 `pcb_PrimitiveLine.create` 逐段落线（分批 ≤25 段/次，每批 save→读回），过孔用 `pcb_PrimitiveVia.create` 且受预算约束。大电流/电源/地按线宽与铺铜设计，差分/等长遵循规则。**在线增量**：用户展示着的工程里，直接用 `easyeda_invoke` 在图元 API 上就地改——禁止"离线生成 → 整包导入/`build.js --force`"（.eprj3 与编辑器双向同步，直接写盘会抢写损坏工程）。每轮小步 save → 读回 → `easyeda_pcb_metrics`，只补未连通网络、只拆点名挡路的网，不整板拆光重来。
5. **铺铜与收尾**：GND/电源铺铜（顶+底）、缝合过孔 ≥15（GND 过孔）、丝印/装配标注、DRC 前清理孤铜/碎铜；按 `lceda-layout-skill` 的无头覆铜/严格 DRC 流程（`tools/cli_bridge.py`，本机 CLI：`C:\Program Files\lceda-pro\lceda-pro.exe` 或 PATH 中 `lceda-pro`）。
6. **质量门、DRC 与导出**：`easyeda_pcb_metrics({process:"jlc-2layer", mechanicalFile?})` 必须 `passed:true`（几何 + DFM 工艺档位 + 机械禁布区，见工具说明），`easyeda_drc({target:"pcb"})` 必须 `passed:true`（两者都不能互相替代）；随后 `easyeda_export({kinds:["gerber","bom","pickplace"], outDir:"out/manufacture"})` 落盘并核验 `files` 列表与字节数。要出下单包用 `easyeda_order_pack`（三件套 + BOM/坐标交叉核对 + ORDER.md；下单/支付无 API，只能人工）。

**产物**：工程内 PCB 文档（保存+回读证据）、`out/pcb-snapshot.*`（几何/层叠/规则摘要）、`out/06-drc.txt`、`out/manufacture/gerber/`+`bom.csv`+`pickplace.csv`。

**验收判据**
- 板框/安装孔/接口定位与机械约束一致；无封装重叠/出框/短路。
- 层叠、线宽/间距、过孔、铜厚与板厂工艺匹配；电源/地路径与电流匹配，回流连续。
- 所有网络连通（DRC 无 Connection Error），PCB DRC `passed:true`，且为修正后的最新结果。
- **`easyeda_pcb_metrics` `passed:true`** 且 `failed` 为空（90°=0、非 45°=0、<0.5mm 碎段=0、段数/过孔预算、双面 GND 铺铜+缝合孔、via-in-pad、器件重叠/出框、DFM 与 mechanical 检查全过）；有 `mechanical.json` 时 `mechanicalConflicts=0`。
- `easyeda_export` 成功并返回非空文件列表；保存回读对账通过。
- 布局满足评审清单（可制造/可装配/测试点/丝印）。

**常见坑**：先布线后移器件；用 autosave 当保存；DRC 只看 `ok:true` 不看 `passed`；DRC 过了就以为完事（DRC 只查间距/连通，不查 90° 拐角、碎段、过孔堆积、无铺铜、按键被挡——这些只有 `easyeda_pcb_metrics` 查）；用 5mil 网格自研路由器冒充"AI 布线"；离线重建整包导入用户正打开的工程；铺铜后不再 DRC；导出目录与文件名不核验。

---

## 阶段 5 — 投板前评审

**输入**：完整工程（原理图+PCB）、DRC/导出/报价产物、阶段 1-4 文档。

**执行**
1. 按对象加载评审 skill：
   - 原理图逐页/逐脚：`schematic-reviewer`（用 `easyeda_invoke` 取网表 + `easyeda_drc({target:"sch"})`，器件手册用 `lcsc_part`）。
   - MCU 最小系统/接口：`embedded-hardware-reviewer`。
   - 电源：`power-electronics-reviewer`。
   - 投板资料综合：`pcb-implementation-reviewer`（原理图/PCB/叠层/阻抗/回流/DFM/DFA/BOM/测试点/量产资料）。
2. 审查以“可复核证据”为准：每条意见给出页码/位号/引脚/网络/几何/文件路径或工具返回；不确定的标 Question，不臆断。
3. 统一分级：**Blocker / Major / Minor / Question**；Blocker 必须修复或由用户书面接受风险；Major 给修复建议与责任阶段。
4. 若修改：回到对应阶段，修改 → 保存/重载/回读 → 重新 DRC → 重新导出/报价 → 复审受影响项；保留变更记录。

**产物**：`out/07-review-report.md`（结论：可投板/有条件/不可投板；分级问题表；证据；未覆盖范围）。

**验收判据**
- 四类评审维度均覆盖（原理图/嵌入式最小系统/电源/实现与制造），不适用项写明“不适用+理由”。
- Blocker 清零，或风险接受有记录；所有 Major 有处理结论。
- 每条意见可定位到证据；修复后重新 DRC 与导出结果已更新。
- 测试点、丝印、装配、BOM 与量产资料一致。

**常见坑**：只做形式检查不给证据；评审发现的问题修了原理图却没重跑 DRC/导出；把 Question 当 Minor 悄悄丢弃。

---

## 阶段 6 — 调试与固件架构

**输入**：可投板工程（原理图/PCB/BOM/导出包）、测试点与接口定义、器件手册、阶段 1 指标。

**执行**
1. 制定 bring-up 计划：上电顺序与限流、各路电源测试点与期望电压/纹波、复位/时钟/BOOT 观测点、SWD/UART/I2C 连接、故障树（短路/过流/无输出/不起振/通信失败）。
2. 固件架构：`embedded-skill` 建立板级引脚心智模型（`board.yaml` 思路），在硬件约束下规划外设/时钟/中断/驱动分层；用 `easyeda_invoke` 回读原理图引脚与网络，确保引脚分配和固件一致（如 PA5/PA6 LED、PA0/PA1 按键、PB6/PB7 I2C、PA9/PA10 UART、SWD 4P）。
3. 联调方法：`embedded-debug-agent-matrix`（固件-硬件联合调试闭环、构建日志反思、故障隔离）；日志分析用 `embedded-log-analyzer`（多源时间戳对齐、首处分歧），波形/时序 CSV 或截图用 `oscilloscope-waveform-analyzer`（原始样点、阈值、可复算结果）。
4. 记录：每轮假设→观测→结论→下一步；区分硬件/固件/工具/测量问题；失败记录不复用旧结论。

**产物**：`out/08-bringup-plan.md`、`out/09-firmware-architecture.md`（引脚/外设映射、初始化顺序、任务/中断架构）、`out/10-debug-log.md`（观测证据与结论）。

**验收判据**
- 引脚/外设映射逐项与原理图/网表核对，无冲突、无悬空关键脚。
- 上电计划含限流/顺序/测试点/期望值与异常处置；覆盖主要故障模式。
- 固件架构有资源预算（时钟、Flash/RAM、外设、引脚）与错误处理策略。
- 调试结论有原始日志/波形/测量证据支撑，可复算、可复现。

**常见坑**：先上电后查短路；引脚映射凭记忆不核原理图；日志多源未对齐时间就下结论；波形只看截图不取原始样点。

---

## 阶段间门禁

- **1→2**：需求/电源树评审通过且待确认项有结论或显式假设。
- **2→3**：原理图 readback 对账 + SCH DRC 无 error，可读性/归属自检通过（去耦等归属型无源件同框紧邻+可见连线+块说明），封装/料号可落地。
- **3→4**：BOM/替代/报价完成，封装与采购项确认。
- **4→5**：PCB DRC `passed:true` 且 **`easyeda_pcb_metrics` `passed:true`** 且导出成功，保存回读有证据。
- **5→6**：评审 Blocker 清零或有风险接受记录，导出包为最新。
- **收尾**：`out/REPORT.md` 汇总版本、会话/文档标识、DRC 计数、导出文件、报价时间与来源、评审结论、未覆盖项与风险。

## 工具速查（DSH 前缀 `mcp__easyeda__`）

- 编辑/工程：`easyeda_health`、`easyeda_sessions`、`easyeda_open`、`easyeda_close`、`easyeda_invoke`、`easyeda_doc`、`easyeda_functions`、`easyeda_format_validate`、`easyeda_help`
- 工程级：`easyeda_drc`（`target:"sch"|"pcb"`）、`easyeda_pcb_metrics`（几何质量门 + DFM 工艺档位 + mechanical.json）、`easyeda_export`、`easyeda_order_pack`（三件套 + BOM/坐标交叉核对 + ORDER.md）、`easyeda_bom_quote`
- 选型/成本（官方，需 API Key）：`mcp__lcsc__search_components`、`get_component_detail`、`get_component_details_list`、`find_alternatives`、`get_datasheet_info`、`create_bom`、`get_bom_progress`、`get_bom_page_url`、`match_components`、`get_more_channels`、`search_channel_products`、`get_spot_pre_order_url`、`convert_product_code`、`refresh_permission`
- 选型/成本（降级，免 Key）：`mcp__easyeda__lcsc_search`、`lcsc_part`、`lcsc_bom_quote`、`lcsc_alternatives`

## 边界与风险提示

- 本机无 KiCad CLI；工程证据走 `mcp__easyeda__easyeda_*`；器件数据权威通道是插件内置的官方立创商城 MCP `mcp__lcsc__*`（换机器只需装插件 + 输入一次 API Key），免 key 的 `lcsc_*` 仅作降级并标估算。
- 本流程是工程方法路由，不替代板厂工艺规范与安规/认证要求；涉及市电、电池、大功率、医疗/车规时必须补充相应专项评审与保护设计。
- 报价、库存、LCSC 料号是查询时刻状态，量产前须复核；替代料须以原厂手册为准。
- 人为修改/覆盖用户工程前先取得授权；用户会话不关闭、不退出。
- 未通过验收的项不得在交付中省略；风险接受必须有用户明确记录。


## 实战门禁（2026-12-17，ESP32-S3 摄像头板全链路；0.5.0 修订）

标准落地顺序（详见 `../easyeda-official/references/LESSONS.md` §5）：
1. 需求/选型（官方 `mcp__lcsc__*` 查库存+阶梯价+替代料；推荐 `create_bom` 拿官方配单报价）→
2. **在线增量**：在用户可见的会话里用 `easyeda_invoke` 直接操作编辑器 API（`pcb_PrimitiveComponent/Line/Via/Pour`），每步 save → 读回 → 报数；**不再**"离线 `gen.js`/`build.js` 整带重建再导入"（用户已打开工程时禁止 `build.js --force`，.eprj3 双向同步会抢写损坏）→
3. 机械约束先行：`mechanical.json`（禁布区 keepouts / 按键 requiredOutside + edgeMarginMil / allowOverhang）→ `easyeda_pcb_metrics` 自动发现工程目录或上级目录的 `mechanical.json` →
4. 布局（真实焊盘/连接器方向/丝印；先出布局表 + 顶视截图等用户确认）→ 自检重叠/出框/禁布区 →
5. 布线：**禁止 `autoRouting`/`startAutoRouting`/`importAutoRoute*`/任何网格路由器（含 router2.cjs）**；逐网折线（直线 + 45°）用 `pcb_PrimitiveLine.create` 落线（分批 ≤25 段），过孔 `pcb_PrimitiveVia.create` 且 ≤40/单网≤2（USB 差分 0 孔）→
6. 每完成一个优先组：save → 读回 → `easyeda_pcb_metrics`（此时应逐步收敛：90°=0、非45°=0、<0.5mm 碎段=0）→
7. 铺铜：GND 双面 `pcb_PrimitivePour.create` + `rebuildAllCopperRegions` + 缝合孔 ≥15 →
8. 终门：`easyeda_drc({target:"pcb"})` state=passed/0（客户端 DRC；多会话先关自己旧 headless 会话，用户窗口不关）+ `easyeda_pcb_metrics({process:"jlc-2layer"})` passed:true（两者互不替代）→
9. `easyeda_export` 或 `easyeda_order_pack` 出 gerber/bom/pickplace（+ ORDER.md：尺寸/层数/板厚/铜厚/阻焊/数量 + BOM/坐标位号交叉核对）→
10. 截图（顶/底物理翻转/3D）+ 报告；无货/停售件停下问客户给淘宝替代。
- 硬约束：不 build 后改 Name；DRC 单位 10mil；2×N 排针容量；via-in-pad 异网违规；铺铜后重读回；多 alive 会话同工程报 `MULTI_SESSION`（先关多余 headless，显式 sessionId）。
- 下单/支付无公开 API（EasyEDA 只有 ManufactureData 导出，无 order 类；立创官方 MCP 只给配单页/现货下单链接）→ 插件做到"三件套 + 参数表 + ORDER.md"为止，最后一步人工。
