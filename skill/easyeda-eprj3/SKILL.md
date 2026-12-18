---
name: easyeda-eprj3
description: Create, edit, and verify EasyEDA Pro / 嘉立创EDA专业版 .eprj3 projects. The AI designs schematic placement and wiring as a senior electronics engineer and PCB placement and routing as a senior PCB layout engineer; scripts resolve libraries, write exact geometry and validate the result.
---

# EasyEDA Pro eprj3

**AI 决定布局与布线，脚本只负责写入与检查；布线必须由 AI 显式指定每一段的起点/终点（直线 + 45°），客户端自动布线（`eda.js route` / `startAutoRouting` / `autoRouting`）与任何自研寻路/网格路由器脚本默认禁用——只有用户明确说"用自动布线"才可作为备选，且不得把逐格 A* 的产物当交付。** 原理图的符号坐标、旋转、连线、标号、电源符号和跨页端口，以及 PCB 的板框、器件位置，均由你明确指定；自动布局仍然禁用。PCB 布线默认只有一种：`pcb.tracks`/`pcb.vias` 逐段显式指定（可复现、可评审）；若工程正在编辑器里打开，优先经 `eda.js run` / `easyeda_invoke` 用 `pcb_PrimitiveLine.create`/`pcb_PrimitiveVia.create` 在线增量落线（每步 save→读回→`easyeda_pcb_metrics`），不要离线重建整包导入。无论哪种，写完必须用 `easyeda_pcb_metrics`（90°/非45°/<0.5mm/段数/过孔/铺铜/机械）+ 本地 DRC（routed 模式）+ 网表比对复核。不要用自写搜索/排版程序替代布局工程判断。

## 工作流程

1. 确认功能、电源、接口、器件、机械边界、锁定位置、制造约束、层数及交付范围。仅有功能需求时先用 `intake.js check` / `resolve`；生成的是电路定义，不是可直接构建的布局。已有项目默认保留未授权变更的部件、板框和布线；局部编辑优先用明确的记录操作，不要用重建清空整板铜线。
2. 用 `build.js --geometry` 查看实际符号引脚、封装焊盘及所属网络，再编写布局。系统库器件可通过 EasyEDA 客户端解析并实例化；客户端只按给定坐标操作，不参与布局或布线决策。
3. **作为资深电子工程师完成原理图。** 按功能和信号流分块，电源与地的方向一致；按真实脚位、极性及参考电路，优先安排去耦、时钟、反馈、保护器件和连接器。用 `--geometry` 的 `sheetAt` 抄引脚绝对坐标，导线端点必须落在引脚上；跨页网络每页都要有端口（同名导线不会跨页）。近端连接用明确的正交折线；跨块/跨页使用同名端口与清晰的短线。分支显式共用端点；避免不同网络触碰、导线穿过符号、遮挡文字和漏连引脚。逐脚对照设计网表；NC 不得连线。只在已声明有对应设计要求时标注明确的电气约束。
4. **作为资深 PCB Layout 工程师完成 PCB。** 先固定结构件、连接器、禁布和锁定位置，再按电源、模拟、数字和高频分区。布置去耦回路、关键回流路径及互扰隔离。先处理时钟、差分、敏感模拟和大电流网络，再完成普通信号。布线只走一种：逐段指定铜层/宽度/路径/过孔写入 `pcb.tracks`（或经 `pcb_PrimitiveLine.create`/`pcb_PrimitiveVia.create` 在线落线），每根网先给折线点表（直线 + 45°），禁止 `eda.js route` 自动布线、禁止任何网格寻路脚本（`router2.cjs` 之类）。遵守用户给定的板框和制造能力，不擅自改板尺寸、层数、阻抗或安全距离。必须先核实叠层才能承诺阻抗；铺铜区域由 AI 规划，客户端仅执行明确区域的填充及验证。检查焊盘/层切换、回流连续性、过孔、板边、间距及可制造性；完成前跑 `easyeda_pcb_metrics`。
5. `build.js --plan` 预检，`build.js --report` 产出工程及检查结果。按 ERC、版面检查、原理图/PCB 网表比对、设计意图、DRC 的反馈修改自己编写的几何，再重验。若仍有飞线，报告其网络和阻塞原因，不能用 `--allow-drc` 或 `placed-only` 伪装完成。系统库模式的 `--plan` 不实际导入客户端，最终构建后再做完整检查。
6. 在 EasyEDA Pro 复核原理图和 PCB（客户端网表、DRC、截图；需要时进一步核验铺铜、叠层、SI/PI 和制造资料）。未执行的检查如实标明；本地检查通过不等于可投产。除非用户只要原理图或明确只要布局，否则交付完整布线。

### 本地已验证 vs 客户端必须复核

