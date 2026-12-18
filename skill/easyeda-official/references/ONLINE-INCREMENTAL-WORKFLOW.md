# 在线增量改板 + 质量门工作法（0.5.0，0.6.0 增补门禁与阶段机）

> 起因：2026-12-17 ESP32-S3 摄像头板，AI 离线生成 `design.json` → `build.js` → 整包导入用户正打开的 `.eprj3`，PCB 阶段又用自研 5mil 网格路由器逐格吐线：3498 段 / 3040 个直角 / 2205 段 <0.5mm / 208 过孔 / 无铺铜 / 按键被屏幕挡住，而客户端 DRC 仍报 passed。

## 1. 每一步直接落进用户打开的工程

- 用 `easyeda_sessions` / `easyeda_health` 找用户可见的那个会话（`headless=false`，路径是目标 `.eprj3`）。
- 同一工程有多个 alive 会话时，工程级工具会报 `MULTI_SESSION`（列出可关闭的 headless 会话命令）。先关自己创建的 headless 会话，**不要关用户窗口**；然后**显式传 `sessionId`**。
- 所有修改走 `easyeda_invoke`（脚本放工程外的 scratch 目录，用 `codeFile`）：
  - 删旧布线：`eda.pcb_PrimitiveLine.delete(ids[])` / `eda.pcb_PrimitiveVia.delete(ids[])`（只删线/孔，不删器件；分批 ≤500）
  - 落线：`eda.pcb_PrimitiveLine.create(net, layer, x1, y1, x2, y2, width)`（分批 ≤25，每批后 save）
  - 打孔：`eda.pcb_PrimitiveVia.create(net, x, y, holeDiameter, diameter, ...)`
  - 移器件：`eda.pcb_PrimitiveComponent.modify(primitiveId, ...)`
  - 铺铜：`eda.pcb_PrimitivePour.create(net, layer, polygon, ...)` + `rebuildAllCopperRegions`
  - 保存：`await eda.pcb_Document.save()`
- **禁止**：直接写 `.eprj3` 目录下的 `.epcb2/.esch2/*.json`（与编辑器双向同步抢写会损坏工程）；在用户已打开的工程上 `build.js --force`；"干完再整包导入"。
- 每步：save → 读回（`getAll()` 统计）→ 报数字 → 下一步。`ok:true` 只代表脚本跑了。

## 2. 质量门：`easyeda_pcb_metrics`

```
easyeda_pcb_metrics({ sessionId, process: "jlc-2layer", mechanicalFile?: "…/mechanical.json" })
```

只读，编辑器内读 `pcb_PrimitiveLine/Via/Component/Pad/Polyline/Pour` 计算。默认门槛（可用 `limits` 覆盖，但要在交付里写明理由）：

| gate | 门槛 |
| --- | --- |
| `rightAngles90` | 0（90° 拐角） |
| `otherAngles` / `arbitraryDiagonals` | 0（非 45°/90° 拐角；非 45° 倍数斜线） |
| `shortSegments` | 0（<0.5mm 碎段） |
| `totalSegments` | ≤ 800 |
| `totalVias` / `viasPerNetMax` | ≤ 40 / ≤ 2 |
| `viaInPadDiffNet` | 0（异网 via-in-pad） |
| `gndPourTopBottom` | 顶、底都有覆铜 |
| `stitchingVias` | GND 过孔 ≥ 15 |
| `componentOverlap` / `componentOutOfBoard` | 0 / 0（焊盘盒口径） |
| `bodyOverlap` / `bodyOutOfBoard` | 0 / 0（整件 bbox 口径：`getPrimitivesBBox([primitiveId])`，含本体+丝印） |
| `silkOverlapPad` | 0（丝印/整件盒压别家焊盘） |
| `labelOverlapPad` | 0（位号压**别家**焊盘；压自己焊盘为 advisory `labelOnOwnPad`） |
| `labelOverlapBody` | 0（位号压别家整件 bbox） |
| `labelOutOfBoard` | 0（位号出板框） |
| `dfm*` | 按 `process` 档位：线宽 / 孔径 / 焊盘 / 环宽 / 铜到边 |
| `mechanicalConflicts` | 0（有 `mechanical.json` 时；含 `expectedMismatch`） |

0.6.0 新增 `advisories[]`（只报不阻断）：`labelOnOwnPad`（位号压自己焊盘，封装内置常见）、`labelOverlapLabel`（位号互压）、`labelInKeepout`（位号落进禁布区）。返回值带 `geomHash`（`xxxxxxxx-件数-线数-孔数`，现场几何指纹）。

`easyeda_drc({target:"pcb"})` 的 `passed:true` 是必须但不充分：DRC 不查 90°、碎段、过孔堆积、无铺铜、屏幕遮挡。两者都过才允许导出/下单。

### 2.1 阶段机与写前/出口门禁（0.6.0）

```
easyeda_pcb_stage({ sessionId, action: "set", stage: "ROUTE" })
easyeda_pcb_stage({ sessionId, action: "get", verify: true })
easyeda_pcb_stage({ sessionId, action: "reset" })
```

