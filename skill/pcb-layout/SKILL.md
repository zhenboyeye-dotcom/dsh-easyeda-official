---
name: pcb-layout
description: >-
  PCB布局、布线与制造审查。仅在任务明确涉及具体PCB、Layout、板框/机械约束、叠层、网络类与线宽间距、差分对/等长/阻抗、回流路径、电源完整性、铺铜、过孔、热设计、EMC、PCB DRC、DFM、Gerber或装配生产检查时使用，可适用于嘉立创EDA或其他EDA。不要因笼统的“设计规则”“检查”“DRC”触发；原理图电气问题和产品总体方案分别使用schematic-design与hardware-architecture；嘉立创EDA工程访问由easyeda-project选择V4本地文件、GUI或旧V3 Agent路线，本Skill负责PCB工程判断。
---

# PCB设计与审查

负责把已闭环的原理图、网表和机械约束转化为可制造、可装配、可验证的PCB。该 Skill 提供PCB工程判断，不直接操作嘉立创EDA。

## 路由与权限

- 原理图、器件引脚或外围电路尚未闭环：先用 `schematic-design`。
- 需要工程访问：由 `easyeda-project` 选择 V4 本地文件、GUI 或明确选择的旧 V3 Agent 路线。V4 文件生成同时读取官方 `easyeda-eprj3` 和 `easyeda-format`，不启动 Agent。
- 需要只读学习、完整审计或最终交付验收：同时使用 `easyeda-project` 的 quality-gates 模式。
- “学习、审查、检查、解释”默认只读；只有用户明确要求修改指定PCB时才允许变更。
- 单纯软件连接、daemon、CLI和导出操作不由本 Skill 接管。

## 模式

- **设计模式**：从已确认网表和约束完成规则、布局、布线、铺铜和制造准备。
- **审查模式**：检查已有PCB并给出有证据的问题，不自行移动、布线、重铺铜或保存。
- **规则模式**：回答具体PCB规则时，先确定接口标准、板层、板厂、铜厚和实际叠层，避免给出脱离上下文的固定数值。

## Step 1：冻结PCB输入

开始前确认：

- 原理图/网表版本、封装和 Pin→Pad 映射已闭环。
- 板框、安装孔、板边接口、禁布区、外壳、高度和装配方向。
- 层数、铜厚、板厚、材料、目标板厂能力及阻抗叠层。
- 电源轨、电流、关键环路、差分/时钟/模拟/RF网络和测试需求。
- 单/双面装配、焊接工艺、可维修性、成本和制造输出要求。
- 准确目标工程、PCB文档和允许动作。

**完成标准：**没有用猜测替代板框、连接器方向、叠层或制造能力；PCB输入与原理图版本一致；修改边界明确。

## Step 2：建立约束和规则

从实际制造能力和电气需求派生规则，而不是照搬其他板：

- 线宽/间距、过孔/微孔、环宽、阻焊桥、铜到板边和爬电距离。
- 网络类：普通信号、电源、敏感模拟、高压、大电流、差分和等长组。
- 网络类是批量分配规则的机制，不是电气正确性的替代品；若规则或网络类先在
  原理图中定义，更新到 PCB 时必须显式包含该变更，并在 PCB 中读回成员与规则。
- 受控阻抗：由接口目标、实际材料和叠层计算几何，并记录板厂确认值。
- 高速约束：阻抗、对内 skew、组内长度、过孔预算、参考面和换层回流作为一组验收证据。
- 电流和热：根据铜厚、温升、长度、过孔并联和散热条件计算，不只看线宽经验表。
- 特殊工艺：盘中孔、盲埋孔、金手指、半孔、阻抗、厚铜、拼板或柔性区。

**完成标准：**每条关键规则有网络范围、数值、单位和来源；实际叠层与EDA规则一致；没有低于板厂能力或接口要求的未解释例外。

## Step 3：完成布局

按以下优先级布局：