| 本地脚本已证明（有工具证据） | 客户端必须复核（本地无证据，不得声称已验证） |
| --- | --- |
| 网表一致：设计 ↔ 原理图 ↔ PCB 逐脚比对（E001–E007、netcheck、audit） | 回流路径连续性、平面分割与回流密度 |
| 连通性：引脚落导线端点、跨页有端口、flag/port 落位（写盘前预检） | 铺铜结果：实际填充、孤岛、与走线的间距 |
| 间距/线宽/板边/钻孔/环宽/丝印压焊盘/锐角（D001–D014，AABB 近似） | 真实客户端 DRC（阻抗规则、差分规则、生产公差） |
| 过孔几何与跨层连通（D004/D008–D010） | 叠层与阻抗、SI/PI、EMC |
| 器件体重叠/出板框（D013/D014，AABB） | 3D 干涉、装配空间、结构禁布 |
| 设计意图：极性、分压比+vref、差分对存在性（I001–I008） | 差分对间距/等长/阻抗、载流能力、压降、功耗与热 |

**已知限制**（写进交付说明，不要隐瞒）：`pcb.place` 只能摆顶层（底层贴装需在客户端翻转）；`pcb.tracks` 只支持正交/折线，无圆弧与泪滴；D012 只拦 <45°（60°/75° 合法）；底面器件的焊盘坐标未做镜像换算——有底层件的板以客户端 DRC 为准；铺铜由 AI 规划区域、客户端填充并验证。

**布线路径**（默认只允许 ①；写出的铜都过 `easyeda_pcb_metrics` + 同一本地 DRC 复核）：① `pcb.tracks`/`pcb.vias` 显式声明（可复现、可评审），或经 `eda.js run` / `easyeda_invoke` 用 `pcb_PrimitiveLine.create`/`pcb_PrimitiveVia.create` 在线增量落线（读焊盘用 `pcb_PrimitivePad.getAll`、`__CLI__.args` 传参）——注意在线改的铜不在 `design.json` 里，`--force` 重建会丢失，交付前先跑 `drc.js`（routed 模式）确认连通与间距；② `node scripts/eda.js route --dir <p>` 客户端自动布线：**仅当用户明确要求自动布线时使用**；③ 自研寻路/网格路由器脚本：**禁止**（实机反例见 `../easyeda-official/references/LESSONS.md` §5.4）。

```bash
node scripts/build.js --design design.json --dir <project> --geometry
node scripts/build.js --design design.json --dir <project> --plan
node scripts/build.js --design design.json --dir <project> --report build.json
node scripts/netlist.js --dir <project> --design design.json --audit
node scripts/report.js --dir <project> --design design.json --report build.json
```

- 几何字段、坐标、迁移与例子：[docs/ai-layout.md](docs/ai-layout.md)
- 电路定义、库、符号/封装、生成器：[docs/build.md](docs/build.md)
- 规则与检查：[docs/checks.md](docs/checks.md)；记录格式：[docs/format-reference.md](docs/format-reference.md)
- 客户端库、网表、截图、铺铜：[docs/cli.md](docs/cli.md)
- 保留已有工程时的增量操作：[docs/workflow.md](docs/workflow.md)

## 本插件补充（实测版 v0.3.1，2026-12）

- **原理图交付可读性（硬要求）**：去耦/旁路/上拉/下拉/滤波/限流等归属型无源件必须与所服务芯片同页同框、紧邻其引脚、用可见导线接入该脚电源/信号，并在框说明写明归属与 PCB 贴放位置；禁止把去耦电容集中成与芯片分离的“去耦电容组”孤立块。见 `lceda-sch-rules` SCH-PL-08/13 与本插件 `easyeda-official/references/LESSONS.md`。
- `scripts/build.js` 含 port.dir 自动推断补丁（按落在端口端点的导线方向确定端口朝向）；换用上游原版 build.js 会全朝右。
- 构建后跑 `python scripts/postfix_esch2.py <proj> --design design.json`（官方 build 的 hideLabel 在本客户端无效，需要隐藏 wire NET 标签、同步 Name 为设计值、可隐藏密脚位号/移动位号）；随后 `validate.js` 与重载回读。
- `--schematic-only` 需 design 显式 `pcb: false`（无 board 校验）；ERC 用 `node scripts/erc.js <proj> --design design.json --no-pcb`。
- 禁止对用户正打开的文件夹工程跑 `--force` 重建；先关闭或建到 scratch 目录。


## 实战门禁（2026-12-17，ESP32-S3 全链路实测；详见 `../easyeda-official/references/LESSONS.md` §5）

- 构建顺序：`build.js --force` → `postfix_esch2.py --no-name`（**不要改 Name**，否则客户端 Import Changes 报网表不匹配）→ `validate.js` → 清掉旧 headless 会话 → 客户端 `PCB_Drc.checkDetailed()`（state=passed 且 totalCount=0）→ `easyeda_export`（gerber/bom/pickplace）。
- 多会话存活会让客户端 DRC 报“没有相关订阅”；关会话后 CLI server 可能停，用 `lceda-pro activate` 重启。
- 布局用 `footprint.fullBBox`/真实焊盘；连接器方向查手册（TF-01A 卡口在 -Y 侧）；2×N 排针场过孔放不进（36mil>29.2mil），需控制信号数或分流连接器。
- `pcb.mode=routed` 时即使 tracks 为空也会查 D004 连通；客户端 DRC 里 `clearance/minDistance` 单位是 10 mil。
