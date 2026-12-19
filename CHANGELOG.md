# Changelog

## 0.6.2 — 2026-12-19

按用户给出的「同一电源/地共轨直连」人类画法对照图与文字重叠反馈，补上原理图两项硬检并校正文本重叠误报：

- `lceda-sch-rules` 新增 `SCH-WR-11`（同框内共享同一对无序网络的 ≥2 个二脚件必须共轨直连：共享电源/地母线、每轨一个网络符号、T 节点分接；不能每个器件各自挂一对端口/地符）及反例 `SCH-AP-12`；新增 `SCH-LB-11`（可见文字几何相交：Designator/Name、可见 wire NET、TEXT 注释）及反例 `SCH-AP-13`。
- `check_sch_rules.py`：新增 union-find（wire + 网络符号 + 引脚端点）检测同网对并联件未共轨 → ERROR `SCH-WR-11`；新增统一可见文字 bbox 检测 → ERROR `SCH-LB-11`（`TEXT_WIDTH_SAFETY=0.82`，用 1600×1142 预览实测校准；dx>1.5 且 dy>1.5）；同步 `schematic-design`、`easyeda-official`、审图清单 A14/A15 与 LESSONS。
- `test/check_sch_rules.test.py` 增至 14 项：新增共轨通过 / 翅膀式 ERROR、可见文字重叠 ERROR、长标题邻列说明不误报回归用例。
- 新规则对存量页首跑：`SCH-LB-11` 0 条；`SCH-WR-11` 01_MCU 1 组（C1/C2/C5）、02_充电 2 组（C13/C14、C15/C16）、03_电源 7 组（C22–C30、C31–C35、C36/R20、C37/C38、C39/C40/R27）——存量页须按 0.6.2 整改后再验收。

## 0.6.1 — 2026-12-18

针对「网表连通但人不可读」的二次打回，把原理图可读性/器件归属/先图后件变成硬门：

- `easyeda-official` 主 SKILL 新增原理图阶段硬门（0.6.1，先图后件）：进入/重画原理图前必须实际加载 canonical `lceda-sch-rules`、`schematic-design` 与 `LESSONS §1`；先交逐页 2–4 个分区框（坐标/标题/说明）+ 每框器件归属表（位号→服务芯片/引脚→PCB 贴放）+ 从左到右信号流，冻结后才放第一颗器件。禁止先写全脚扇出脚本再套框；禁止整颗 MCU 所有脚排成等高长清单。每页收口 = checker 0 ERROR + 原生 ERC/DRC passed + 截图人工目检。工作循环新增第 13 条「原理图阶段硬门与可读性归属」（旧 14/15 保持）。
- `check_sch_rules.py`：多路径、`--json`、`--skip=<name-substring>`、stdout UTF-8；标题只认 anchor=(x1+12,y2−18)，缺标题 ERROR SCH-BX-06；每框必须有至少一条非标题说明（缺 → ERROR SCH-BX-10；无「归属/贴放/就近/紧贴/引脚/pin」提示 → WARN）；wire NET attr 仅 valueVisible=true 告警且每 wire 去重（原 3× 重复/隐藏标签误报从 130 降至 53）；新增悬空 net symbol ERROR SCH-NF-09（原草稿误用与电源/地复用合并冲突的 NF-08，已更正）；新增网络符号朝向 ERROR SCH-NF-10（读取内嵌 SYMBOL 的 POLY bbox 中心与入线方向点积>0.5 报错，覆盖 GND/NetPort；旧 03 页立刻抓 8 处）；新增整颗 IC 全脚直连网络符号启发式 WARN SCH-WR-05（U* connected>=15 且 netport_only>=max(12,round(connected*0.6))）。
- `lceda-sch-rules`：§0 增加 0.1 开工硬门 / 0.2 三项完成门；重写 SCH-WR-05（仅同功能总线/局部高密接口可等长扇出，禁止整颗 MCU 全脚扇出）；新增反例 SCH-AP-10 / SCH-AP-11（符号朝向压回导线）；§8.2 改为 checker + 原生 ERC/DRC + 人工三项，并新增 `references/VISUAL-REVIEW-CHECKLIST.md`（A1–A13 一眼可读，A1–A6 任一 FAIL=Blocker；B1–B5 归属可追踪；A13 网络符号朝向）。
- `schematic-design` Step 4/5/6 加入开工硬门、禁全脚扇出、按 checklist 审图、三项完成门（checker JSON errors=0 + ERC/DRC passed + reload 回读/截图）；`LESSONS §1` 记录 2026-12-18 ion-meter 二次打回与根因（旧 skills 拷贝 + 先写 fanout helper + 未先交页计划），并补记符号朝向打回（5 个 GND 270→90、C1 3V3 180→0，anchor/wire 未动，新增 SCH-NF-10）。
- 新增 `test/check_sch_rules.test.py`（10 项）：覆盖可见 NET 名去重、标题/说明框 ERROR、整颗 IC 全脚直连启发式、悬空网络符号 NF-09、GND/NetPort 朝向 NF-10。

## 0.6.0 — 2026-12-18

