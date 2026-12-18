# Changelog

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