- 顺序：`PLAN → SCHEMATIC → LAYOUT → ROUTE → POUR → REVIEW → EXPORT → ORDER`。状态存 `~/.easyeda-gate/<sha1(工程路径)[:16]>.json`（不写工程目录）。
- 门禁组：`layout` = componentOverlap/componentOutOfBoard/bodyOverlap/bodyOutOfBoard/silkOverlapPad/labelOverlapPad/labelOverlapBody/labelOutOfBoard/mechanicalConflicts；`route` = rightAngles90/otherAngles/arbitraryDiagonals/shortSegments/totalSegments/totalVias/viasPerNetMax/viaInPadDiffNet/dfm*；`final` = gndPourTopBottom/stitchingVias。
- `set` 前进到某个有要求的阶段（ROUTE 起）会先重跑 metrics，组未过返回 `{ok:false, code:"STAGE_BLOCKED", missingGroups, failedGates}` 且**不改状态**。
- stage ≥ ROUTE 后，`easyeda_invoke` 的写操作在写前校验：现场几何 hash 与最近 metrics 检查点一致（不一致自动重跑 metrics），当前阶段要求的组全过才放行，否则 `{ok:false, blocked:true, blockedBy:"easyeda_pcb_stage", code:"GATE_BLOCKED"}`。只读 invoke（`getAll/getState_` 等）放行。
- **出口门禁**：`easyeda_export`（kinds 含 `gerber`/`pickplace`）与 `easyeda_order_pack` 都先跑 metrics，未 `passed:true` 返回 `{ok:false, blocked:true, blockedBy:"easyeda_pcb_metrics", failedGates[]}`，不落盘（BOM-only 导出不拦）。

## 3. `mechanical.json`

放工程目录或工程上级目录（自动发现），或用 `mechanicalFile` / `EASYEDA_MECHANICAL_FILE` 指定。单位 mil，与板框同坐标系（`pcb_PrimitivePolyline` layer 11）。

```json
{
  "keepouts": [
    { "name": "LCD-2.4in-shadow", "x1": 900, "y1": 1300, "x2": 2000, "y2": 1800,
      "forbid": ["tracks", "vias", "components"],
      "note": "屏外形+5mm 插拔余量（用户确认的尺寸）" },
    { "name": "U2-body", "x1": 926, "y1": 772, "x2": 1674, "y2": 1508,
      "forbid": ["tracks", "vias"], "note": "模组本体下方禁走线" },
    { "name": "J5-field", "x1": 418, "y1": 68, "x2": 2382, "y2": 232,
      "forbid": ["tracks", "vias"], "except": ["J5"], "note": "排针场只许扇出" }
  ],
  "requiredOutside": [
    { "designators": ["SW1", "SW2"], "edgeMarginMil": 150, "note": "按键不被任何投影遮挡且靠板边可触" }
  ],
  "expected": [
    { "d": "R6", "x": 2435, "y": 1560, "tol": 20, "note": "0.6.0：要求落点（可选）" }
  ],
  "allowOverhang": ["J1"]
}
```

- `keepouts[].forbid` 可含 `tracks` / `vias` / `components`（0.6.0 起 `components` 用整件 bbox 判定）；`except` 列出豁免的位号（如排针自己）。
- `requiredOutside[].edgeMarginMil`：按键**中心**距板边下限；0.6.0 起 `inside` 用整件 bbox 判定（整件在禁布区外才算通过），`bodyEdgeDistMil` 另作 info 返回。
- `expected[]`（0.6.0）：期望坐标，偏差超过 `tol`（默认 20 mil）写入 `expectedMismatch`，计入 `mechanicalConflicts`。
- `allowOverhang`：有意伸出板框的连接器（USB-C 等）位号，避免 `componentOutOfBoard`/`bodyOutOfBoard` 误报。
- **屏幕/结构件的外形尺寸与安装方向必须问用户**，不许猜。

## 4. 下单包：`easyeda_order_pack`

```
easyeda_order_pack({ sessionId, outDir: "out/manufacture", process: "jlc-2layer",
  board: { layers: 2, thicknessMm: 1.6, copperOz: 1, solderMask: "绿色", silkscreen: "白色",
           surfaceFinish: "喷锡 HASL", qty: 5, assembly: "不贴片" } })
```

产出：`gerber.zip` + `gerber/`、`bom.csv`、`pickplace.csv`、`ORDER.md`（尺寸/层数/板厚/铜厚/阻焊/数量/SMT、三件套路径、嘉立创网页下单步骤、BOM 统计、BOM↔坐标位号交叉核对：`inBomNotCpl` / `inCplNotBom` / `cplNotSmd` / `bomNoLcsc`）。

**边界**：EasyEDA API 只有 `ManufactureData`（导出），没有任何下单/支付类；立创官方 MCP 只提供 BOM 配单页与现货下单链接（规则也写明不执行下单/支付/收货/开票）。所以自动化的终点是"三件套 + 参数表 + 下单清单"，登录/上传/计价/支付必须人工。
