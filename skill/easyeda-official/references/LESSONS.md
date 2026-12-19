# 实机经验（LESSONS）— EasyEDA Pro 4.1.128 + 本插件

> 2026-12 在真实 ESP32-S3 摄像头开发板项目上实测沉淀。写给未来的 AI/工程师：先读这里，少走这些坑。
> 环境：嘉立创EDA专业版 V4.1.128（`C:\Program Files\lceda-pro\lceda-pro.exe`），Windows，`easyeda-eprj3` 离线构建 + 官方 CLI `lceda-pro` 无头会话。

## 1. 原理图交付可读性（用户评审打回的真实原因）

**问题**：把 5 颗去耦电容集中画成一个"3V3 去耦电容组"块（只用 power/ground flag 悬挂），与 ESP32 主控块分离在另一页/另一块。用户（硬件工程师视角）评审意见：
> "你画的原理图最后还是需要用户观看的，你这样画，用户怎么看得出来你电阻是去哪里的耦、到 PCB 布局时应该放在哪个引脚，用户只是需要你画原理图、不需要 PCB 怎么办，不符合专业的原理图要求"

**结论（已写进 `lceda-sch-rules` SCH-PL-08/13、SCH-BX-10、SCH-AP-08/09 与 `schematic-design`）**：
- 去耦/旁路/上拉/下拉/滤波/限流等"归属型"无源件 = **就近 + 可见连线 + 归属说明**三件套：
  1. 与所服务芯片**同页同框**、紧邻其电源/信号引脚；
  2. 用可见导线接到该引脚的电源轨/端口或信号端口（形成可见 `pin→cap→GND` 回路），不能只靠悬空 flag；
  3. 框标题/说明写清"位号 → 服务器件与引脚号 + PCB 紧贴该脚放置"。
- 禁止：与芯片分离的"去耦电容组/去耦阵"孤立块、归属不明散件、把去耦件丢到另一页。
- 原理图是**给用户看的交付物**（用户可能只要原理图不做 PCB），不是只给 netlist/PCB 用。
- **2026-12-18 二次打回（ion-meter 主控板）**：第一版 `01_MCU核心` 把 ESP32-S3 的 32/32 已用脚左右两列等高直出、只挂网络符号，外围件被拆成上下两条分散的电阻电容行。用户明确打回：整页没有功能框图与摆放说明，只是把网络名整出来，完全没法看，也看不出哪个电阻给谁去哪。根因：① 没有实际加载 canonical `lceda-sch-rules` / `schematic-design`（`tools.skill` 命中的是 `~/.agents/skills` 旧拷贝，旧内容没有 0.6.1 门禁）；② 先写 `icCode` 全脚 fanout helper 再给电路套框，器件按类聚堆；③ 未先交 2–4 分区框坐标 + 标题 + 归属表 + 信号流就放件。修复（0.6.1 硬门）：主 SKILL 的 SCHEMATIC 阶段门 + 0.6.1 `check_sch_rules.py`（每框标题/说明缺失 ERROR、无归属提示 WARN、U* 全脚直连符号 WARN SCH-WR-05）+ `lceda-sch-rules/references/VISUAL-REVIEW-CHECKLIST.md` 人工目检；每页完成 = checker 0 ERROR + 原生 ERC/DRC passed + 截图审图。**先图后件：先页计划 → 框/标题/说明 → 外围件与归属无源紧贴所服务引脚 → 连线**；禁止先写全脚扇出脚本，禁止把大 IC 的引脚不分功能排成两列等高清单。

**2026-12-18 评审补充（符号朝向）**：01_MCU核心 重画后用户仍指出「C1 的那个、C3 的 GND、C5 的 GND」要翻转。复查发现不是 2 个：C1–C5 五颗电容右侧 GND 全是 rot270°（三横杠从宽到窄朝导线里伸），C1 3V3 是唯一 rot180° 反向端口。根因：icCode 把右端 GND=rot270、左端 NetPort=rot180 写死，C1 3V3 为左上避让也用了 rot180；只验证连通/碰撞，没按符号内嵌 POLY 几何看朝向；checker 当时只查连通、原生 DRC 不查视觉朝向，人工审图也漏看。修复：5 个 GND 270→90、C1 3V3 180→0，anchor/wire 未动；新增 SCH-NF-10（POLY bbox 中心与入线向量点积>0.5 即 ERROR）+ SCH-AP-11 + checklist A13；旧页 03 立刻被抓 8 处。**任何通用 fanout helper 必须按入线方向推导符号 rotation，不得写死方向；改完挑左右/上下各一处局部放大目检。**