1. 板框、安装孔、固定结构、板边连接器和用户交互件。
2. 主芯片、存储、时钟、RF、隔离边界和关键模拟器件。
3. 电源入口、保护、转换器、储能器件和大电流负载。
4. 每个电源脚的去耦、电阻网络和其他卫星器件。
5. 普通接口、测试点、丝印和装配辅助。

按功能和信号流分区，但不为了视觉整齐破坏关键回路。验证连接器朝向、Pin 1、插拔空间、器件高度、散热、探针/烙铁可达性及底面净空。模块化板还要检查实际插合后的碰撞、供电和方向。

**完成标准：**机械锚点正确；关键器件和去耦形成短回路；功能分区、散热、装配和维修均可解释；无未分类重叠或高度冲突。

## Step 4：规划回流并完成布线

优先顺序由设计决定，通常为关键电源/功率环路、时钟和高速差分、敏感模拟、关键控制、普通信号，再处理其余电源和地。

检查：

- 每条高速或快速边沿信号都有连续参考面，不跨平面缝隙；换层处有合适的回流路径。
- 差分对全程保持同参考、同过孔结构和合理耦合；弯折、颈缩、焊盘和连接器不破坏约束。
- DCDC输入高 di/dt 回路、SW节点、输出回路和反馈采样满足器件官方布局指南。
- 模拟输入、参考和反馈远离开关节点、时钟、PWM和大电流回路。
- 大电流路径、过孔阵列、铜颈和连接器额定值满足最坏电流和温升。
- 电源/地分区服从真实回流，不默认切割地平面或用磁珠/0Ω制造“模拟地”。
- RF天线与匹配网络按模组/芯片参考设计和实际层叠处理；无RF电路时不套用RF规则。

**完成标准：**无未连接网络；关键网络的路径、参考面、回流、宽度、长度和过孔均有记录；不存在不可解释的平面割裂、细颈或长绕线。

## Step 5：处理电源、铺铜、热和机械

- 以电源树和电流预算核对铜面、走线、过孔、平面分割和回流。
- 检查每个去耦回路的 pin→cap→GND，而非只量元件中心距离。
- 评估热源、散热铜、热过孔、气流、温敏器件和外壳传热。
- 入口保护器件应位于物理入口侧，ESD/浪涌回路短、直、低电感。
- 丝印包含极性、Pin 1、接口、电压、方向和必要警告，装配后仍可见且不压焊盘。
- 查看底层时物理翻转板子或使用正确镜像视图；最后用3D检查装配方向、碰撞和可达性。

**完成标准：**电源和地连通、铜岛、热、保护回路、双面装配及机械问题均已分类；丝印与实际网络和连接器方向一致。

## Step 6：验证与制造输出

在获准修改 PCB 的任务中，每次影响铜皮、过孔、板框、网络或规则的修改后，先重建铺铜，再运行最终PCB DRC和相关检查。严格只读审查不重建或保存，缺少新鲜结果标为未验证。不要拿修改前的DRC结果作为完成证据。

最终验证至少包括：

- 网表/原理图同步、未连接网络和关键网络读回。
- DRC、布局/可制造性检查及每条警告的分类。
- 顶层、物理翻转后的底层和3D视觉检查。
- 板框、孔、尺寸、叠层、阻抗、Gerber、钻孔、阻焊、丝印和装配文件复核。
- BOM/坐标/装配图的位号、封装、面别、旋转和极性一致性。
- 坐标输出记录单位、原点/坐标基准、面别和底层镜像约定；并与 PCB 的位号、
  封装、极性和面别核对。

自动检查结论要与权威设计数据和实际视图互证；将发现分为确认问题、项目特例、检查器局限或待复核。

**完成标准：**重建铺铜后的最终检查无未解释错误；所有警告有处置结论；制造文件与已验证PCB版本一致；完成声明明确区分静态/DRC/视觉检查与真实制板、焊接和上电验证。