把"靠人盯"的复查变成工具硬门（只从 mechanical.json / 网表可严格推导的才做硬门，启发式只报 advisory）：

- `easyeda_pcb_metrics` 新增 6 个硬门 + 3 条 advisory：整件 bbox 重叠/出框 `bodyOverlap` / `bodyOutOfBoard`（`getPrimitivesBBox([primitiveId])`，含本体+丝印）、丝印压别家焊盘 `silkOverlapPad`、位号压别家焊盘 `labelOverlapPad`（只计别家焊盘；压自己焊盘降为 advisory `labelOnOwnPad`）、位号压别家本体 `labelOverlapBody`、位号出框 `labelOutOfBoard`；`labelOverlapLabel`、`labelInKeepout` 为 advisory。`mechanical.json` 的 keepouts 器件判定改用整件 bbox，`requiredOutside` 用整件 bbox 判"在禁布区外"、中心距板边口径不变（另存 `bodyEdgeDistMil`），新增 `expected:[{d,x,y,tol}]` 期望坐标校验。返回 `geomHash`（`8hex-件数-线数-孔数`）。
- `easyeda_pcb_stage`（第 19 个工具）：阶段状态机 `PLAN → SCHEMATIC → LAYOUT → ROUTE → POUR → REVIEW → EXPORT → ORDER`，按工程持久化到 `~/.easyeda-gate/<sha1(工程路径)[:16]>.json`（不写工程目录）。`set` 进入 ROUTE 及以后阶段先重跑 metrics，对应门禁组未过返回 `STAGE_BLOCKED` + `failedGates` 且不改状态。
- 写前门禁：stage ≥ ROUTE 后，`easyeda_invoke` 的写操作在写入前校验现场几何 hash 与最近 metrics 检查点一致（不一致自动重跑 metrics），阶段门禁组未过即拒绝（`ok:false, blocked:true, blockedBy:"easyeda_pcb_stage", code:"GATE_BLOCKED"`）；只读 invoke 不受限。
- 出口门禁：`easyeda_export`（kinds 含 `gerber` 或 `pickplace`）与 `easyeda_order_pack` 先跑 `easyeda_pcb_metrics`，未 `passed:true` 返回 `blocked:true, blockedBy:"easyeda_pcb_metrics", failedGates[]`，不落盘（BOM-only 不拦）。
- Skill 新增「独立复核（REVIEW 阶段，一次即可）」：开不带继承上下文的只读子 agent 复核，只给 metrics 原始 JSON + DRC 结果 + 一句话板型目标。

## 0.5.0 — 2026-12-17

补齐四类缺陷（针对"DRC 通过但布线丑、布局压按键、离线重建再导入"的实机复盘）：

- 新增 `easyeda_pcb_metrics` 几何质量门（90° 拐角 / 非 45° 角 / <0.5mm 碎段 / 段数 / 过孔预算 / via-in-pad / 双面 GND 覆铜 + 缝合孔 / 器件重叠出框，直接读 `pcb_Primitive*` 计算）。
- DFM 工艺档位（`mcp/process-profiles.json`：jlc-2layer / jlc-2layer-2oz / jlc-4layer）。
- `mechanical.json` 机械约束（禁布区投影、按键距板边 / 在禁布区外，自动在工程目录查找）。
- 同一工程多 alive 会话时工程级工具一律报 `MULTI_SESSION` 拒绝写入并给出关闭命令。
- 新增 `easyeda_order_pack`（三件套 + BOM/坐标位号交叉核对 + `ORDER.md` 下单包）。
- 清理与"禁止自动布线"矛盾的 autoroute 示例，自研网格路由器改为反例。

## 0.4.0 — 2026-12-17

把一次 ESP32-S3 摄像头开发板全链路（5 页原理图 → 45 件布局 → 自研 2 层协商布线 → 客户端 DRC 0 违规 → Gerber/BOM/坐标导出）中踩过的坑写回插件：`skill/easyeda-official/references/LESSONS.md` §5，覆盖 build 后改 Name 导致客户端 Import Changes 网表不匹配、多会话干扰 DRC 与 CLI server 重启、客户端 DRC 规则/单位、2×N 排针布线容量、布局用真实焊盘与连接器卡口方向等。

## 0.3.0 — 2026-12-16

接入立创商城官方 MCP（`https://agent.szlcsc.com/mcp`，插件内置 stdio 桥接，首次使用自动引导用户输入 API Key 并保存到本地凭据文件，改配置/重启都不需要），并把「选型优先立创有货且热门、无货/停售必须停下向客户提问并给淘宝替代候选」的采购门禁写进 `lcsc-sourcing` 等相关 Skill。

## 0.2.0 — 2026-12-16

集成立创商城（LCSC）查料/比价/替代料/BOM 询价，以及 `easyeda_drc`、`easyeda_export`、`easyeda_bom_quote` 三个工程级快捷工具。

## 0.1.0 — 2026-12-16

初始版本：官方 CLI 封装 MCP（会话管理、`easyeda_invoke`、`easyeda_doc`、`easyeda_format_validate` 等 9 个工具）与配套 Skill 门禁工作流。