**2026-12-19 第三次打回（人类画法）**：用户给出两张对照图——每颗去耦电容各自挂 3V3 与 GND 的「翅膀式」 vs 一个 3V3 端口/一条电源轨 + 一条地轨把多颗电容并在一起共用一个 GND；并指出同类可见文字重叠（标题/说明压字）。根因：0.6.1 只检查单件归属和不压线原则，未检查同框同网二脚件的拓扑，也没有统一的可见文字 bbox 相交检查；helper 给每颗小件按 pin±5 各自挂一对网络符号，网表正确但不符合人类阅读习惯。修复（0.6.2）：新增 SCH-WR-11（同框共享同一对无序网络的 ≥2 个二脚件，按 wire+net symbol 并查集必须共轨直连）+ SCH-AP-12；新增 SCH-LB-11（Designator/Name、可见 wire NET 名、TEXT 按 0.82 宽度的估算 bbox 相交 >1.5 即 ERROR）+ SCH-AP-13；checklist A14/A15、单测增至 14 项。存量 01–03 首跑分别 1/2/7 组 SCH-WR-11，需要重画。

## 2. 工程构建与重建

- **不要对用户正在编辑器里打开着的文件夹工程跑 `build.js --force`**：会整个重写目录并触发编辑器 folder-recover，产生重复 Board/合并损坏（实测 4 个 Board、9 个 Sheet、validate 19 errors）。安全顺序：让用户关闭该工程 → 重建 → 用户重新打开；或先建到 scratch 新目录，确认后再"另存/复制"并打开；或在编辑器内用 Source API 增量改。
- `--schematic-only` 也需要 design 里有 `pcb: false`（否则报 `PCB needs explicit board.width and board.height`）；有 `pcb` 时按完整 PCB 校验。
- ERC 用 `node scripts/erc.js <proj> --design design.json --no-pcb`（`--design` 规则匹配时才会对照设计检查；`--no-pcb` 必填，否则 ERC 因无 PCB 失败）。
- `ATTRMATCHCODE` 是警告（库 Name 与设计值不同），改名值后出现属正常；不是错误。
- NC 引脚：`pins` 里显式写 `"NC"`；build 会写 NC 标记并跳过连通性检查，D007 排除 NC 引脚。未分配给某网＝悬空错误。

## 3. 本插件对 `easyeda-eprj3` 的补丁与后处理

- **`build.js` port.dir 补丁**：官方 authored-layout 不传 `port.dir`，所有网络端口默认朝右。本插件版 `build.js` 会按落在端口端点上的导线方向自动推断 `port.dir`（水平/垂直/反向均可）。若换用上游原版 build.js，端口朝向会全错。
- **`scripts/postfix_esch2.py`**：build 后必跑。本客户端 build 的 `hideLabel` 无效（wire NET 标签仍显示，因为 `sch_PrimitiveAttribute.getAll()` 不返回 NET 属性）；直接改 `.esch2` 把 `ATTR key=NET` 的 `valueVisible` 置 false（网络名保留，网表不变）；同时把可见 `Name` 同步为设计 `name`（否则 100nF 显示成库 MPN `CC0603KRX7R9BB104`）；可隐藏 16P USB-C 等密脚位号（`--hide-pinnum J1`）、移动位号（`--move SW1:1002,288`）。
  ```
  node scripts/build.js --design design.json --dir <proj> --schematic-only
  python scripts/postfix_esch2.py <proj> --design design.json
  node scripts/validate.js <proj>            # 或 easyeda_format_validate
  ```
- **screenshot 返回的是 zip**：`eda.js screenshot --dir <proj> --out <dir>` 每个页面输出一个 zip（内含 `SCH_Schematic1_<n>-<page>_<date>.png`），需解压后查看。
- `resolve` / `--geometry` 的引脚热点 = pin 的 (x,y)（在符号轮廓边界上也可能在内部）；引脚落点必须精确等于导线端点。

## 4. 其它实测坑