## 按需参考

只在对应任务出现时读取：

- 板厂能力、线宽间距、过孔和叠层：`references/design-rules.md`
- 差分、阻抗、等长和高速接口：`references/high-speed-guide.md`
- DCDC功率级PCB：`references/dcdc-design-guide.md`
- 完整PCB审查：`references/review-checklist.md`

`references/component-selection-guide.md` 和 `references/pcb-fundamentals.md` 不默认加载；器件/电路选择交给 `hardware-architecture` 或 `schematic-design`。参考文件中的固定数值、价格、免费打样和工期均须按当前板厂、项目叠层和日期重新核验。

## GitHub v1.1.1 PCB 融合规则

本 Skill 保留原有的布局、布线、热、机械、DFM、DRC 和制造交付内容，并吸收上游 v1.1.1 的运行时可验证规则。社区命令与设计经验按需读取插件内同级 `../easyeda-project/references/live/references/`；Agent 命令只用于明确选择的旧 V3 路线。V4 实操读取 [本地文件工作流](../easyeda-project/references/v4-local-workflow.md)，再使用两个官方 Skills：

- pcb.md：PCB 上下文绑定、读回、布线/过孔、覆铜、keepout、板框、同步和 mutation 后 reload 门。
- pcb-design-rules.md：JLC 工艺边界、推荐线宽/间距、过孔、电流、叠层、差分/USB、铺铜、丝印、Mark、拼板和 DRC 分类。
- pcb-layout-conventions.md：P0 机械锚点、P1 安全间距、P2 电源/高速/去耦、P3 回流、P4 热、P5 分区、P6 DFM、P7 收尾的冲突裁决顺序。
- auto-layout-sop.md 和 design-decisions.md：自动布局适用边界，以及层数、地策略、USB 架构、线宽档位和装配方式的可追溯决策。
- fab-rules-jlcpcb.json：只作为当前制造规则的机器可读候选；提交前仍需以目标板厂当日能力确认。
- practical-pcb-workflows.md：仅在当前 EasyEDA Pro 的板框/安装孔、规则同步、
  铺铜重建、DRC 或制造导出操作中读取；位于
  `../easyeda-project/references/live/references/`；其中保留可执行的经典菜单/鼠标路径，
  界面不一致时先视觉核对等价命令，不提供脱离项目的固定尺寸或线宽。
- manufacturing-and-bring-up.md：仅在制造输出、焊接辅助、实物调试或明确授权的下单准备时
  读取；与 PCB 操作补充位于同一目录，要求所有输出绑定同一已验证版本。

执行时新增以下硬约束：

1. 机械先行：先锁板框、安装孔、板边连接器、开口方向、高度包络、拔插/探针/烙铁通道，再放主芯片与关键回路；不能用电气能连通替代机械可装配。
2. 回路优先于中心距离：去耦按 pin→cap→via/plane→GND 的安装回路和叠层判断；DCDC 先锁输入高 di/dt、SW、输出和反馈回路；不能只用元件中心距离宣称有效。
3. 参考面和回流必须有证据：高速/差分/时钟检查连续参考面、换层回流、过孔结构、阻抗/长度和串扰间距；没有实际叠层时只能标为待确认，不给固定阻抗结论。
4. 铺铜/keepout 后重新读回：影响铜皮、区域、过孔、板框或规则的变更后，按官方流程重建铺铜；RF/天线禁布区必须覆盖所有相关层，不能只看顶层。
5. PCB 修改后强制取得新鲜状态：旧 V3 Agent 的 rip-up/route/delete/via/track 变更后按其文档执行 `easyeda doc reload`。V4 修改后重新读取目标文件；需要客户端重开／刷新时先解决未保存状态，不调用 Agent reload。随后检查网络／几何、重建铺铜并执行原生 DRC；旧读数不可继续作为当前证据。
6. 质量门不看单张截图：使用所选路线可用的网络／几何读回、原生 DRC 和布局检查；旧 V3 的 list/check/drc/layout-lint/layout-score 不作为 V4 必须调用的命令。格式校验另列结果，截图和 3D 辅助复核；skipped、超时和未知均不得当作通过。
7. 制造输出与版本绑定：Gerber、钻孔、BOM、坐标、装配图和 DRC 必须来自同一个已保存、已读回、已验证版本；完成声明要区分静态/DRC/视觉检查与真实制板、焊接、上电和 EMI 验证。