- `TF_A`（C2889258，TF-01A）引脚 y 从 40（pin1）递减 10 到 -50（pin9），不是等距从 30 起；连错会报 "wire endpoint touches <另一网>"。
- 16P USB-C（C165948）官方符号 10-mil 密脚，位号 `A1B12` 等本身就会互相压字：只有隐藏 Pin Number/接受密排两种选择，这是库符号固有，不是布线问题。
- 多根同名/异名导线在同一坐标接触会报 `contact at (x,y)`（不同网短路）；T 型分支点要放在**已有导线的端点**（折点）上。
- 器件与端口/标志的"文字占用带"会参与 L001/L002/L006 检查（x-10..x+36, y+16..y+34），放件时留足；块标题在 (x1+10, y2-20)、说明在 (x1+10, y2-40)。
- 构建失败 "client import did not create N part(s)"：通常是有多条存活 headless 会话；关闭自己创建的 `lceda-pro session close --session <id> --destroy` 后重试（**切勿关闭用户会话**）。
- 未做 PCB 时 build 里 `board`/`pcb` 可省，但用 `pcb:false` 明确声明"仅原理图"。
- 需要"引脚引出+Type-C 烧写"的开发板：USB-C 原生 USB（GPIO19/20）+ CH340C 可选；2×10 扩展排针 + 4P OLED/I2C 排针是用户认可的"开发板"基本配置。


## 5. 原理图→PCB 全链路与客户端 DRC（2026-12-16/17，ESP32-S3 摄像头板 2800×1800mil 2 层）

### 5.1 构建与客户端校验的顺序（血泪顺序）
1. `gen.js` 生成 design.json（原理图 + 可选的 pcb.place/tracks）；`pcbmerge.py` 拼 board/pcb 字段。
2. `node scripts/build.js --design <d> --dir <proj> --force`（45 件约 2–3 分钟；--schematic-only 走原理图快路径，PCB 阶段需真实 board 尺寸）。
3. `python scripts/postfix_esch2.py <proj> --design <d> --no-name`（见 5.2；**不要再用 Name 改名**）。
4. `node scripts/validate.js <proj>`。
5. 客户端 DRC：`node scripts/eda.js run --dir <proj> --pcb --file drc_raw2.js`，脚本里 `const r = await extensionApi.PCB_Drc.checkDetailed();` 输出 `state`/`totalCount`（注意 `eda.js run --pcb` 已预置 `pcbs`/`READY_HELPER`，不可重复声明）。**先 `easyeda_close` 掉自己以前建的 headless 会话**，多会话存活会报 `扩展 API 不可用…没有相关订阅` 或 `SERVER_SHUTTING_DOWN`；用户 GUI 会话（origin=user）永远别关。关掉全部会话后 CLI server 可能停：`lceda-pro activate` 重启、`lceda-pro doctor` 看 connected。
6. 截图：`eda.js screenshot --dir <proj> --out <dir>` 输出 zip（内含全部页 PNG），`--doc pcb` 出 pcb.png；用 python zipfile 抽出。

### 5.2 postfix 的 Name 改名会让客户端 "Import Changes 网表不匹配"
- 现象：build 后 `postfix_esch2.py` 把原理图可见 `ATTR key=Name` 改成设计值（如 100nF），客户端 PCB DRC 立刻报 `Import Changes Netlist Error: PCB and schematic netlist does not match`。
- 二分：只改 net / 只改 move / 只改 pinnum 都 passed；**唯一根因是 Name**。试过改 PCB COMPONENT.attrs.Name、PCB device-level ATTR Name、DeviceName JSON.name 均无效（客户端比较的字段不在这些位置）。
- 结论：`--no-name` 保留库设备名（100nF 会显示成 CC0603KRX7R9BB104），换稳固的 100nF 方案：在 BOM/设计说明里给值，或选库名更友好的料；**不要 build 后改 Name**。

### 5.3 客户端 DRC 规则实测（`PCB_Drc.checkDetailed()` 的 failedItems）
- `clearance`/`minDistance` 单位是 **10 mil**：0.59843 → 5.98mil、1.1811 → 11.81mil、0.6929 → 6.93mil。别按 mm 读。
- `No Connection` 有两类：TH Pad（圆焊盘，只查 pad 圆内点，**矩形 bbox 四角不算**）和 Track（走线端点在别人的焊盘/通孔上但没连到自己的网）。别用 bbox 判断铜连接。
- `SMD Pad-Via`/`SMD Pad-Hole` 违规在 **异网** 时；同网 via-in-pad 允许；但布局阶段尽量不用 via-in-pad（焊接漏锡）。
- `Slot Region` = footprint 里 layerId=12 MULTI 的 FILL 圆（USB-C 定位槽）：走线中心距圆心 ≥ (r+clearance+width/2)（w20→33.62mil，w10→28.62mil，via→35.62mil）。
- `Hole-Hole` 报最小 0.921 需 1.1811 → 通孔/过孔间距 <11.81mil 违规（两 via 间距太近）。
- 本地 `drc.js` 的 `pcbGeometry()` 会低估 J1 USB-C 大焊盘（20×20 vs 实际 51.18×11.81 多边形），常规 2 端 R/C 焊盘无此问题 → 修 FPC/连接器密集区时以客户端 DRC 为准。

### 5.4 反例：`router2.cjs` 自研网格路由器 —— "3498 段 / 208 孔 / 0 冲突"是事故不是成绩

> **2026-12-17 更正**：本节原文把下面这套 5mil 网格 A* 路由器写成成功经验，随后被用户当场打回（"不自己布线，用脚本自动布线，全是直角拐弯，一堆过孔，按键被屏幕挡住"）。**这套做法已禁止**：任何逐格寻路脚本（含 `router2.cjs`）、`startAutoRouting`/`autoRouting`/`importAutoRoute*` 都不得作为默认布线手段；布线 = AI 亲自给出每根网的折线点表（直线 + 45°）后用 `pcb_PrimitiveLine.create` 落线，并用 `easyeda_pcb_metrics` 逐轮卡门。

- 实测伤害（会话 `a76692d6`，`easyeda_pcb_metrics` 读回）：**3498 段 / 208 过孔 / 总长 2855mm**；**90° 拐角 3030 个、45° 拐角仅 55 个、任意角 27 个**；**2205/3498 段短于 0.5mm**（中位段长 0.254mm）；**无任何铺铜**（GND 靠 196 段/222mm 走线，GND 过孔 10 个 < 缝合 15）；**121 段线穿 J5 2×20 排针场**、79 段穿 J2 摄像头插座场、U2 模组本体下方 626 段 + 39 孔；**3V3 单网 15 个过孔**。客户端 DRC 却 `passed`（0 违规）——这就是"DRC 过 ≠ 能交付"的活证据。
- 根因：5mil 网格 4 向 A* 只能一格一格吐线段，45° 与合并根本不在它的表达能力里；容量 2 层 + 逐轮升 penalty，最后必然靠堆过孔与绕远换连通。
- 保留仍然有效的工艺结论（与路由器无关）：
  - 2.54mm 2×N 排针 70.866mil 焊盘在 100mil 间距下只剩 29.2mil 间隙，**过孔（24+2×6=36mil）塞不进焊盘间**；场内 ≈ 每列 1 条竖 + 每排 1 条横，信号超了就分流到多个连接器 / 改 1.27mm / 减信号。设计阶段就把排针容量算清。
  - 2 层 1oz 标准工艺（`jlc-2layer`）：线宽 ≥5mil、孔径 ≥12mil、焊盘 ≥20mil、环宽 ≥5mil、铜到边 ≥10mil；推荐信号 10mil / 电源 20mil / 过孔 12–24mil。
  - 客户端 DRC `No Connection` 对"轨道端点落在焊盘/过孔/同网轨道上"判定严格（T 分支要端点落在已有线上）；这是 DRC 的语义，不是允许堆过孔的理由。
- 现在的正确工具链：`easyeda_pcb_metrics`（几何+DFM+机械硬门；90°=0、非45°=0、<0.5mm=0、段数≤800、过孔≤40、单网≤2、双面 GND 铺铜、缝合孔≥15、器件重叠/出框=0、via-in-pad、DFM 档位、mechanical.json）+ `easyeda_drc`（间距/连通）+ `mechanical.json`（屏幕投影/按键可达/天线禁布区）。二者都 `passed` 才允许导出/下单。

### 5.5 布局/原理图评审要点（用户两次打回）
- 去耦电容必须在芯片同页、靠电源引脚、有可见连线/网络名 + 块描述写明"位号 Cx 服务 Ux 的 VDD/引脚号，PCB 紧贴该脚"；禁止独立的"去耦电容组"。
- 用户空间小/只看工程：块分区用虚线框 + 标题 + 说明（x1+10,y2-20 / y2-40；A4=1170×825、A3=1680×1170）。
- 开发板必备：Type-C 烧写/供电 + 2×20 扩展排针（全部可用 GPIO + 3V3/5V/GND）+ 4P I2C 排针 + BOOT/RESET 按键 + 状态 LED。
- 丝印/位号：SW1/SW2 旋转 180° 后位号要移开；TF 卡开口方向要查 datasheet（TF-01A 卡口在 -Y 侧，建议朝板右边）。
- 外购模块（OV2640 模组）立创无货时：设计 2×9 排母 C359962 的插槽，BOM 标注"无货，需客户确认/淘宝替代"，并给出 24P FPC（C2856831）备选；**无货件停下问客户，不擅自替换**。
- 全板 Python 校验器值得做：`checkplace.py`（真实焊盘 fullBBox、连接器方向、丝印/板边/焊盘间距）+ `conn_check.py`（按圆/矩形真实铜形做岛屿连通，比 bbox 近似准）。