## 实战门禁（2026-12-17，ESP32-S3 摄像头板实测；详见 `../easyeda-official/references/LESSONS.md` §5）

1. **布局用真实焊盘尺寸**：`geom.json` 的 `bbox/bodyBBox` 不等于封装占地；用 `footprint.fullBBox` 或 `drc.pcbGeometry()` 的 `pads/footprints.rect`。USB-C 等连接器的大焊盘几何在本地 drc 里可能被低估（20×20 vs 51.18×11.81），密集区以客户端 DRC 为准。
2. **连接器方向/卡口先查手册**：TF-01A（C2889258）卡口在封装 -Y 侧——要朝板边外露；USB-C 开口朝板边；排针/模组插拔通道要留空。旋转摆放后位号（Designator）要移位避免压件。
3. **2.54mm 2×N 排针的布线容量**：100mil 间距/70.9mil 焊盘只剩约 29mil 间隙，过孔（24+2×6=36mil）塞不进；场内容量≈每列 1 条 + 一排 1 条横线。信号多时尽早分流到多个连接器/更小间距排针，或把部分信号放板外；设计阶段就核对。
4. **客户端 DRC（`PCB_Drc.checkDetailed()`）**：`clearance/minDistance` 单位是 **10 mil**（0.59843=5.98mil、1.1811=11.81mil）；`No Connection` 对通孔圆焊盘按圆内点、对走线按端点是否落在焊盘/过孔/同网线上判定，T 分支端点落在已布线上即可；同网 via-in-pad 允许、异网 SMD Pad-Via/Pad-Hole 违规；`Slot Region` 是封装 layerId=12 的 FILL 圆；Hole-Hole 需 ≥11.81mil。
5. **构建后不要改 Name**：`postfix_esch2.py --no-name`（改可见 Name 会让客户端 Import Changes 报 "PCB and schematic netlist does not match"；改 NET/位号位置/引脚号隐藏不影响）。
6. **多会话干扰**：调用客户端 DRC 前先关闭自己创建的旧 headless 会话（用户 GUI 会话永远不关）；关完可能把 CLI server 停了，用 `lceda-pro activate` 拉起、`lceda-pro doctor` 验证。同一工程存在多个 alive 会话时工程级工具报 `MULTI_SESSION`（.eprj3 双向同步，多写会互相覆盖）。
7. **铺铜**：2 层板建议铺 GND；铺铜后重读回并重跑 DRC。本地 DRC 的 D006（无铺铜）是 warn，不影响 0 error。
8. **几何质量门（0.5.0，`easyeda_pcb_metrics`）——DRC 通过不等于能交付**：DRC 只查间距/连通，查不出 90° 拐角、<0.5mm 碎段、过孔堆积、无铺铜、按键被挡。进入导出/交付前必须 `easyeda_pcb_metrics({process:"jlc-2layer"})` `passed:true`：`rightAngles90=0`、`otherAngles=0`、`arbitraryDiagonals=0`、`shortSegments=0`、`totalSegments≤800`、`totalVias≤40`、`viasPerNetMax≤2`、`viaInPadDiffNet=0`、`gndPourTopBottom`（顶+底覆铜）、`stitchingVias(GND 过孔)≥15`、`componentOverlap=0`、`componentOutOfBoard=0`（阈值可用 `limits` 覆盖并写明理由）。反例：ESP32-S3 摄像头板 3498 段/208 孔/3030 个 90° 拐角/2205 段 <0.5mm/无铺铜，DRC 却 passed——尺寸见 `../easyeda-official/references/LESSONS.md` §5.4。
9. **DFM 工艺档位**：开工时先定 `process`（`jlc-2layer` 默认：线宽≥5mil、孔径≥12mil、焊盘≥20mil、环宽≥5mil、铜到边≥10mil；`jlc-2layer-2oz`：6.5/12/20/5/10；`jlc-4layer`：4/8/12/5/10；来源 `mcp/process-profiles.json` ← `easyeda-project/references/live/references/fab-rules-jlcpcb.json`）。档位与板厂当日能力不符时先改档位再改板，不要用 `limits` 把 DFM 项关掉凑通过。
10. **机械约束（`mechanical.json`，单位 mil，与板框同坐标系）**：`keepouts:[{name,x1,y1,x2,y2,forbid:["tracks","vias","components"],except?:["J5"]}]` 表达屏幕/模组/天线投影禁布区（含 +5mm 手指/插拔余量）；`requiredOutside:[{designators:["SW1","SW2"],edgeMarginMil:150}]` 表达按键必须避开所有禁布区且靠板边可触及；`expected:[{d,x,y,tol}]`（0.6.0）期望落点；`allowOverhang:["J1"]` 放行有意伸出板框的连接器。放在工程目录或工程上级目录即被 `easyeda_pcb_metrics` 自动发现。**屏幕外形尺寸与安装方向必须问用户，不许猜**；没有 `mechanical.json` 时不得宣称"按键不会被挡"。
11. **整件/丝印/位号硬门与阶段机（0.6.0，`easyeda_pcb_metrics` / `easyeda_pcb_stage`）**：0.6.0 起 25 项硬门另含 `bodyOverlap`/`bodyOutOfBoard`（整件 bbox：`getPrimitivesBBox([primitiveId])`，含本体+丝印）、`silkOverlapPad`（丝印压别家焊盘）、`labelOverlapPad`（位号压别家焊盘；压自己焊盘为 advisory `labelOnOwnPad`）、`labelOverlapBody`（位号压别家本体）、`labelOutOfBoard`；`labelOverlapLabel`、`labelInKeepout` 为 advisory 不阻断。布局收口用 `easyeda_pcb_stage({action:"get"})` 看 `next`：进布线前 `set stage:"ROUTE"`（先重跑 metrics，layout 组 9 项全过才允许，否则 `STAGE_BLOCKED` + `failedGates`）；**stage ≥ ROUTE 后每次 `easyeda_invoke` 写操作都被写前校验拦截**（现场几何 hash 与检查点不一致自动重跑 metrics，组未过直接 `blocked:true, blockedBy:"easyeda_pcb_stage"`；只读 invoke 放行）。铺铜后 `set stage:"POUR"`（要 route 组过），验收/导出前 `set stage:"REVIEW"`（要 final 组过）。状态存 `~/.easyeda-gate/<sha1(工程路径)[:16]>.json`（不写工程目录）。出口 `easyeda_export`（gerber/pickplace）/`easyeda_order_pack` 强制 metrics `passed:true` 才落盘。**红线**：能从 mechanical.json / 网表严格推导的才做硬门，启发式只报 advisory 不阻断。
12. **独立复核（REVIEW 阶段一次）**：metrics passed 且 stage 到 REVIEW 后，开不带继承上下文的只读子 agent，只给 metrics 原始 JSON + DRC 结果 + 一句话板型目标（不给修改历史和结论）。按本清单逐条给 Blocker/Major/Minor + 位号/网名/坐标证据，末行 `VERDICT: pass|changes`。changes → 改完重跑 metrics 再开新子 agent；同一版连续两次 changes 停下问用户。子 agent 的 pass 只作记录，不替代 metrics / DRC 硬门。
