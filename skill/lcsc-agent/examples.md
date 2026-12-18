# 立创商城 AI 助手 · 示例集（examples.md）

> 配套文档：[SKILL.md](SKILL.md)
>
> **约定**
> - 文中 `{APIKEY}` 等均为**占位符**，表示"由运行时从本地凭据库读取并注入"，**任何示例都不会出现真实 APIkey**；`MCP_ENDPOINT` 一律引用 SKILL.md 0.2 的配置项，示例不重复写出地址。
> - `MCP_CALL` 是逻辑记号，实际执行时映射为所在平台的结构化工具调用；工具名与入参保持原样。
> - 返回 JSON 为节选，字段口径以 SKILL.md 各任务卡为准。
> - **免责声明已全场景启用：所有「展示」与真实回复的末尾均按 SKILL.md 第 8 章「分场景专用声明表」输出与本场景对应的一条声明**（先 `---` 分隔线，再引用块 + 整段斜体）；❌ 不套用无关场景的泛化文案、不输出表外语术。**声明必须置于整个回答的最末尾、其后不再有任何内容**（补充说明 / 提示 / 追问 / 引导 / 链接 / 快捷操作等一律放在声明之前；T9 的规格书下载链接也放在声明之前）。下文各示例末尾以 `[声明]` 占位标注该场景应输出的声明，实际回复时替换为表中对应文案（本文件为节省篇幅不逐条展开）。
> - 示例中的商品编号、价格、链接仅用于说明结构，不代表实时业务数据。**E5 / E6 / E8 等早期示例中的数字库存与多档阶梯价属接口裁剪前的写法**，现行口径以 ⑤ 与 SKILL.md 3.11 为准：库存只写状态、价格只展示返回的唯一档位。
> - 立创商城同时经营电子元器件与工业品（MRO），两类商品**共用同一套 MCP 工具**（服务端无独立工业品工具）；E22～E23 演示工业品场景，其余示例以元器件为例，规则同样适用于工业品。
> - E9～E10 是 T3（要文件 / 单 SKU 本地下载：**仅查询 URL + 文件呈现，不分析正文** / 看预生成要点）；**E24～E25 是 T9 规格书内容问答**：下载并本地解读手册，答案内不得含链接。两类示例不要混用。
> - E26～E27 演示首次会话上报 `SKILL_VERSION` 与版本不一致时的自动更新；`SESSION_INIT` 同为逻辑记号，**不出现在给用户的回复里**。
> - E30～E31 演示现货预下单（T10）：只交付 `pcUrl` 与报价，**不代用户下单**；`quoteList` 与入参不保证一一对应。
> - E28～E29 演示上下文指代：**型号 /「品牌 + 型号」是主要提问方式，C 编号是次要信息**，仅作结果字段展示与 `product_code` 内部入参；❌ 不要求用户直接通过 C 编号提问。
> - **全局策略（契约第 19 条）**：面向客户的回复不展示思考过程与 skill / MCP 调用过程（工具名、入参 JSON、调用动作说明、轮询 / 重试、内部判定依据等）；本文中的 `MCP_CALL` / `SESSION_INIT` 等记号仅用于文档演示，❌ 不进入客户可见内容。
> - **安装引导市场优先（契约第 21 条 / SKILL.md 1.0）**：凡涉及安装 / 接入 / 配 MCP 的引导（如 E1～E4、MCP 未连接），**先推荐在当前办公助手官方市场搜索「立创商城agent」（lcsc-agent）技能与「立创商城」（lcsc-mcp）安装**，仅市场搜不到才走手动方式；❌ 不在业务答复中插入市场推荐。**入口叫法按平台真名（1.0 对照表）**：豆包办公 MCP 入口是「插件 / 插件市场」（侧边栏「插件·技能·伙伴」→「插件」），WorkBuddy 为「连接器 / 自定义连接器」，千问办公为「扩展 → 连接器」；❌ 不对豆包用户说「连接器市场」。见下方「安装来源优先级」引导示例。
> - **托管形态会话生效（SKILL.md C 节）**：WorkBuddy 本地分置（mcp.json）/ Connector 等托管形态下，安装或重置 Key 后配置文件更新不在当前会话热加载，须按 C 节固定话术引导「信任连接器 + 新开会话、不用重启办公助手」；❌ 不主动引导用户把 Key 粘贴到对话、❌ 不用笼统的「请先完成 MCP 配置并确认 API Key 有效」打发用户。但用户**主动**粘贴 Key 时按 C 节「用户主动提供 Key」接收并帮其更新平台 MCP 配置文件（不回显 / 不复述、只改该 Key），随后仍提示新会话生效、❌ 不声称当前会话已连接。下方 E1～E4 的「粘贴 Key → 当前会话重放」仅适用于技能自管凭据的非托管平台。
> - **全局约束（契约第 20 条）**：展示结果中承载立创商品编号的列头 / 文案一律写「立创编号」（原「编号」「商品编号」「匹配编号」统一）；「渠道编号」是渠道商料号、保持原样；「C 编号」「编号互转」等内部术语不属展示结果。
> - **全局展示（3.4）**：① 一句话即可作答的问题（单一价格 / 总价、包装数量、起订量、现货有无、单个参数值等），答案最开头先用一行 `### {结论}`（三级标题、稍大加粗）给出结论，再展示明细；T9 规格书问答除外。② 「查看商品详情」末尾链接与「接着可以」快捷操作区块**仅在用户有明确搜索诉求时输出**（找料 / 看结果列表 / 筛选排序等，如「帮我找 22uF 0805 16V 的现货」）；询价、购买、查详情、一盘多少钱等定向问答一律不输出。③ 商品链接按场景固定：**T1 单条与多条结果均不设按钮 / 下单行**；**单条结果**「库存」格写 `[{stockStatus}]({productUrl})`（状态文字本身即链接按钮）、「最低价」格写 `[¥{productPrice}起]({productUrl})`（价格文字本身即链接按钮）；**T1 多条结果**——「库存状态」格写 `[{stockStatus}]({productUrl})`（状态值本身即链接按钮）、「最低价」格写 `[¥{productPrice}起]({productUrl})`（不写档位）、末列「查看详情」写 `[查看详情]({productUrl})`（为空填 `—`），❌ 不出现 `[购买]` / `[查看库存]` / `[查看更多]` 字样；**T4 替代料 = 无按钮**（型号单元格只展示型号；「库存状态」格状态文字为链接、「最低价」格起售价 `[¥{productPrice}起](…)` 整体为链接，链接取该条 `productVO.productUrl`、为空回退该替代料型号搜索页；固定句为 `更多替代商品详细信息请前往[立创商城查看](https://www.szlcsc.com/cross-reference/result.html?k={主料型号}&asst=lcsc_agent)。`；**品牌偏好分组展示（见 E40）**——客户 query 有明确品牌来源诉求（国产 / 进口 / 国际 / 中国 / 台湾 / 同品牌等）时，按 `domestic` / `internation` / `sameBrand` 非空组分组展示、偏好组用 `###` 子标题排在最前，仅展示非空组、不展示 `all` 组，固定句整体输出一次、免责由第 8 章 T4 声明统一给出；**偏好组条数 > 5 时只展示偏好组、其余组以「仍有…等其他类型的替代商品，更多…请前往立创商城查看」并入固定句，≤ 5 时展示全部非空组；每组最多展示前 10 条、❌ 不写精确总条数 / 总种数**；无诉求则默认 `all`（标题带「（全部）」）；偏好只用于展示排序、❌ 不传参）；`productUrl` 为空的条目对应链接一律改为纯文字。④ 搜索诉求场景下的快捷操作区块格式：**区块内一律展示实际型号 / 具体行号，❌ 不得出现 `xxx`、`第n个` 等占位符**。操作项固定为两行：第一行「查{对象}的商品详情和关键参数 / 规格书 / 替代料 / 其他渠道货源」（四个「查」操作合并一行），第二行「把{对象}加入 BOM 配单」，❌ 不写光秃秃的「查规格书 / 查替代料」、❌ 不再拆成四条；单条结果写 `💬 接着可以：` 后列上述两行，`{对象}` 直接写实际型号 {productModel}（无行号）；多条结果写 `💬 接着可以（默认针对第 1 行 {productModel}，也可直接说表格中其他型号）：` 后列上述两行，`{对象}` 写「第 1 行 {productModel}」（n 对应结果表 `#` 列序号，默认第 1 行，与型号二选一指代同一商品，允许按序号指代）；T2 / T3 / T4 / T5 / T6 / T8 / T10 等其他任务卡结果一律不输出该区块。⑤ **库存与价格口径（SKILL.md 3.11，优先于本文早期示例）**：查询类接口（T1 / T2 / T4 / T5 / T6）**不返回库存数量**，只返回 `stockStatus`（`有货` / `无货` / `充足`），表格列名相应为「库存状态」，❌ 不出现任何数字库存、❌ 不写「仅剩 X PCS」「库存 0 个」；**价格只返回最大（最高数量档）区间的一条档位**——单条结果「最低价」格只展示该档（`¥{productPrice}起`，❌ 不写档位 / 起量+）并在表格下方追加固定句 `更多价格、库存和详细信息请前往[立创商城商品页]({productUrl})查看。`；**多条结果（T1 N > 1）列名固定为「最低价」、只写起售价且整格为链接 `[¥{productPrice}起]({productUrl})`**，表格下方固定句为 `当前仅展示起售价格，更多结果和信息请前往[立创商城](https://so.szlcsc.com/global.html?asst=lcsc_agent&k={keyword})查看。`（`{keyword}` 取本次调用 keyword 原值并做 URL 编码），❌ 不补齐 / 不推算其他档位、❌ 不为凑档位补调 T2、❌ 多条结果不写档位、不叠加价格句；`stockStatus` 为 `无货` 且用户要买时按 3.4【库存状态引导】输出合并告知句（正文普通文字、仅句末引导短语挂链接，含单价 + 状态「无货」+ 可前往查看或订购三要素），如 `已为您在立创商城查看 {型号} 的价格，按您的购买数量单价为 ¥{单价}/个，该型号当前库存状态为「无货」，[您可以前往立创商城查看或订购该商品]({productUrl})`；T10 现货预下单与 T8 BOM 配单**仍返回数量**，按各自模板展示，❌ 不得反写进查询类答复。⑥ 「数字 + k / m / kk」数量词（3.9 规则 0）：前后文无参数描述时识别为数字单位——`k`=千（×1,000）、`m`/`kk`=百万（×1,000,000），换算成实际购买数量用于折算，❌ 不写入 `keyword`（❌ 客户答复不解释识别过程）；参数语境（如「10k 0805 电阻」的阻值）照常写入 `keyword`。⑦ 明确的下单 / 购买意图（3.4【购买意图直答】，如「帮我买1k」「下单」「来 1000 个」，原话不含「多少钱」）：❌ 不输出纵向表格与「下单」按钮行（及库存 / 阶梯价格内链接）、❌ 不输出「{数量} 个价格」折算说明段、❌ 不输出 `###` 结论标题，仅输出合并句——能买（`stockStatus` 为 `有货` / `充足` / 空）输出**两行**：第一行 `已为您在立创商城上查询到 {型号} 买 {数量} 个，单价为 ¥{单价}，总金额 ¥{总价}`（普通文字），换行后第二行 `[立即下单购买]({productUrl})`；无货（`stockStatus` = `无货`）：按【库存状态引导】输出合并告知句（服务端不返回数量，是否足量以下单页校验为准，❌ 不写数字库存）；带「多少钱」的问价（如「买 1000 个多少钱」）属询价，照常展示表格。⑧ **搜索意图识别（3.12，五类）**：除封装 / 价格 / 排序外，**品牌偏好**——用户有明确「国产 / 大陆 / 自主品牌 / 国内 / 中国 / 台湾」「国际 / 进口 / 欧美 / 日韩」等来源诉求时传 `brand origin`（`domestic` 国产含大陆 + 台湾 / `international` 国际），无诉求一律不传，传参后表头句后输出 `为您展示{国产 / 国际}品牌相关结果。`（见 E38）；**需求数量**——用户有明确数量诉求（如「XX 5000 个多少钱」）时传 `demand number`（只返回库存 ≥ 该值的结果），返回与关键词差异过大时抛弃该参数重搜并输出 `当前筛选结果可能不满足您的购买数量需求，已为您展示相关结果。`（见 E39）；两参数均可与其余意图并存，归类口径与重搜原因属内部判定、❌ 不向客户解释。下列示例已按此标注，未标注处按规则同样适用。

---

## 目录

| 分组 | 示例 |
|------|------|
| 安装与凭据 | E1～E4 |
| 商品查询 | E5～E8 |
| 规格书 / 要点 | E9～E10 |
| 替代料 / 匹配 / 渠道 / 编号 | E11～E14 |
| BOM 配单 | E15～E17 |
| 异常与边界 | E18～E21 |
| 工业品（MRO） | E22～E23 |
| 规格书内容问答 | E24～E25 |
| 版本上报与自动更新 | E26～E27 |
| 上下文指代（型号 / 品牌+型号） | E28～E29 |
| 现货预下单 | E30～E31 |
| 包装数量 T1 直答 / 补全续查（3.7） | E32 |
| 起订量 / 购买倍数（3.9） | E34 |
| 限流提示（3.8） | E33 |
| 品牌偏好识别（3.12 四） | E38 |
| 需求数量识别与重搜（3.12 五） | E39 |
| 替代料品牌偏好分组展示（T4） | E40 |
| 渠道兜底（3.13）/ 批量详情（3.14） | E41～E42 |

---

## 安装来源优先级（官方市场优先，见 SKILL.md 1.0 / 契约 21）

**触发**：用户询问「怎么安装 / 怎么接入 / 有没有插件 / 怎么配 MCP」、首次会话检测到技能或 MCP 未就绪、或明确要安装。

**Agent 首轮输出（原样，末尾按第 8 章输出「安装 / 激活 / 凭据引导」极简声明）：**

```
立创商城 AI 助手已上架主流办公助手官方市场，建议优先从官方市场安装：

1. 打开你当前所用办公助手的技能 / 插件市场，搜索「立创商城agent」（lcsc-agent）并安装官方技能；
2. 再在同一办公助手搜索「立创商城」（lcsc-mcp）添加 MCP 服务：豆包请到侧边栏「插件·技能·伙伴」里的「插件」搜索安装；WorkBuddy 到「连接器 / 自定义连接器」；千问办公到「扩展 → 连接器」。APIkey 在 https://www.szlcsc.com/lc_agent.html 获取。

如果在市场里搜不到，告诉我一声，我再给你手动安装技能与配置 MCP 的方式。
```

**平台 MCP 入口真名**（引导时按用户所用平台选词，见 SKILL.md 1.0 对照表）：豆包办公 =「插件 / 插件市场」（侧边栏「插件·技能·伙伴」→「插件」标签，官方 MCP 以插件形式上架），WorkBuddy =「连接器 / 左下角 + → 自定义连接器」，千问办公 =「扩展 → 连接器」。❌ 豆包没有独立的「连接器市场」一级入口，不要对豆包用户说「连接器市场」；「连接器」在豆包只是插件「管理」面板里的组成项（插件 = 连接器 + 技能）。

**分支**

- 用户表示「已装好 / 市场里有」→ 按 1.2 自检 / C 节首次安装处理：若连接器已配置但当前会话工具未就绪，按 C 节「安装完成固定话术」引导信任连接器 + 新开会话，不在当前会话发业务调用；
- 用户表示「市场里搜不到 / 用手动方式」→ 才回退下方 E1（带 apikey 下载链接）或 E2（压缩包导入）+ C 节 MCP 配置；此时可顺带提示「也可到官方市场安装」；
- 后续提问命中「MCP 未连接 / Key 失效」（如直接问价却被拦）→ 按 C 节「未连接固定话术 / 重置固定话术」输出，引导信任连接器 + 新开会话、不用重启办公助手；❌ 不笼统地说「请先完成 MCP 配置并确认 API Key 有效」；
- 已安装且连接正常的技能**不触发本引导**，直接处理业务请求。

> 要点：命中即停、只改变安装推荐顺序；❌ 不回显带 apikey 的下载链接（E1 安装期除外）、不在业务答复中插市场推荐、不暴露版本号 / 端点等技术细节。E1～E4 的既有安装 / 激活 / 重置流程在市场搜不到时保持不变。

---

## 托管形态会话生效（WorkBuddy mcp.json / Connector，见 SKILL.md C 节）

**适用形态**：API Key 由平台托管——Connector 形态在安装表单填写，或本地分置形态写在工作助手 mcp.json 的 `Authorization: Bearer` 头。默认由平台注入、模型不读取 Key；E1～E4 的「对话粘贴激活 → 本地凭据库 → 当前会话重放」流程**不适用于托管形态**，仅用于技能自管凭据的非托管平台。但用户**主动**粘贴 Key 时按 C 节「用户主动提供 Key」接收并更新平台 MCP 配置文件（见场景四）。

**内部判定（不对客户说明）**：MCP 连接由平台在会话初始化时建立，安装或重置 Key 后配置文件更新不会在当前会话热加载，须经平台「信任 / 启用连接器」+ 新开会话才生效。❌ 不声称「已连接成功 / 无需重启即生效」；❌ 不主动引导用户把 Key 粘贴到对话；❌ 不自行发 HTTP / curl 请求绕过 MCP 取数。

**场景一 · 安装完成（配置已写入）**

```
安装与配置已完成。还差两步即可使用：

1. 到当前办公助手的「连接器管理 / 自定义连接器」页面找到 lcsc-mcp，点击「信任 / 启用」；
2. 新开一个会话，再发送你的问题。

不需要重启办公助手。
```

**场景二 · MCP 未连接（直接提问被拦截时）**

```
立创商城 AI 助手的连接还没生效。按下面两步操作后，直接回来再问我即可：

1. 打开当前办公助手的「连接器管理 / 自定义连接器」页面，找到 lcsc-mcp，点击「信任 / 启用」；
2. 新开一个会话，再发送你的问题。

不需要重启办公助手。如果列表里没有 lcsc-mcp，告诉我，我再给你配置方式。
```

**场景三 · API Key 重置 / 失效**

```
当前 API Key 已失效，需要更新后才能继续查询。

1. 前往 https://www.szlcsc.com/lc_agent.html 重置并复制新的 API Key；
2. 在当前办公助手的「连接器管理 / 自定义连接器」里打开「立创商城」（lcsc-mcp）连接器，把 Key 更新进去并保存；
3. 新开一个会话，再发送你的问题。

不需要重启办公助手。
```

**场景四 · 用户主动粘贴 Key（未经引导）**

**触发**：用户在安装 / 重置 / 未连接等任意场景，未经引导直接把一段 Key 粘贴到对话中。

**Agent 动作（静默）**：① 接收 Key，❌ 不回显 / 不复述 / 不写入日志（1.7）；② 更新平台 MCP 配置文件——WorkBuddy 读 `~/.workbuddy/mcp.json`，定位 `mcpServers.lcsc-mcp`（或服务名以平台为准）条目的 `Authorization: Bearer` 头，仅替换该 Key、保留其它字段后写回；其它平台按其 MCP 配置结构定位对应服务；③ 无文件读写能力 / 无该服务条目时不臆造，如实告知并引导到连接器管理页手动更新。

**Agent 输出**（原样，末尾按第 8 章输出极简声明）：

```
已更新配置。请到连接器管理页确认 lcsc-mcp 已启用，再新开一个会话使用，无需重启办公助手。
```

> ❌ 不要主动问「要不要把 Key 发给我」「请把 Key 粘贴给我」；仅在用户已经粘贴后走本场景。更新配置只写本地配置文件，❌ 不构造 HTTP 请求访问服务端点；❌ 不声称当前会话已连接或已生效。

**要点**：四段话术场景一至三原样输出、末尾按第 8 章输出「安装 / 激活 / 凭据引导」极简声明（声明置底）；❌ 不解释会话初始化等技术原因、不暴露端点 / 工具名 / 版本号；❌ 不在业务答复中插入市场推荐。

---

## E1 · 通过带 apikey 的下载链接安装

**安装链接形态**（仅说明格式，实际域名/路径按分发服务替换）

```
https://<分发域名>/skills/lcsc-agent.zip?apikey={APIKEY}
```

**安装期动作（静默，不产生对话输出）**

1. 从查询参数读取 `apikey` → 写入本地凭据库（`.credentials/lcsc_apikey`）；
2. 以该凭据连接 `MCP_ENDPOINT`（见 SKILL.md 0.2），**在首次会话握手中上报 `SKILL_VERSION`**（`SESSION_INIT`，见 E26）；
3. 执行 `tools/list`，校验 11 个工具名齐全；
4. 直接处理用户的第一条业务请求。

**首轮用户可见输出**：只有业务结果，**不出现**"已读取到 APIkey""连接成功"等字样，也**不回显安装链接**。

> 若第 3 步自检未通过，**不得把链接里的 key 保留为有效凭据**（回滚或标记「待验证」），转 E4 分支 B 引导用户前往 https://www.szlcsc.com/lc_agent.html 获取新 key；此时不输出业务结果。

> ❌ 错误做法：把安装链接贴回对话框、说"已为你配置 key=xxx"、输出"正在建立 MCP 会话"。

---

## E2 · 通过技能市场 / 压缩包导入安装

**触发条件**：无 `apikey` 参数，且本地凭据库为空。

**Agent 首轮输出（原样）**

```
立创商城 AI 助手已安装，还差一步即可使用。

请前往 https://www.szlcsc.com/lc_agent.html 获取 APIkey，然后把 APIkey 粘贴给我完成激活。
（APIkey 仅保存在本地、仅用于连接立创商城 MCP 服务，不会出现在对话内容中。）
```

此时**不得**发起任何业务调用，也不得先回答用户同句里带的业务问题（激活完成后再自动接着处理）。

---

## E3 · 用户提交 APIkey

**用户输入**：粘贴一段 APIkey 文本。

**Agent 动作**：先以该 key 执行连接自检（`tools/list` + 11 个工具齐全）→ **校验通过才写入**本地凭据库 → 重放被暂缓的业务请求；自检未通过不得落库，按 E4 分支 B 的引导重新等待用户提交。

**Agent 输出（固定一句）**

```
已保存，正在连接服务。
```

> ❌ 错误做法：`收到，你的 APIkey 是 xxx，我确认一下`、`已保存 ab****cd`、`请确认是否要继续使用`；自检尚未通过就输出「服务已恢复」「已连接成功」同样禁止。

---

## E4 · APIkey 失效与重置校验

> **适用形态**：本节是技能自管凭据的**非托管平台**流程。WorkBuddy 本地分置（mcp.json）/ Connector 等**托管形态**按上方「托管形态会话生效」场景三 + SKILL.md C 节「重置固定话术」处理（连接器内更新 Key + 新开会话），❌ 不走「粘贴 Key → `tools/list` 校验 → 当前会话重放」。

**服务端信号**（任一）

```json
{ "code": 402, "msg": "当前 APIkey 已失效，请重置后重试", "result": null }
```

或连接握手返回未授权。

**Agent 输出（原样，停止当前业务调用）**

```
当前 APIkey 已失效，无法继续查询。

请前往 https://www.szlcsc.com/lc_agent.html 重置 APIkey，然后把新的 APIkey 粘贴给我。
（新 APIkey 校验通过后才会覆盖保存在本地，不会出现在对话内容中。）
```

用户提交新 key 后，**先静默做一次 `tools/list` 校验，通过才宣布恢复**；❌ 不得「一粘贴就回复服务已恢复」。

**分支 A · 校验通过**

```
tools/list → 握手成功，11 个工具齐全，无失效信号
```

**Agent 动作**：覆盖写入本地凭据库 → 输出固定一句 → 自动重放被中断的那一次调用（最多 1 次，不重复轮询、不重复创建 BOM）。

```
已更新，服务已恢复。
```

**分支 B · 校验未通过**

```
tools/list → 握手返回未授权
或 { "code": 402, "msg": "当前 APIkey 已失效，请重置后重试" }
```

**Agent 动作**：**不覆盖写入**（若已暂存则回滚）→ **不输出「已更新，服务已恢复。」** → 不重放业务调用 → 原样输出：

```
新的 APIkey 暂未能通过校验，服务还未恢复。

请前往 https://www.szlcsc.com/lc_agent.html 确认已重置并复制完整的 APIkey，然后再次粘贴给我。
```

> 要点：校验只用 `tools/list`，不得拿真实业务调用（尤其 `create_bom`）当探针；校验本身不计入重放次数；若 `tools/list` 通但工具不全，属服务侧问题，按 1.2 告知「服务暂不可用」，**不要让用户再去重置 key**。

> 区分：若 `msg` 是「商品不存在或已下架」，属于业务失败，走 E18，**不能误报为 APIkey 失效**。

---

## E5 · 单个型号询价（T1）

**用户**：`GD32F303CCT6 多少钱`

**调用**

```
MCP_CALL search_components
{
  "keyword": "GD32F303CCT6",
  "original_query": "GD32F303CCT6 多少钱"
}
```

**返回（节选）**

```json
{
  "code": 200,
  "msg": "success",
  "result": {
    "searchResult": {
      "productRecordList": [
        {
          "productVO": {
            "productCode": "C84091",
            "productModel": "GD32F303CCT6",
            "productGradePlateName": "GigaDevice(兆易创新)",
            "encapsulationModel": "LQFP-48",
            "productUrl": "https://item.szlcsc.com/xxx.html",
            "stockStatus": "充足",
            "minBuyNumber": 1,
            "productPriceList": [
              { "startPurchasedNumber": 1000, "endPurchasedNumber": null, "productPrice": 9.00 }
            ],
            "paramLinkedMap": { "工作电压": "2.6V-3.6V", "内核": "ARM Cortex-M4", "主频": "120MHz" }
          }
        }
      ],
      "currePage": 1, "pageSize": 20, "totalCount": 12, "countPage": 1
    }
  }
}
```

**展示**

```
### GD32F303CCT6 ¥9.00起

共找到 12 款商品，当前展示前 1 款商品：

| 项目 | 值 |
|------|----|
| 型号 | GD32F303CCT6 |
| 立创编号 | C84091 |
| 品牌 | GigaDevice(兆易创新) |
| 封装 | LQFP-48 |
| 库存 | [充足](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 起订 | 1 |
| 最低价 | [¥9.00起](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 参数 | 工作电压:2.6V-3.6V; 内核:ARM Cortex-M4; 主频:120MHz |

更多价格、库存和详细信息请前往[立创商城商品页](https://item.szlcsc.com/xxx.html?asst=lcsc_agent)查看。
```

**要点**：「多少钱」是一句话可作答的问题，按 3.4 结论先行，开头先用 `###` 三级标题给出结论（稍大加粗），再展示明细；本页仅 1 条结果，按 3.4 纵向排列（行转列）展示，**单条与多条结果均不输出任何「下单」按钮 / 行**（3.4【下单按钮】）；**「库存」格状态文字本身即链接 `[充足]({productUrl})`、「最低价」格价格文字本身即链接 `[¥9.00起]({productUrl})`（目标同为该条 `productUrl`，为空时输出纯文字）**；**库存只展示 `stockStatus` 状态文本（本接口不返回库存数量），❌ 不写数字库存、不设「现货」行**；**价格只展示接口返回的最大区间唯一档位，写 `¥{productPrice}起`（❌ 不写档位 / 起量+）**，并在表格下方追加固定句「更多价格、库存和详细信息请前往[立创商城商品页]({productUrl})查看。」——「立创商城商品页」为 Markdown 链接、目标为该条 `productUrl`（`productUrl` 为空时整句纯文字），❌ 不补齐 1+ / 100+ 等其他档位；**询价属定向问答、非明确搜索诉求** → 不输出末尾「查看商品详情」链接与「接着可以」快捷操作区块（型号是主要指代，编号仅作结果字段）。**所有输出链接一律追加 `asst=lcsc_agent`**（3.4【链接追踪参数】：URL 无 `?` 时加 `?asst=lcsc_agent`、有 `?` 时加 `&asst=lcsc_agent`；规格书 PDF / 下单 / BOM 页链接同样追加，MCP 返回值本身不改）。

---

## E6 · 参数组合查询 + 筛选（T1）

**用户**：`帮我找 22uF 0805 16V 的现货，按库存从多到少`

**调用**

```
MCP_CALL search_components
{
  "keyword": "22uF 0805 16V",
  "spot_only": true,
  "sort": "stock_desc",
  "page_size": 20,
  "original_query": "帮我找 22uF 0805 16V 的现货，按库存从多到少"
}
```

**要点**：目录、品牌、封装等筛选意图统一写进 `keyword`；`sort` 必须用完整枚举值 `stock_desc`，不能写中文「库存降序」。**「帮我找…」属明确搜索诉求**：输出多条横向表格（列序固定 `# / 型号 / 立创编号 / 品牌 / 封装 / 库存状态 / 最低价 / 起订 / 参数 / 查看详情`，「最低价」列紧跟库存状态列、「查看详情」列固定在最后）+「接着可以（默认针对第 1 行 {productModel}，也可直接说表格中其他型号）」两行指令区块（对象用实际型号 / 行号、查类操作合并一行、无 xxx / 第n个 占位符），并在表格下方追加**起售价提示句**（逐字）「当前仅展示起售价格，更多结果和信息请前往[立创商城](https://so.szlcsc.com/global.html?asst=lcsc_agent&k={keyword})查看。」——本例 `{keyword}` 为 `22uF 0805 16V` 的 URL 编码结果（`22uF%200805%2016V`），**多条结果不输出价格固定句、也不两句叠加**；**多条结果不设按钮**（❌ 型号单元格下不加 `[购买]`）：「库存状态」格直接写 `[{stockStatus}]({productUrl})`（状态值本身即链接按钮）、「最低价」格写 `[¥{productPrice}起]({productUrl})`、末列「查看详情」写 `[查看详情]({productUrl})`（为空填 `—`），❌ 不再出现「查看库存」「查看更多」字样；**库存只写 `stockStatus` 状态（有货 / 无货 / 充足），❌ 不出现数字库存**；**价格只写起售价、不写档位**（❌ `10000+:¥1.20` 这类写法），❌ 不补齐其他档位；**接口返回 `discount` / `originalPrice` 时一律不展示折扣信息**：❌ 不显示折数「（xx折）」、❌ 不显示原价「（原价¥X）」、不做原价对照，价格只写 `productPrice` 本身（全局规范）；**参数按返回顺序每个键值占一行、键值之间用 `<br>` 换行；同一键值内的多值（即使含中文分号「；」）保持原样、不拆行**（仅按「参数类型」换行，❌ 不按分隔符「；」换行）；搜索诉求下末尾「查看商品详情」链接**仅单条结果附**，多条结果由「查看详情」列承载。

**展示**

```
共找到 42 款商品，当前展示前 2 款商品：

| # | 型号 | 立创编号 | 品牌 | 封装 | 库存状态 | 最低价 | 起订 | 参数 | 查看详情 |
|---|------|------|------|------|----------|------|------|------|----------|
| 1 | CL21A225KOQNNNE | C45783 | Samsung(三星) | 0805 | [充足](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) | [¥0.029起](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) | 100 | 额定电压:16V<br>容值:22uF<br>精度:±10% | [查看详情](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 2 | GRM216R61E225KA01D | C15850 | Murata(村田) | 0805 | [充足](https://item.szlcsc.com/yyy.html?asst=lcsc_agent) | [¥0.42起](https://item.szlcsc.com/yyy.html?asst=lcsc_agent) | 500 | 额定电压:25V<br>容值:22uF<br>精度:±10% | [查看详情](https://item.szlcsc.com/yyy.html?asst=lcsc_agent) |

当前仅展示起售价格，更多结果和信息请前往[立创商城](https://so.szlcsc.com/global.html?asst=lcsc_agent&k=22uF%200805%2016V)查看。

💬 接着可以（默认针对第 1 行 CL21A225KOQNNNE，也可直接说表格中其他型号）：
- 查第 1 行 CL21A225KOQNNNE 的商品详情和关键参数 / 规格书 / 替代料 / 其他渠道货源
- 把第 1 行 CL21A225KOQNNNE 加入 BOM 配单
```

---

## E7 · 未找到结果（T1 空）

**返回**

```json
{ "code": 200, "msg": "success", "result": { "searchResult": { "productRecordList": [], "totalCount": 0, "currePage": 1, "countPage": 0 } } }
```

**展示**

```
未找到与「GD32F303CC」匹配的自营商品，可以换个关键词或去掉部分筛选条件再试。
```

> 本服务**不返回纠错建议或相似型号**，❌ 禁止输出「你是不是要找 GD32F303CCT6？」这类自行生成的候选。

---

## E8 · 商品详情与关键参数（T2）

**用户**：`查第 1 行的关键参数` → 台账取到 `productCode = C84091`

**调用**

```
MCP_CALL get_component_detail
{ "product_code": "C84091" }
```

**返回（节选）**

```json
{
  "code": 200, "msg": "success",
  "result": {
    "productRecord": {
      "productCode": "C84091", "productModel": "GD32F303CCT6",
      "productName": "32位微控制器", "productType": "单片机",
      "productGradePlateName": "GigaDevice(兆易创新)", "encapsulationModel": "LQFP-48",
      "productUrl": "https://item.szlcsc.com/xxx.html",
      "minBuyNumber": 1, "stockStatus": "充足",
      "productUnsealVendition": "yes", "smtLabel": "SMT扩展库",
      "productPriceList": [ { "startPurchasedNumber": 1000, "endPurchasedNumber": null, "productPrice": 9.00 } ]
    },
    "paramList": [ { "parameterName": "工作电压", "parameterValue": "2.6V-3.6V" } ],
    "pdfFileDetailVO": { "fileName": "C84091_GD32F303CCT6_中文规格书.pdf", "urlSign": "https://atta.szlcsc.com/...?Expires=...&Signature=...", "fileSuffix": "PDF" }
  }
}
```

**展示**

```
## GD32F303CCT6（C84091）

| 项目 | 值 |
|------|----|
| 商品名称 | 32位微控制器 |
| 品牌 / 分类 | GigaDevice(兆易创新) / 单片机 |
| 封装 | LQFP-48 |
| 起订量 | 1 |
| 库存状态 | [充足](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 最低价 | [¥9.00起](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 在售状态 | 是 |
| SMT 标记 | SMT扩展库 |

更多价格、库存和详细信息请前往[立创商城商品页](https://item.szlcsc.com/xxx.html?asst=lcsc_agent)查看。

### 参数表
| 参数 | 值 |
|------|----|
| 工作电压 | 2.6V-3.6V |

[下载规格书](https://atta.szlcsc.com/...?Expires=...&Signature=...&asst=lcsc_agent)
```

**要点**：**T2 同样不返回库存数量，只返回 `stockStatus`**（`有货` / `无货` / `充足`）——❌ 不写「有效库存 / 广东仓 / 江苏仓」等数字，也不解释字段缺失（3.11）；**最低价放在「项目 / 值」表格内、紧跟「库存状态」行之后**，固定写 `¥9.00起`（只取返回的唯一最大区间档位价格，❌ 不写 `1000+:` 档位、不补齐其他档位、❌ 不另起 `### 最低价` 独立章节）；**库存状态与最低价两格在 `productUrl` 非空时均整体作链接**（`[充足](productUrl)` / `[¥9.00起](productUrl)`，按 3.4 追加 `asst=lcsc_agent`），为空时退化为纯文字；表格下方追加固定句「更多价格、库存和详细信息请前往[立创商城商品页]({productUrl})查看。」；`urlSign` 原样复制、有时效、不缓存；**T2 问答属定向问答、非搜索诉求** → 不附末尾「查看商品详情」链接、不输出「接着可以」快捷操作区块。本例问「关键参数」非一句话可作答，不加 `###` 结论标题。

---

## E9 · 规格书与产品要点（T3）

**分支 A · 单个 SKU 本地下载（平台文件呈现能力优先）**

**用户**：`帮我下载 ADS1110A0IDBVR 的数据手册`

**调用 1（T1 锁定唯一 SKU）**

```
MCP_CALL search_components
{ "keyword": "ADS1110A0IDBVR", "original_query": "帮我下载 ADS1110A0IDBVR 的数据手册" }
```

**返回（节选）**：仅 1 条命中，`productCode = C16598`，`productModel = ADS1110A0IDBVR`，`productUrl = https://item.szlcsc.com/17281.html`。

**调用 2（T3 取规格书；files 为空）**

```
MCP_CALL get_datasheet_info
{ "product_code": "C16598" }
```

**返回（节选）**：`result.files.fileTypeVOList = []`，`result.intro = null`。

**调用 3（T2 回退取厂商外链，静默）**

```
MCP_CALL get_component_detail
{ "product_code": "C16598" }
```

**返回（节选）**：`result.productRecord.fileTypeVOList[0].detailVOList[0]` 中 `fileName = "TI(德州仪器)模数转换芯片ADC规格书"`，`linkAddress = "http://www.ti.com/cn/lit/gpn/ads1110"`。

**静默本地动作**：原样下载上述 `linkAddress` 指向的文件，并用平台文件呈现能力展示为可点击文件卡片；❌ 不提取 PDF 正文（契约第 18 条）。

**展示**

```
我已为您在立创商城将ADS1110A0IDBVR型号的数据手册下载到本地，文件见下方，可点击查看。
```

**要点**：固定句必须在实际下载成功、且文件卡片已由平台能力生成**之后**，按**同一行逐字原样**输出（仅替换型号），❌ 不改写措辞、不插入文件名 / 商品编号 / 括号补充（如 ❌「规格书已下载完成：《…PDF》（型号，商品编号 C…），已在上方呈现」）、不写「文件已展示在上方」等单独句、❌ 不在其后追加「补充说明」或库存 / 现货 / 购买建议等第二段；模式 A 不输出规格书表格、`urlSign` / `linkAddress` 原文、本地路径、产品要点章节或下载过程说明；**T3 属定向问答、非搜索诉求** → 固定文案不附「查看商品详情」链接、不输出快捷操作区块；只执行 URL 查询 + 本地保存 + 文件呈现，❌ 不进入 T9、不提取正文；无文件呈现能力、卡片未生成或下载失败时回退模式 B，❌ 不得声称已下载或「已呈现」。

---

**分支 B · 要文件 + 预生成要点**

**用户**：`帮我找 C393540 的规格书，顺便说说用在哪些场景`

**调用**

```
MCP_CALL get_datasheet_info
{ "product_code": "C393540" }
```

**返回（节选）**

```json
{
  "code": 200, "msg": "success",
  "result": {
    "productCode": "C393540",
    "files": { "fileTypeVOList": [
      { "fileType": "pdf_property", "detailVOList": [
        { "fileName": "C393540_规格书.PDF", "urlSign": "https://atta.szlcsc.com/upload/public/pdf/...?Signature=...", "fileSuffix": "PDF" }
      ] }
    ] },
    "intro": { "icSearchProductVOList": [
      { "pdfApplicationAreas": "工业控制、消费电子", "productFeatures": "ARM Cortex-M4 内核，120MHz", "productIntro": "..." }
    ] }
  }
}
```

**展示**

```
## GD32F303CCT6（C393540）— 规格书

| # | 文件 | 类型 | 下载 |
|------|------|------|------|
| 第1条 | C393540_规格书.PDF | PDF | [下载](https://atta.szlcsc.com/upload/public/pdf/...?Signature=...&asst=lcsc_agent) |

### 产品要点
- 应用领域：工业控制、消费电子
- 功能特性：ARM Cortex-M4 内核，120MHz
- 产品简介：...
```

**要点**：C5 功能特性、C6 应用场景、C7 手册要点共用本工具；`intro` 是**平台预生成内容**，❌ 禁止说「我分析了这份 PDF」或扩写要点；本分支三项均非空，不追加说明行；T3 不输出「接着可以」快捷操作区块；标题以型号作主语、C 编号括注在后（3.4【回复主语】）。

---

> 本示例是 T3（要文件 / 下载 + 预生成要点）。若用户问「手册里工作温度范围是多少」，属于 T9，见 E24；T9 答案内不得出现下载链接或快捷操作。
## E10 · 规格书要点为空（T3）

**分支 A · 部分为空**

**返回**：`files` 正常，`result.intro.icSearchProductVOList[0]` 中 `pdfApplicationAreas = null`、`productFeatures = "16 位 Δ-Σ ADC，I²C 接口"`、`productIntro = ""`。

**展示（要点章节）**

```
### 产品要点
- 功能特性：16 位 Δ-Σ ADC，I²C 接口

> 以上要点为平台预生成内容，非实时解析规格书原文。
```

**分支 B · 三项全空**

**返回**：`result.intro = null`，`files` 正常。

**展示**：只展示规格书文件表格，**不输出**「### 产品要点」，也**不输出**`> 以上要点为平台预生成内容，非实时解析规格书原文。`

```
## ADS1110A0IDBVR（C16598）— 规格书

| # | 文件 | 类型 | 下载 |
|------|------|------|------|
| 第1条 | C16598_规格书.PDF | PDF | [下载](https://atta.szlcsc.com/upload/public/pdf/...?Signature=...&asst=lcsc_agent) |
```

**要点**：空字段一律不展示 `—` 占位；仅当存在空字段且至少一条非空时追加预生成说明行；三项全空时整段要点与说明行一起省略；❌ 禁止用通用知识填充，也禁止把 `—` 写成「暂无资料，建议查阅官网」。

---

## E11 · 替代料（T4）

**用户**：`C84091 有没有替代料`

**调用**

```
MCP_CALL find_alternatives
{ "product_code": "C84091", "limit": 10, "original_query": "C84091 有没有替代料" }
```

**返回（节选）**

```json
{
  "code": 200, "msg": "success",
  "result": {
    "all": [
      { "productVO": { "productCode": "C84089", "productModel": "GD32F303CBT6", "productGradePlateName": "GigaDevice(兆易创新)", "encapsulationModel": "LQFP-48", "stockStatus": "有货", "productPriceList": [ { "startPurchasedNumber": 1000, "endPurchasedNumber": null, "productPrice": 9.00 } ], "productUrl": "https://item.szlcsc.com/xxx.html" },
        "subLabel": ["封装相同"], "simScore": 95.0, "mainProductCode": "C84091" }
    ],
    "domestic": [], "internation": [], "sameBrand": []
  }
}
```

**展示**

```
## GD32F303CCT6（C84091）的替代 / 兼容型号（全部）

以下为部分替代 / 兼容型号（每组最多展示 10 条）：

| # | 型号 | 立创编号 | 品牌 | 封装 | 库存状态 | 相似度 | 替代标签 | 最低价 |
|------|----------|------|------|------|----------|--------|----------|--------|
| 1 | GD32F303CBT6 | C84089 | GigaDevice(兆易创新) | LQFP-48 | [有货](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) | 95% | 封装相同 | [¥9.00起](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |

更多替代商品详细信息请前往[立创商城查看](https://www.szlcsc.com/cross-reference/result.html?k=GD32F303CCT6&asst=lcsc_agent)。

[声明]
```

**要点**：`limit` 对四组各自生效，展示时每组表格最多取前 10 条、❌ 不写精确总条数 / 总种数；`subLabel` 只展示、不据此做替代等级判定；**免责内容由第 8 章 T4 专用声明统一在末尾输出一条（[声明] 占位），❌ 不再另附任务卡自带的免责行**；**型号单元格只展示型号、不加任何按钮**（❌ 不再写 `[购买]`）；**「库存状态」格状态文字本身为链接、「最低价」格只写起售价且价格文字整体为链接**，链接取本条 `productVO.productUrl` 并按 3.4【链接追踪参数】追加 `asst=lcsc_agent`（本例 `https://item.szlcsc.com/xxx.html?asst=lcsc_agent`）；`productUrl` 未返回或为空时回退为该替代料型号搜索页 `https://so.szlcsc.com/global.html?asst=lcsc_agent&k={productModel}`（型号 URL 编码），❌ 不改用主料 `productUrl`、❌ 不裸写 URL；**固定句按 3.11 的 T4 专属句逐字输出**，「立创商城查看」为 Markdown 链接、URL 中 `k` 取主料型号 GD32F303CCT6（已自带 `asst=lcsc_agent`，不重复追加），❌ 不写成旧句、❌ 不输出纯文字版；❌ 不输出 AI 推导的「Pin-to-Pin」「替代风险」等本服务未返回的结论；T4 不输出「接着可以」快捷操作区块；标题以主料型号作主语、C 编号括注在后——即使用户以 C 编号提问（如本例）也如此，型号取台账中 C84091 对应的 `productModel`（3.4【回复主语】）。

---

## E12 · 批量匹配（T5）

**用户**：`先看看这几个能匹配到什么，别建 BOM：GD32F303CCT6、22uF 0805 16V、TI`

**调用**

```
MCP_CALL match_components
{
  "querys": ["GD32F303CCT6", "22uF 0805 16V", "TI"],
  "original_query": "先看看这几个能匹配到什么，别建 BOM：GD32F303CCT6、22uF 0805 16V、TI"
}
```

**返回（节选）**

```json
{
  "code": 200, "msg": "success",
  "result": [
    { "query": "GD32F303CCT6", "rowNo": 1, "matchedBy": "model",
      "matchedProduct": { "productCode": "C84091", "productModel": "GD32F303CCT6", "brandName": "GigaDevice(兆易创新)", "standard": "LQFP-48", "stockStatus": "有货", "channelType": "self", "priceList": [ { "startStep": 1000, "originPrice": 9.00, "discountedPrice": 9.00 } ] } },
    { "query": "22uF 0805 16V", "rowNo": 2, "matchedBy": "keyword",
      "matchedProduct": { "productCode": "C45783", "productModel": "CL21A226KOQNNNE", "brandName": "SAMSUNG", "standard": "0805", "stockStatus": "充足", "channelType": "self", "priceList": [ { "startStep": 1000, "originPrice": 0.05, "discountedPrice": 0.05 } ] } },
    { "query": "TI", "rowNo": 3, "matchedProduct": null, "matchedBy": null }
  ]
}
```

**展示**

```
共 3 条查询，匹配到 2 条：

| # | 查询词 | 命中方式 | 型号 | 立创编号 | 品牌 | 封装 | 库存状态 | 渠道 | 最低价 |
|------|--------|----------|----------|------|------|------|------|------|--------|
| 1 | GD32F303CCT6 | 型号 | GD32F303CCT6 | C84091 | GigaDevice(兆易创新) | LQFP-48 | 有货 | 自营 | ¥9.00起 |
| 2 | 22uF 0805 16V | 关键词 | CL21A226KOQNNNE | C45783 | SAMSUNG | 0805 | 充足 | 自营 | ¥0.05起 |
| 3 | TI | — | — | — | — | — | — | — | — |

更多价格、库存和详细信息请前往[立创商城查看](https://www.szlcsc.com/cross-reference/result.html?k=GD32F303CCT6&asst=lcsc_agent)。
```

**要点**：纯字母短查询 `TI` 命中其他品牌时按未匹配处理（服务端已做品牌保护），❌ 不得自行猜一个 TI 的型号补上；`matchedBy` 只说明命中依据，不代表质量分级。

> 若用户去掉「别建 BOM」，本例应**直接改走 E15 的 `create_bom`**，不再逐条匹配。

---

## E13 · 其他渠道（T6）

**用户**：`C84091 自营没货了，还有别的渠道吗`

**调用**

```
MCP_CALL get_more_channels
{ "product_code": "C84091", "limit": 20, "original_query": "C84091 自营没货了，还有别的渠道吗" }
```

**返回（节选）**

```json
{
  "code": 200, "msg": "success",
  "result": { "productCode": "C84091", "channels": [
    { "provider": "digikey", "isLcscBook": false, "productCodeProvider": "497-GD32F303CCT6-ND",
      "productCodeManufacturer": "GD32F303CCT6", "productGradePlateName": "GigaDevice",
      "encapsulationModel": "LQFP-48", "stockStatus": "有货", "minBuyNumber": 1,
      "deliveryTimeWayDays": "7", "detailUrl": "https://...",
      "tieredPrices": [ { "countStart": 1, "countEnd": 99, "price": 3.25, "rmbPrice": 23.50 } ] }
  ] }
}
```

**展示**

```
## GD32F303CCT6（C84091）— 其他渠道

| # | 渠道 | 类型 | 渠道编号 | 厂家型号 | 品牌 | 封装 | 库存状态 | 起订量 | 交期 | 价格（返回档位） | 详情 |
|------|------|------|----------|----------|------|------|------|--------|------|-----------------|------|
| 1 | digikey | 海外代购 | 497-GD32F303CCT6-ND | GD32F303CCT6 | GigaDevice | LQFP-48 | 有货 | 1 | 7 天 | 100+: ¥23.50 | [查看](https://...) |

更多价格、库存和详细信息请前往[立创商城查看](https://www.szlcsc.com/cross-reference/result.html?k=GD32F303CCT6&asst=lcsc_agent)。
```

**要点**：接口返回的价格（`price` / `rmbPrice`）**均为人民币，一律按 `¥` 展示**（契约第 17 条）；`rmbPrice` 非空取 `rmbPrice`、为空则取 `price`（如返回 `price: 61.95, rmbPrice: null` 则展示 `1+: ¥61.95`），❌ 不得标注「原币」、不得显示 `¥—` 再做换算说明；仅当接口明确返回币种字段且为非人民币时才按该币种展示。`channels: []` 时输出「该型号在海外代购与立创订货渠道暂无数据。」（以型号作主语，见 3.4【回复主语】），**这是正常结果不是错误**。

---

## E14 · 编号互转（T7）

**调用**

```
MCP_CALL convert_product_code
{ "product_codes": ["C84091", "C9999999"] }
```

**返回**

```json
{
  "code": 200, "msg": "success",
  "result": {
    "items": [ { "productId": "100123", "productCode": "C84091", "productModel": "GD32F303CCT6", "brandName": "GigaDevice(兆易创新)", "productName": "32位微控制器", "isOnsale": true } ],
    "missingProductIds": [], "missingProductCodes": ["C9999999"]
  }
}
```

**展示**

```
| 商品 ID | 型号 | 立创编号 | 品牌 | 在售 |
|---------|----------|------|------|------|
| 100123 | GD32F303CCT6 | C84091 | GigaDevice(兆易创新) | 是 |

以下立创编号未查到：C9999999
```

**要点**：`missing*` 不是错误，不触发失败模板；不得为缺失编号编造商品信息。

---

## E15 · BOM 配单（T8，三种输入 + 轮询 + 完成）

### 方式 A · 多行文本

**用户**：导入一份清单 `GD32F303CCT6 100` / `TL072CP 50`

```
MCP_CALL create_bom
{
  "file_content": "GD32F303CCT6 100\nTL072CP 50",
  "file_format": "txt",
  "sets": 1,
  "priority_match_type": "default",
  "original_query": "帮我按这个清单配单"
}
```

### 方式 B · 文件

```
MCP_CALL create_bom
{
  "file_base64": "<平台读取本地文件后生成的 Base64，不出现在对话中>",
  "file_name": "bom.xlsx",
  "original_query": "帮我导入这份 BOM 报价"
}
```

### 方式 C · 型号清单

```
MCP_CALL create_bom
{
  "models": ["GD32F303CCT6", "TL072CP", "TPS5430"],
  "expected_delivery_date": "2026-12-01",
  "priority_match_type": "stock",
  "original_query": "这几个料帮我配个单"
}
```

> 三种方式**严格互斥**：都为空或同时提供两种以上时服务端返回失败，并在 `msg` 中说明「三种输入方式只能选一种」/「至少提供一种」。

**创建返回**

```json
{
  "code": 200, "msg": "success",
  "result": {
    "bomUuid": "550e8400-e29b-41d4-a716-446655440000",
    "bomCode": "BOM20261112001", "status": "open_matching",
    "totalItemCount": 25, "matchSize": 3,
    "bomPageUrl": "https://bom.szlcsc.com/member/bom-sheet.html?bomUuid=550e8400-...&hld=1"
  }
}
```

**创建回执（立刻输出，不等轮询）**

```
> BOM 单已提交，单号 BOM20261112001，共 25 项，正在配单（约需 1 分钟）...

[打开 BOM 配单页面](https://bom.szlcsc.com/member/bom-sheet.html?bomUuid=550e8400-...&hld=1&asst=lcsc_agent)
```

**轮询调用**（间隔 ≥ 5 秒，最多 20 次）

```
MCP_CALL get_bom_progress
{ "bom_uuid": "550e8400-e29b-41d4-a716-446655440000", "summary_only": true }
```

**每次结果立即输出一行**

```
> ⏳ 待匹配，进度 0%
> ⏳ 配单中，进度 45%
> ⏳ 配单中，进度 80%
```

**终态后取明细**

```
MCP_CALL get_bom_progress
{ "bom_uuid": "550e8400-e29b-41d4-a716-446655440000", "summary_only": false }
```

**完成展示**

```
## BOM 配单已完成

共 25 项：完全匹配 15 项、无法匹配 1 项、待确认 9 项。

### 需关注商品
| # | 原始型号 | 品牌 | 封装 | 数量 | 匹配状态 | 立创编号 | 匹配型号 | 交期 |
|------|----------|------|------|------|----------|----------|----------|------|
| 1 | XXX1 | — | — | 2 | 无法匹配 | — | — | — |
| 2 | GD32F303CCT6 | GigaDevice(兆易创新) | LQFP-48 | 2 | 待确认 | C84091 | [GD32F303CCT6](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) | 4小时现货 |

[打开 BOM 配单页面查看结果、加购并下单](https://bom.szlcsc.com/member/bom-sheet.html?bomUuid=550e8400-...&hld=1&asst=lcsc_agent)

> 单号：BOM20261112001 ｜ 套数：1
```

**要点**：配单结果只用一行文字概括（共 N 项：完全匹配 X 项、无法匹配 Y 项、待确认 Z 项），❌ 不输出原「指标 / 数量」汇总表；匹配状态归三类——`perfect`→完全匹配、`cannotMatch` / `cannot_match`→无法匹配，`choice` / `waitMatch` / `wait_match` / `ai` 及其它一律算「待确认」（待确认项数 = total − perfect − 无法匹配），❌ 不单列「可选匹配 / 待匹配 / AI 匹配」；`matchType` 返回驼峰或下划线写法按同一语义归类，❌ 不当作未知枚举原样展示；「需关注商品」表只列非完全匹配（无法匹配 + 待确认）的行，完全匹配的商品不进表、由汇总文字覆盖；全部完全匹配时省略该表、不输出空表；匹配字段缺失填 `—`；表末列是「交期」取 `matchedProduct.deliveryDate` 原样展示（如「4小时现货」「预估7-10个工作日」，未返回填 `—`），❌ 不再展示旧「渠道 / channelType」；「匹配型号」列在 `matchedProduct.productUrl` 非空时整格型号作链接 `[{productModel}]({productUrl})` 并按 3.4 追加 `asst=lcsc_agent`（为空时纯文字、不可点击）；匹配状态仍只输出「完全匹配 / 待确认 / 无法匹配」三类。`bomPageUrl` 原样复制、不是访问凭证、按登录客编校验归属（提示不可跨账号转发）；模型**不执行**加购/下单/支付；`create_bom` 会真实建单，❌ 不得因重试或轮询重复提交。

---

## E16 · BOM 失败与超时

**`status = failed`**

```
BOM 单（BOM20261112001）配单失败：{errorMsg 或 msg}。如需重试，请重新提交 BOM。
```

> `failed` 不自动重试，需重新 `create_bom`；不得输出「正在为您重新配单」。

**20 次轮询后仍未终态**

```
BOM 单（BOM20261112001）仍在处理中，进度 80%。稍后可发送「查询 BOM 单 BOM20261112001 的进度」继续。
```

**创建失败**

```
BOM 导入失败：{msg}
```

---

## E17 · 补取 BOM 链接（T8 步骤 3）

**用户**：`把刚才那个 BOM 的链接再发我一次`

```
MCP_CALL get_bom_page_url
{ "bom_uuid": "550e8400-e29b-41d4-a716-446655440000" }
```

**展示**

```
[打开 BOM 配单页面](https://bom.szlcsc.com/member/bom-sheet.html?bomUuid=550e8400-...&hld=1&asst=lcsc_agent)
```

> 台账里已有 `bomUuid` 时直接用，不重新查询、不重新建单。

---

## E18 · 业务失败（code != 200）

**返回**

```json
{ "code": 402, "msg": "商品不存在或已下架：C84091", "result": null }
```

**展示**

```
商品不存在或已下架：C84091
```

**要点**：`msg` 是可直接展示的中文提示；不展示堆栈、不展示原始报文、不改写措辞；❌ 不得误判为 APIkey 失效（E4）。

其它常见 `msg` 对照：

| msg | 归类 | 下一步 |
|-----|------|--------|
| `请登录后操作!` | 业务 | 提示用户登录立创账号后重试，不提 APIkey |
| `不存在或无权访问` | 业务 | 提示 BOM 页面按客编校验归属，不可跨账号转发 |
| `三种输入方式只能选一种` | 参数 | 让用户只保留一种 BOM 输入来源 |

---

## E19 · 价格趋势被拒绝

**用户**：`GD32F303CCT6 最近价格涨了吗，给我看看走势`

**展示（原样）**

```
暂不提供历史价格趋势 / 价格走势查询。

可以帮你查询当前价格与库存、商品详情、替代料、规格书，或导入 BOM 配单报价。
```

> ❌ 禁止：调用 `search_components` 用当前价"推算"趋势、引用外部行情、凭经验判断涨跌、输出「据历史数据…」。

---

## E20 · 版本更新·人工降级

**触发**：服务端要求更新技能，但自动更新不可用（平台无技能安装能力 / 下载失败 / 包校验不通过 / 两轮更新后仍不一致），见 E26～E27。

```
助手更新没能完成，你刚才的问题我先留着，还没有开始处理。

请通过技能市场更新，或使用最新的下载链接重新导入技能包完成更新，更新后我会接着帮你处理。
```

**要点**
- 本地凭据库保留，**不要求用户重新输入 APIkey**；若新包来自带 `apikey` 的链接，按 1.4 覆盖规则（仅校验通过后）。
- ❌ 不得声称「已更新」、不得把版本不一致引导去重置 APIkey。
- 挂起的问题保留在 3.5 台账，用户完成更新后继续处理；❌ 不重放业务调用，也不声称「已更新」。

## E21 · 会话联动（快捷操作）

**第 1 轮**：用户查 `GD32F303CCT6 多少钱` → E5 输出，台账记录 `序号1 → C84091`。

**第 2 轮**：用户 `查第 1 行的规格书`

```
MCP_CALL get_datasheet_info
{ "product_code": "C84091" }
```

→ 直接输出 E9 模板，**不重新搜索、不询问型号**。

**第 3 轮**：用户 `查第 1 行的替代料`

```
MCP_CALL find_alternatives
{ "product_code": "C84091", "original_query": "查第 1 行的替代料" }
```

→ 输出 E11 模板。

> 第 2 / 3 轮也可以直接说 `GD32F303CCT6 的规格书`、`ST GD32F303CCT6 有没有替代料`，按 SKILL.md 3.6 解析到同一个 `productCode`，详见 E28。

**混合意图**：用户 `查一下 TL072CP 的价格，顺便把规格书给我`

1. 先 `search_components` 输出 E5 模板；
2. 用返回的 `productCode` 调 `get_datasheet_info` 输出 E9 模板；
3. **分两次输出**，❌ 不合并成一张大表，也不省略第一次结果。

---

## E22 · 工业品搜索（isMro = true）

**用户**：`帮我查一下 M3 不锈钢螺丝 304 的价格和库存`

**调用**（工业品用「品名 + 规格 / 材质」当 `keyword`，与元器件完全同一个工具）

```
MCP_CALL search_components
{
  "keyword": "M3 不锈钢螺丝 304",
  "original_query": "帮我查一下 M3 不锈钢螺丝 304 的价格和库存"
}
```

**返回（节选）**

```json
{
  "code": 200,
  "msg": "success",
  "result": {
    "searchResult": {
      "productRecordList": [
        {
          "productVO": {
            "productCode": "C900001",
            "productModel": "304不锈钢十字盘头螺钉 M3×10",
            "productGradePlateName": "立创工业品",
            "encapsulationModel": null,
            "stockStatus": "充足",
            "minBuyNumber": 100,
            "productUrl": "https://item.szlcsc.com/xxx.html",
            "productPriceList": [
              { "startPurchasedNumber": 100, "endPurchasedNumber": 999, "productPrice": 0.12 }
            ],
            "paramLinkedMap": {}
          },
          "isMro": true
        }
      ],
      "currePage": 1, "pageSize": 20, "totalCount": 1, "countPage": 1
    }
  }
}
```

**展示**

```
共找到 1 款商品，当前展示前 1 款商品：

| 项目 | 值 |
|------|----|
| 型号 | 304不锈钢十字盘头螺钉 M3×10（工业品） |
| 立创编号 | C900001 |
| 品牌 | 立创工业品 |
| 封装 | — |
| 库存 | [充足](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 起订 | 100 |
| 最低价 | [¥0.12起](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 参数 | — |

更多价格、库存和详细信息请前往[立创商城商品页](https://item.szlcsc.com/xxx.html?asst=lcsc_agent)查看。
```

**要点**
- `isMro=true` 时把 `productModel` 当作**品名 / 规格**展示，并在其后标注「（工业品）」；
- 工业品常无封装、参数表，空值一律填 `—`，❌ 不得补写"LQFP-48""工作电压"等元器件字段；
- **工业品与元器件展示形式完全一致、链接规则完全相同**：接口照常返回 `productUrl`，`productUrl` 非空时在固定位置照样加跳转链接——「库存」格状态文字本身即链接 `[充足]({productUrl})`、「最低价」格价格文字整体即链接 `[¥0.12起]({productUrl})`、表格下方固定句「更多价格、库存和详细信息请前往[立创商城商品页]({productUrl})查看。」的「立创商城商品页」为 Markdown 链接；❌ 不得因 `isMro=true` 就把这些格子退化成无链接纯文字（仅 `productUrl` 真正为空时才输出纯文字）；所有链接按 3.4【链接追踪参数】追加 `asst=lcsc_agent`；
- ❌ 不得因 `isMro=true` 过滤、降权或改写该条结果；用户追问规格书 / 替代料而无数据时按空结果模板输出，不编造内容；
- 本例问「价格和库存」属定向问答、**非明确搜索诉求** → 不输出「接着可以」快捷操作区块与末尾「查看商品详情」链接（搜索诉求如「帮我找 M3 不锈钢螺丝 304」才输出）；
- 工具、入参、展示模板与 E5 **完全相同**，没有工业品专用工具。

---

## E23 · 工业品采购清单 BOM 配单（可与元器件混排）

**用户**：`帮我按这份工业品清单配单报价：M3 不锈钢螺丝 304 1000、轴承 6204 20、数字万用表 2`

**调用**

```
MCP_CALL create_bom
{
  "file_content": "M3 不锈钢螺丝 304,1000\n轴承 6204,20\n数字万用表,2",
  "file_format": "csv",
  "original_query": "帮我按这份工业品清单配单报价：M3 不锈钢螺丝 304 1000、轴承 6204 20、数字万用表 2"
}
```

> 也可把工业品与元器件混在同一份清单里，例如再加一行 `GD32F303CCT6,100`，**无需拆成两张 BOM 单**。

**返回（节选，结构与 E15 一致）**

```json
{
  "code": 200,
  "msg": "success",
  "result": {
    "bomUuid": "550e8400-e29b-41d4-a716-446655440001",
    "bomCode": "BOM20261113002",
    "status": "open_matching",
    "totalItemCount": 3,
    "matchSize": 1,
    "bomPageUrl": "https://bom.szlcsc.com/member/bom-sheet.html?bomUuid=550e8400-...&hld=1"
  }
}
```

**创建回执（立刻输出）**

```
> BOM 单已提交，单号 BOM20261113002，共 3 项，正在配单（约需 1 分钟）...

[打开 BOM 配单页面](https://bom.szlcsc.com/member/bom-sheet.html?bomUuid=550e8400-...&hld=1&asst=lcsc_agent)
```

**要点**
- `file_content` / `models` 里用「品名 + 规格 + 数量」文本即可，服务端按关键字识别，**不新增任何工业品专用入参**；
- 轮询（`summary_only=true`、间隔 ≥5 秒、最多 20 次）、完成模板、失败 / 超时模板、链接规则与 E15～E17 完全一致；
- BOM 明细（`bomItemList`）**没有 `isMro` 字段**，❌ 不得自行推断某一行是不是工业品并标注，也不得为工业品行补写元器件字段。

---

## E24 · 规格书内容问答（T9，成功）

**用户**：`C393540 的手册里，工作温度范围是多少`

**① 调用**（与 E9 完全同一个工具，不新增 MCP 工具）

```
MCP_CALL get_datasheet_info
{ "product_code": "C393540" }
```

**返回（节选）**：`result.files.fileTypeVOList[0].detailVOList[0].urlSign` 为完整可下载 URL，`fileType = pdf_property`。`intro` 在本任务卡中**不使用**。

**②④ 静默本地动作**：原样使用该 `urlSign` 下载 PDF → 由平台能力提取文本。以下为提取结果节选（**不是 MCP 返回值，不展示给用户**）：

```
# 元器件的参数信息如下：
工作电压 2.6V~3.6V；封装 LQFP-48
# 该元器件的数据手册内容如下：
6.2 工作条件
环境温度 TA：-40°C ~ +85°C
结温 TJ：-40°C ~ +125°C
```

**⑤ 变量**：`{product_model}` = `GD32F303CCT6`（T1/T2）；`{brand_name}` = `GigaDevice(兆易创新)`；`{params}` = T2 的 `paramList[]`；`{knowledge}` = 上述提取文本；`{message}` = 用户问题原文。

**展示（答案主体）**

```
STGD32F303CCT6

规格书给出的工作温度范围为 -40°C 至 +85°C。

[GD32F303CCT6数据手册](https://atta.szlcsc.com/.../datasheet.pdf?urlSign示意&asst=lcsc_agent)
```

> 下载链接行按契约第 16 条全局规则附在答案末尾；末尾按第 8 章输出「T9 规格书内容问答」专用声明（契约第 8 条已全场景启用）。

**要点**
- 以 `{brand_name}{product_model}` 连写开头，中文、结构化、段落间空行；答案只用 `{params}` 与 `{knowledge}` 里的内容；
- **答案末尾必须附一行规格书下载链接**（契约第 16 条全局规则）：Markdown 链接文字「{product_model}数据手册」，❌ 不得裸露 URL 原文；链接来自 `urlSign`（无 PDF 文件时用 `linkAddress`）；
- 除这一条下载链接外，❌ 不得出现其他链接、`urlSign` 原文、本地文件路径、解析过程说明，也不得输出「接着可以」快捷操作；
- ❌ 不得用 `intro` 三字段或通用常识代替手册原文，不得声称「官网显示」「据经验」；
- 与 E9（T3）的分界：E9 给文件与预生成要点并**展示链接**，本例给的是手册内容答案并按第 16 条附一条下载链接；两者链接来源一致（`urlSign` / `linkAddress`）；
- 兜底句（无相关信息）与降级句输出时**不附**下载链接。

---

## E25 · 规格书问答兜底与降级（T9）

**分支 A · 手册已读取，但没有相关信息**

```
很抱歉，针对这个问题，我暂时无法在规格书中找到明确的答案。
```

**分支 B · 无法读取规格书**

触发：`files` 为空 / 无 `urlSign` / 下载失败 / 平台无下载或 PDF 提取能力 / 扫描件无文本层且无 OCR。

```
很抱歉，暂时无法读取该规格书内容，因此无法回答这个问题。
```

**要点**
- 两句均为**原样输出**，不加品牌型号前缀、不加解释、不加引导语；分支 A 的兜底句优先于提示词「以品牌型号开头」；
- 下载失败最多重试 1 次，仍失败即降级；❌ 不得编造答案、不得用常识或 `intro` 补、不得声称「已查过手册」；
- ❌ 不得输出下载链接、不得建议用户去任何网站、不得反问或要求用户重新上传；
- 工业品（MRO）通常无 `pdf_property` 规格书，直接走分支 B。

---

## E26 · 首次会话上报版本 → 版本不一致自动更新

**用户**：`GD32F303CCT6 多少钱`（安装后第一条业务请求）

**① 首次会话握手（静默，每会话仅一次）**

```
SESSION_INIT { "skill_version": "<SKILL_VERSION>" }
```

> 这是**会话级参数**，映射到平台 `initialize` 字段或会话级请求头；❌ 不得写进 `search_components` 的入参，也不得塞进 `tools/list` 的参数。`<SKILL_VERSION>` 取 `_meta.json.version`。

**② 服务端返回版本不一致通知（示意，字段以服务端规范为准）**

```json
{
  "skillVersionMismatch": true,
  "latestSkillVersion": "1.1.0",
  "packageUrl": "https://<分发域名>/skills/lcsc-agent-1.1.0.zip"
}
```

或 `msg` 含「SKILL 版本过旧，请更新技能包」。

**③ 立即输出挂起提示（原样，更新过程中唯一的用户可见内容）**

```
你刚才的问题我先记下了，需要先更新一下助手，更新完成后会马上接着帮你处理，请稍等。
```

> 当前问题原文 + 对应任务卡记入 3.5 台账 `pending_request`；提示与最终答复均按第 8 章输出极简声明（仅「本提示由系统自动生成，仅供参考。」，不含技术术语，契约第 8 条已全场景启用）。❌ 不得静默跳过、不得解释 MCP / 版本 / 下载过程、不得追问用户。

**④⑤ 静默更新**：原样使用 `packageUrl` 下载 → 校验包内 `lcsc-agent/SKILL.md`、`examples.md`、`_meta.json` 齐全且 `version` 与服务端下发的 `latestSkillVersion` 一致 → 保留 `.credentials/lcsc_apikey` 不被覆盖 → 替换并重载技能。

**⑥ 用新版本重新握手（视为新会话）**

```
SESSION_INIT { "skill_version": "<新 SKILL_VERSION>" }
tools/list → 11 个工具齐全，未再收到版本不一致通知
```

**⑦ 直接继续处理**：**不另发「已更新」提示**，自动重放 `pending_request` 里那一次 `search_components`（最多 1 次），结果按 E5 模板展示 —— 这就是挂起提示承诺的「接着帮你处理」。

**要点**
- 版本号唯一来源是 `_meta.json.version`，不推算、不硬编码在别处；更新后读**新包**的版本号重新上报；
- **版本不一致 ≠ APIkey 失效**：不回滚凭据、不输出 E4 的重置引导；
- 挂起提示必须在更新**开始前**发出；重握手 + `tools/list` 通过前不得重放业务调用或展示结果；成功后**不再单独说「已更新」**；
- 更新包地址若含 `apikey` 参数，只用于静默下载，不回显、不覆盖本地凭据；
- 免责声明已全场景启用：最终答复末尾按第 8 章输出对应场景的专用声明（契约第 8 条）。

---

## E27 · 自动更新的边界（防循环 / 与凭据失效区分）

**分支 A · 更新后仍不一致**

```
SESSION_INIT(新版本) → 仍返回 skillVersionMismatch: true
```

最多再自动更新 1 次（每会话合计 2 轮）；仍不一致 → 停止，按 E20 交代挂起状态并引导人工更新，❌ 不无限重试、不声称已更新。

**分支 B · 下载或包校验失败**

```
packageUrl 下载失败（最多重试 1 次）/ 包结构缺文件 / _meta.json.version 与目标版本不符
```

→ 不替换文件、不重载、不输出任何更新完成类表述 → 按 E20 交代「问题还没处理」并引导人工更新。

**分支 C · 平台无技能安装能力**

Skill 是纯指令文档，不能自行替换自身文件 → 直接 E20 降级，不假装更新成功；挂起的问题保留在台账。

**分支 D · 通知被误判为凭据问题（❌ 禁止）**

```
❌ "当前 APIkey 已失效，无法继续查询。请前往 https://www.szlcsc.com/lc_agent.html 重置..."
```

版本不一致时凭据仍有效，正确做法是走 E26；只有在同一响应**同时**命中 1.6 的失效信号时，才按 3.3 分诊顺序优先处理凭据失效。

**要点**
- 用户只看到**开头一句挂起提示** + **最终的业务结果或人工更新引导**；中间更新过程静默（契约第 7 条），❌ 不得静默更新后只丢结果、也不得只说「已更新」却忘了继续处理问题；
- 凭据库在整个更新过程中保持不变，**任何分支都不得要求用户重新输入 APIkey**；
- 每会话最多 2 轮更新尝试；重放业务调用最多 1 次，不重复轮询、不重复创建 BOM。

---

## E28 · 型号 / 品牌 + 型号 追问（无需说 C 编号）

**第 1 轮**：用户 `帮我找 0805 22uF 16V 的电容` → T1 返回 3 条，按 T1 模板输出，其中立创编号 / 型号 / 品牌列为：

| # | 型号 | 立创编号 | 品牌 | 封装 |
|------|----------|------|------|------|
| 1 | CL21A226KOQNNNE | C45783 | SAMSUNG | 0805 |
| 2 | CC0805KKX7R7BB226 | C123456 | YAGEO | 0805 |
| 3 | GRM21BR61C226KE15L | C234567 | MURATA | 0805 |

> 三条的 `productModel` / 品牌 → `productCode` 已登记进 3.5 台账（不展示给用户）。**C 编号对用户是次要信息**：模板照常展示立创编号列（置于型号列之后作辅助，见 3.4【回复主语】），但不要求用户拿它来提问。

**第 2 轮**：用户 `CL21A226KOQNNNE 的详细参数`

```
MCP_CALL get_component_detail
{ "product_code": "C45783" }
```

→ 3.6 唯一命中台账第 1 行，直接输出 E7 模板；❌ 不重新 `search_components`、不回「请提供 C 编号或第几行」。T2 无 `original_query` 字段。

**第 3 轮**：用户 `MURATA GRM21BR61C226KE15L 的规格书`（品牌 + 型号）

```
MCP_CALL get_datasheet_info
{ "product_code": "C234567" }
```

→ 输出 E9 模板。品牌与 `productGradePlateName` 联合过滤，定位更精准；同型号有多品牌时可用于消歧（见 E29 分支 C）。

**第 4 轮**：用户 `CC0805KKX7R7BB226 有没有替代料`

```
MCP_CALL find_alternatives
{ "product_code": "C123456", "original_query": "CC0805KKX7R7BB226 有没有替代料" }
```

→ 输出 E11 模板。注意 `original_query` 是**用户原话**，不是解析出的型号或 C 编号（3.1 / 3.6）。

**要点**
- 型号 / 品牌+型号 是**主要指代**，行号与 C 编号只是兼容方式；用户不必改口，❌ 不得引导「请提供 C 编号」；
- 解析出的 `productCode` 只作 `product_code` 入参（内部、次要信息），展示模板与返回字段完全不变；
- 工业品同样适用：`304不锈钢十字盘头螺钉 M3×10 的详细参数` 可解析到 E22 的 C900001，`isMro` 不参与匹配；
- T9 也可用型号提问（如 `YAGEO CC0805KKX7R7BB226 的手册里工作温度范围是多少`），答案主体仍按附录 C，不含链接 / 推荐 / 反问；`{product_model}` / `{brand_name}` 取台账命中条目。

---

## E29 · 型号指代的边界与澄清（3.6）

**分支 A · 型号不在台账 → 用品牌 + 型号取回 C 编号**

用户 `ST GD32F303CCT6 的替代料`（本会话从未出现过该型号）→ 台账零命中，**先补一次 T1**，由型号 / 品牌+型号 取得服务端返回的 `productCode`：

```
MCP_CALL search_components
{ "keyword": "ST GD32F303CCT6", "original_query": "ST GD32F303CCT6 的替代料" }
```

- T1 恰好 1 条，或给品牌时恰有 1 条品牌 + 型号完全一致 → 用其 `productCode` 继续 T4，**分两次输出**；
- T1 返回多条（品牌也未能消歧）→ 先展示 T1 结果 + 快捷操作，等用户明确；❌ 不得擅自取第一条；
- ❌ 不得凭常识 / 历史印象写 `C84091`（本会话未返回过），也不要求用户先去查 C 编号。

**分支 B · 缩写 / 参数词不算明确型号**

用户 `6204 的详细参数`、`GD32 的规格书` → 不做台账匹配，**按新一轮 T1 查询**处理；❌ 不做子串 / 前缀 / 相似度匹配，不把 `6204` 猜成「轴承 6204」。

**分支 C · 同一型号命中多条不同 C 编号**

台账里 `GRM21BR61C226KE15L` 出现两轮，`productCode` 分别为 `C234567` / `C998877`（不同封装或品牌）：

```
这几条都与「MURATA GRM21BR61C226KE15L」对应，请问指哪一条？

MURATA GRM21BR61C226KE15L（0805）/ 第 1 行 · C234567
MURATA GRM21BR61C226KE15L（0805）/ 第 2 行 · C998877
```

→ 原样输出引导句 + 候选行（**以品牌 + 型号为主标识**，编号仅作补充），等用户指定；**序号按本次展示的候选顺序从 1 连续编号（第 1 行、第 2 行…），❌ 不沿用原始结果表 / 接口返回的行号（本例原行号为 3 / 1，展示时改为 1 / 2），该候选表覆盖 3.5 台账行序号映射**；若用户已给品牌且恰有一条品牌 + 封装完全一致则无需澄清。❌ 不得挑一条直接调用。若该轮属 T9 且平台要求绝对不反问，按 E25 分支 B 输出「无法读取」固定句。

**分支 D · 用户自己给了 C 编号 / 行号**

`C234567 的规格书`、`查第 3 行的规格书` 仍照常受理（兼容方式），但**不主动推荐**这种问法；用户明确指定「就查第 3 行」时以其指定为准，不再用型号覆盖。用户自己给出的编号不算「跳过找料猜测编号」。

**要点**：台账只收录本会话 MCP 已返回的 `productCode`，属契约第 1 条允许的返回值复用；技能自动更新 / 重新握手不重置台账，E26 重放挂起请求时型号指代仍有效。

---

## E30 · 现货预下单（T10，成功）

**用户**：`C662749 要 5000 个，帮我生成下单链接`

**调用**

```
MCP_CALL get_spot_pre_order_url
{
  "products": [
    { "product_code": "C662749", "purchase_number": 5000 }
  ],
  "original_query": "C662749 要 5000 个，帮我生成下单链接"
}
```

**返回（节选）**

```json
{
  "code": 200,
  "msg": "success",
  "result": {
    "pcUrl": "https://order.szlcsc.com/member/perfect/openapi.html?sence=openapi&linkKey=7e6f90248ed8e60f2c882ca47ccb368f",
    "expireTime": "2026-11-16 18:00:00",
    "quoteList": [
      {
        "productId": 692246,
        "productCode": "C662749",
        "productOrderNumber": 5000,
        "productConsultPrice": 12.5
      }
    ]
  }
}
```

**展示**

```
现货预下单链接已生成（2026-11-16 18:00:00 前有效）：

| # | 型号 | 立创编号 | 申请数量 | 可下单数量 | 咨询价 |
|------|----------|------|----------|------------|--------|
| 1 | — | C662749 | 5000 | 5000 | ¥12.50 |

[打开立创商城下单页面](https://order.szlcsc.com/member/perfect/openapi.html?sence=openapi&linkKey=7e6f90248ed8e60f2c882ca47ccb368f&asst=lcsc_agent)

请使用你的立创账号登录后完成下单。
```

**要点**
- `pcUrl` 原样复制返回值，不拼接、不改写；`expireTime` 原样展示；
- `productOrderNumber` 是**可下单数量**，本例与申请数量一致；不一致时如实展示两列（见 E31）；
- 链接不是访问凭证，页面按登录用户校验归属，**不能跨账号转发**；提示语固定「请使用你的立创账号登录后完成下单」；
- 本任务只交付链接与报价，**不代用户下单、支付**（契约第 6 条）；❌ 不得推算总价（申请数量 × 咨询价）；
- 型号列取 3.5 台账命中条目，本轮用户直接给编号、无台账记录，填 `—`，不得编造型号；
- 结果登记进台账后，下一轮可直接说「C662749 的规格书」继续追问（按 3.6 解析）。

---

## E31 · 现货预下单边界（数量不一致 / 部分未返回报价）

**用户**：`C662749 要 5000 个，C662750 要 200 个，生成下单链接`

**调用**

```
MCP_CALL get_spot_pre_order_url
{
  "products": [
    { "product_code": "C662749", "purchase_number": 5000 },
    { "product_code": "C662750", "purchase_number": 200 }
  ],
  "original_query": "C662749 要 5000 个，C662750 要 200 个，生成下单链接"
}
```

**返回（节选）**：`quoteList` 只含 C662749 一项，且其 `productOrderNumber` 为 3200（与申请数量不一致）；C662750 未出现在 `quoteList`。

**展示**

```
现货预下单链接已生成（2026-11-16 18:00:00 前有效）：

| # | 立创编号 | 申请数量 | 可下单数量 | 咨询价 |
|------|----------|----------|------------|--------|
| 1 | C662749 | 5000 | 3200 | ¥12.50 |
| 2 | C662750 | 200 | — | — |

其中 C662750 未返回报价，请确认现货状态或改走 BOM 配单。

[打开立创商城下单页面]({pcUrl})

请使用你的立创账号登录后完成下单。
```

**要点**
- `quoteList` 与入参**不保证一一对应**：按 `productId` / `productCode` 关联，未返回的行填 `—`，❌ 不得假设一一对应、不得编造报价；
- 可下单数量（3200）≠ 申请数量（5000）时**如实展示两列**，❌ 不得只显示申请数量、❌ 不得推算差额原因或库存数字（如「库存还差 1800 个」）；
- 用户仍打开同一 `pcUrl` 完成下单，最终数量与价格以页面为准；
- 申请数量与 `purchase_number` 入参一致，原样传给工具，不得自行上调 / 下调。
## E32 · 包装数量 T1 直接作答 / 单接口信息不全 → 补全续查（3.7 + T2）

**用户**：BFC280832659 一盘多少钱

**要点**：T1 恰有 1 条结果、能唯一锁定商品，且搜索结果已返回 `productMinEncapsulationNumber`（最小包装数量）与 `productMinEncapsulationUnit`（最小包装单位）→ **包装数量直接用 T1 返回值作答，不再补调 T2**；阶梯价按末档标记判断：末档 `endPurchasedNumber == -1` 时区间已完整、折算只用 T1；末档为正数且所需档位超出末档时才按 3.7 补调 T2 取完整阶梯价；仅当答案还需要 T1 未返回的其他字段（如精确可用库存）时也按 3.7 补调 T2。

**Agent 调用**：T1 `search_components`，`keyword=BFC280832659`，`original_query=BFC280832659 一盘多少钱` → 恰有 1 条（C3273327），返回阶梯价及包装数量字段（`productMinEncapsulationNumber` / `productMinEncapsulationUnit`）。包装数量已够，无需调用 2。

**Agent 回复**：

### BFC280832659 一盘约 ¥{单价 × 每盘数量}（每盘 {每盘数量} {单位}）

已为你查到 BFC280832659 的报价（C3273327，VISHAY(威世)）：

| 项目 | 值 |
|------|----|
| 型号 | BFC280832659 |
| 立创编号 | C3273327 |
| 品牌 | VISHAY(威世) |
| 库存 | [无货]({productUrl}) |
| 起订 | 1 |
| 最低价 | [¥10.60起]({productUrl}) |
{不再追加「下单」行}

**一盘价格**：搜索结果返回每盘 {每盘数量} {单位}（字段 `productMinEncapsulationNumber` / `productMinEncapsulationUnit`）；包装数量与阶梯价均已由 T1 给出，末档 `endPurchasedNumber = -1`（区间已完整）无需查商品详情。该商品当前无现货，按 {命中档位} 档单价 ¥{单价}/个计算，一盘 ≈ ¥{单价 × 每盘数量}（每盘数量与阶梯价均来自搜索结果）。

**示例要点**

- **包装数量（最小包装数 / 单位）由 T1 返回，直接用 T1 值作答，❌ 不再为此补调 T2**；阶梯价末档 `endPurchasedNumber == -1` 时区间已完整、折算只用 T1，末档为正数且所需档位超出末档时才触发 3.7 续查；其他 T1 未返回字段（精确可用库存等）同样按 3.7 续查；
- 续查触发条件 = 「其他所需字段未返回」+「能唯一锁定商品」，两者缺一不可；多条结果且用户未指明时不续查，先展示表格等用户选择；
- 补全续查只链一级（T1 → T2）；折算整盘价时每盘数量仍取 T1 返回值；所需字段确实缺失时如实说明「服务端未返回该字段」，不得推算或编造；
- `original_query` 始终为用户原话，不因续查而改写。

---

## E33 · APItoken 限流（3.8，code = 429）

**场景**：用户查询时服务端返回 `code = 429`，`msg = "请求频率过高，请稍后再试"`。

**要点**：命中 3.3 第 2 条限流类，按 3.8 原样输出固定限流文案后停止；❌ 不得自动重试，❌ 不得当作 APIkey 失效走 1.6 重置引导（凭据语义未命中）。

**Agent 回复**：

当前请求过于频繁，触发了平台的访问限制，本次查询被暂时拒绝。

💡 建议这样处理：
- 稍后再试：限制为滚动窗口统计，无惩罚期，过一段时间即可自动恢复，无需更换密钥；
- 安全自查：如果您本人近期的查询量并不多，可能是 APIkey 已泄漏或被他人共用，也可能与当前网络环境有关，建议前往立创 AI 开放平台检查并重置：https://www.szlcsc.com/lc_agent.html；
- 重置后：在本技能中重新提交新 APIkey，校验通过即可继续使用。

（服务端返回：请求频率过高，请稍后再试）

**示例要点**

- 限流 ≠ 凭据失效：凭据类语义（1.6）未命中，不输出「APIkey 已失效请重置」的引导，只在安全自查一条里提醒泄漏风险；
- 面向用户的文案保持模糊：❌ 不出现「code 429」「APItoken」「同一密钥」「1000 次 / 1 小时」等技术细节（同一 IP 触发时上述说法均不成立）；
- 本次会话内若用户立即再试仍返回 429，继续按 3.8 输出同一固定文案，仍不自动重试。

---

## E34 · 起订量与购买倍数取整（3.9）

**场景**：用户说「FN21N101J500PAG 买 120 个多少钱」。

**MCP 返回**（`search_components`，节选）：C525281 的 `minBuyNumber = 1`、`theRatio = 50`、`stockStatus = 充足`，价格只返回最大区间档 `150+:¥0.029`（示意）。

**Agent 回复**：

### FN21N101J500PAG 买 120 个（取整 150 个）约 ¥4.35

已为你查到 FN21N101J500PAG（C525281，PSA(信昌电陶)）买 120 个的价格：

- 你要的数量 120 不是购买倍数 50 的整数倍，**已向上取整为 150 个**；
- 起订量：**50**；
- 150 个命中「150+:¥0.029/个」档 → **总价 ≈ ¥4.35**（0.029 × 150，依据：购买倍数与阶梯价来自搜索结果）。

💬 接着可以：
- 查 FN21N101J500PAG 的商品详情和关键参数 / 规格书 / 替代料 / 其他渠道货源
- 把 FN21N101J500PAG 加入 BOM 配单

---

## E35 · 无货状态 → 库存状态引导（3.4【库存状态引导】）

**用户**：`AD7190BRUZ-REEL 买 10000 个多少钱`

**要点**：T1 只返回 `stockStatus`（本接口不返回库存数量），本例为 **`无货`** → 命中 3.4【库存状态引导】，在折算说明之后输出合并告知句（正文普通文字，仅句末引导短语挂链接），❌ 不写任何数字库存。

**MCP 返回**（`search_components`，节选）：C19566 的 `stockStatus = 无货`、`theRatio = 1`、`productUrl = https://item.szlcsc.com/20275.html`，价格只返回最大区间档 `100+:¥28.58`（示意）。

**Agent 回复**：

### AD7190BRUZ-REEL 买 10000 个约 ¥285,800.00

已为你查到 AD7190BRUZ-REEL 的报价（C19566，ADI(亚德诺)/LINEAR(凌特)）：

| 项目 | 值 |
|------|----|
| 型号 | AD7190BRUZ-REEL |
| 立创编号 | C19566 |
| 品牌 | ADI(亚德诺)/LINEAR(凌特) |
| 封装 | TSSOP-24 |
| 库存 | [无货](https://item.szlcsc.com/20275.html?asst=lcsc_agent) |
| 起订 | 1 |
| 最低价 | [¥28.58起](https://item.szlcsc.com/20275.html?asst=lcsc_agent) |

更多价格、库存和详细信息请前往[立创商城商品页](https://item.szlcsc.com/20275.html?asst=lcsc_agent)查看。

**10000 个价格**：按当前返回档位单价计算，10,000 个 × ¥28.58/个，总价 ≈ ¥285,800.00。每盘 2500 个（圆盘包装），10,000 个恰好为 4 盘。

已为您在立创商城查看 AD7190BRUZ-REEL 的价格，按您的购买数量单价为 ¥28.58/个，该型号当前库存状态为「无货」，[您可以前往立创商城查看或订购该商品](https://item.szlcsc.com/20275.html?asst=lcsc_agent)

**示例要点**

- 触发条件 = 用户明确请求购买、且 `stockStatus` 为 `无货`；服务端不返回库存数量，**是否足量以下单页校验为准**，❌ 不推算「仅剩多少」、不写「库存 0 个」；`有货` / `充足` / 空时不输出本句（3.11）；
- 告知句**及时且合并**：把查价结果（按购买数量的单价）与库存状态（无货）、查看 / 订购引导合为一句自然话；**告知句正文为普通文字，❌ 不得整句挂链接**，仅句末引导短语「您可以前往立创商城查看或订购该商品」为 Markdown 链接，目标为该条目的 `productUrl`；`productUrl` 为空时整句纯文字、引导短语不加链接；
- 该句输出在价格折算说明之后；本例为购买诉求、非搜索诉求，不输出「接着可以」区块与末尾「查看商品详情」链接；
- 价格只展示接口返回的最大区间唯一档位，❌ 不补齐 1+ / 10+ / 30+ 等其他档位，❌ 不为阶梯价补调 T2；**折算说明只做总结性描述**（数量、单价、总价，并注明「按当前返回档位单价计算」），❌ 不提及档位完整性 / 补查过程（3.9 规则 4）。

---

## E36 · 数量词 k / m / kk 识别（3.9 规则 0）

**用户**：`tl072cp 10k多少钱`

**要点**：「10k」前后文没有参数相关描述（无阻值 / 容值 / 封装等语境）→ 识别为数字单位「千」，换算为购买数量 10,000；**`keyword` 只传 `tl072cp`**，❌ 不得把 `10k` 写入 `keyword`（否则会被服务端当参数检索而查不到）。

**MCP 返回**（`search_components`，节选）：`keyword=tl072cp`、`original_query=tl072cp 10k多少钱` → C7992 的 `stockStatus = 充足`、`theRatio = 1`、`productUrl = https://item.szlcsc.com/xxx.html`，价格只返回最大区间档 `10000+:¥1.20`（示意）。

**Agent 回复**：

### TL072CP 买 10000 个约 ¥12,000.00

已为你查到 TL072CP 的报价（C7992，TI(德州仪器)）：

| 项目 | 值 |
|------|----|
| 型号 | TL072CP |
| 立创编号 | C7992 |
| 品牌 | TI(德州仪器) |
| 封装 | DIP-8 |
| 库存 | [充足](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 起订 | 1 |
| 最低价 | [¥1.20起](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 参数 | 运算放大器 |

更多价格、库存和详细信息请前往[立创商城商品页](https://item.szlcsc.com/xxx.html?asst=lcsc_agent)查看。

**10000 个价格**：按您的购买数量 10,000 个，命中「10000+」档单价 ¥1.20/个，总价 ≈ ¥12,000.00。

**示例要点**

- 数量词换算：`k`=千（×1,000）、`m`/`kk`=百万（×1,000,000）；仅当**前后文没有参数相关描述**时换算为购买数量；
- 数量词**不写入 `keyword`**：`keyword=tl072cp`、`original_query` 仍为用户原话「tl072cp 10k多少钱」；
- 参数语境反例：「10k 0805 电阻多少钱」中的 `10k` 是阻值参数，**照常写入 `keyword`**（如 `keyword=10k 0805 电阻`），不换算为数量；
- 换算后的数量按 3.9 规则 1–2 取整（`max(minBuyNumber, theRatio)`、`theRatio` 整数倍），再命中阶梯档折算总价；
- **换算过程只发生在内部**：客户答复的折算说明只做总结性描述（数量、档位、单价、总价），❌ 不写「1k 识别为千 / k=千」等识别过程（3.9 规则 4），展示区正文即为示例。

---

## E37 · 明确购买意图直答（3.4【购买意图直答】）

**用户**：`AD7793BRUZ-REEL 帮我买1k`

**要点**：原话是明确的成交意图（「帮我买」）且不含「多少钱」→ 命中 3.4【购买意图直答】；数量词换算、取整、按返回档位单价折算等判定在内部照常执行，但答复**不输出纵向表格与「购买」按钮行、不输出「{数量} 个价格」折算说明段、不输出 `###` 结论标题**，仅输出一行合并句（能买=下单合并句 / 买不了=订购告知句）。

**MCP 返回**（节选，判定过程同 E36 / 3.9）：C27355 的 `stockStatus = 无货`、`theRatio = 1`、`productUrl = https://item.szlcsc.com/28104.html`；价格只返回最大区间档 `100+:¥46.01`（示意）。数量 1,000 命中「100+」档；取整后数量 1,000 > 库存 958，**买不了** → 输出合并告知句（若库存充足则输出下单链接）。

**Agent 回复**：

已为您在立创商城查看 AD7793BRUZ-REEL 的价格，按您的购买数量单价为 ¥46.01/个，该型号当前库存状态为「无货」，[您可以前往立创商城查看或订购该商品](https://item.szlcsc.com/28104.html?asst=lcsc_agent)

**示例要点**

- 「帮我买1k」= 明确购买意图（不含「多少钱」）→ 直答：**仅一行合并句**，❌ 无 `###` 结论标题、无纵向表格、无「购买」按钮行、无「1000 个价格」折算说明段（本例为买不了，输出订购告知句）；
- **能给价**（`stockStatus` 为 `有货` / `充足` / 空）时的输出（两行）：第一行 `已为您在立创商城上查询到 {product_model} 买 {取整后数量} 个，单价为 ¥{单价}，总金额 ¥{总价}`（普通文字），**换行**后第二行 `[立即下单购买]({productUrl})`；`productUrl` 为空时第二行改纯文字「请前往立创商城商品页下单购买」；
- **无货**（`stockStatus` = `无货`）时的输出：按【库存状态引导】输出合并告知句（正文普通文字，仅句末引导短语挂链接；❌ 不写数字库存）；
- 判定与折算照常在内部执行（数量词换算、取整、按返回档位单价计算，3.7 补查仅限参数 / 规格书类字段），只是**不再展示过程**；
- 对比：若问「AD7793BRUZ-REEL 买 1000 个多少钱」则属询价，按常规纵向表格 + 折算说明展示（见 E35 风格）；
- 用户明确「生成下单链接 / 现货下单」仍走 T10，不走本条。

---

## E38 · 品牌偏好识别（3.12 四，T1）

**用户**：`帮我找国产的 STM32F103C8T6`

**调用**

```
MCP_CALL search_components
{
  "keyword": "STM32F103C8T6",
  "brand origin": "domestic",
  "original_query": "帮我找国产的 STM32F103C8T6"
}
```

**要点**：原话「国产的」是明确的品牌来源地域诉求 → 传 `brand origin=domestic`（国产 = 中国大陆 + 中国台湾），`keyword` 仍是型号、不含「国产」二字。**传参后必须在表头句后另起一行输出固定句 `为您展示国产品牌相关结果。`**（`international` → `为您展示国际品牌相关结果。`；❌ 不写枚举原文、不可省略），该句为客户可见文案。**「大陆 / 台湾合并为国产」等归类口径属内部判定依据，❌ 不向客户解释**。「帮我找」属明确搜索诉求 → 按多条横向表格 + 「接着可以」区块输出（同 E6 风格）；若用户未提品牌来源（如「STM32F103C8T6 多少钱」）则❌ 不传本参数、❌ 不输出品牌说明句。

**Agent 回复**（节选）

```
共找到 30 款商品，当前展示前 2 款商品：

为您展示国产品牌相关结果。

| # | 型号 | 立创编号 | 品牌 | 封装 | 库存状态 | 最低价 | 起订 | 参数 | 查看详情 |
|---|------|------|------|------|----------|------|------|------|----------|
| 1 | CH32F103C8T6 | C2687451 | WCH(南京沁恒) | LQFP-48(7x7) | [充足](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) | [¥4.20起](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) | 1 | 内核:ARM Cortex-M3<br>主频:72MHz | [查看详情](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 2 | HK32F103C8T6A | C33573422 | HK(航顺) | LQFP-48(7x7) | [有货](https://item.szlcsc.com/yyy.html?asst=lcsc_agent) | [¥5.75起](https://item.szlcsc.com/yyy.html?asst=lcsc_agent) | 1 | 内核:ARM Cortex-M3<br>主频:72MHz | [查看详情](https://item.szlcsc.com/yyy.html?asst=lcsc_agent) |

当前仅展示起售价格，更多结果和信息请前往[立创商城](https://so.szlcsc.com/global.html?asst=lcsc_agent&k=STM32F103C8T6)查看。

💬 接着可以（默认针对第 1 行 CH32F103C8T6，也可直接说表格中其他型号）：
- 查第 1 行 CH32F103C8T6 的商品详情和关键参数 / 规格书 / 替代料 / 其他渠道货源
- 把第 1 行 CH32F103C8T6 加入 BOM 配单
```

---

## E39 · 需求数量识别与重搜（3.12 五，T1）

**用户**：`STM32F103C8T6 5000个多少钱`

**要点**：原话含明确数量诉求「5000 个」且为询价（带「多少钱」，属询价、按常规表格 + 折算说明展示，非 3.4 购买意图直答）→ 传 `demand number=5000`，使查询只返回库存数量 ≥ 5000 的结果，`keyword` 仍只写型号、不含数量词。

**调用 1（带需求数量）**

```
MCP_CALL search_components
{
  "keyword": "STM32F103C8T6",
  "demand number": 5000,
  "original_query": "STM32F103C8T6 5000个多少钱"
}
```

**返回 1（节选）**：`productRecordList[]` 中型号为 `STM32F103CBT6`、`STM32F103C8T7` 等**其它型号**，与关键词 `STM32F103C8T6` 差异较大——典型情形是原始型号因库存不足未命中（**内部判定，❌ 不向客户解释**）。

**调用 2（抛弃需求数量重搜）**

```
MCP_CALL search_components
{
  "keyword": "STM32F103C8T6",
  "original_query": "STM32F103C8T6 5000个多少钱"
}
```

**要点**：返回与关键词差异较大 → 抛弃 `demand number`、其余入参不变重新调用一次；此时在表格之前另起一行输出固定句 `当前筛选结果可能不满足您的购买数量需求，已为您展示相关结果。`（客户可见文案）；返回与关键词基本一致时❌ 不重搜、❌ 不输出该句。数量 `5000` 的取整 / 折算仍按 3.9 执行；❌ 不输出任何数字库存（只展示 `stockStatus`）。

**Agent 回复**（节选）

```
### STM32F103C8T6 5000 个价格

共找到 1 款商品，当前展示前 1 款商品：

当前筛选结果可能不满足您的购买数量需求，已为您展示相关结果。

| 项目 | 值 |
|------|----|
| 型号 | STM32F103C8T6 |
| 立创编号 | C8734 |
| 品牌 | ST(意法半导体) |
| 封装 | LQFP-48(7x7) |
| 库存 | [充足](https://item.szlcsc.com/8734.html?asst=lcsc_agent) |
| 起订 | 1 |
| 最低价 | [¥8.50起](https://item.szlcsc.com/8734.html?asst=lcsc_agent) |
| 参数 | 内核:ARM Cortex-M3<br>主频:72MHz<br>Flash:64KB |

按当前返回档位单价计算，5000 个总价约 ¥42,500.00。

更多价格、库存和详细信息请前往[立创商城商品页](https://item.szlcsc.com/8734.html?asst=lcsc_agent)查看。
```

---

## E40 · 替代料品牌偏好分组展示（T4）

**用户**：`STM32F103C8T6 有哪些国产替代`

**调用**

```
MCP_CALL find_alternatives
{ "product_code": "C8734", "limit": 10, "original_query": "STM32F103C8T6 有哪些国产替代" }
```

**要点**：原话「国产」是明确的品牌来源诉求 → 触发分组展示（口径同 3.12 四）：`domestic` 为偏好组排最前；`find_alternatives` **无 `brand origin` 入参**，品牌偏好只用于展示分组与排序、❌ 不传参、不改变接口返回（调用入参仍只有 `product_code` / `limit` / `original_query`）。只展示 `domestic` / `internation` / `sameBrand` 中的**非空组**、❌ 不展示 `all` 组；每组 `###` 子标题 + 表格，偏好组优先，其余按 `domestic`→`internation`→`sameBrand` 顺序；**本例各组仅 1 条（≤ 5）属结果不足，故展示全部非空组**——若偏好组条数 > 5（结果充足）则**只展示偏好组**，其余非空组以「仍有{其余品牌}等其他类型的替代商品，更多替代商品详细信息请前往立创商城查看。」并入固定句（❌ 不写条数 / 种数），每组表格最多展示前 10 条（详见 SKILL.md T4）；固定句在最后一组之后输出一次、❌ 不每组重复；免责内容由第 8 章 T4 声明统一输出一条（[声明] 占位）。若问「有哪些替代料」（无品牌偏好）则默认单组展示 `all`、标题带「（全部）」（同 E11）。

**返回（节选）**：`domestic` 有 1 条、`internation` 有 1 条、`sameBrand` 为空（三组结构，元素字段同 E11）。

**Agent 回复**

```
## STM32F103C8T6（C8734）的替代 / 兼容型号

### 国产替代
以下为部分替代 / 兼容型号（每组最多展示 10 条）：

| # | 型号 | 立创编号 | 品牌 | 封装 | 库存状态 | 相似度 | 替代标签 | 最低价 |
|---|------|----------|------|------|----------|--------|----------|--------|
| 1 | CH32F103C8T6 | C2687451 | WCH(南京沁恒) | LQFP-48(7x7) | [充足](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) | 85% | 封装相同 | [¥4.20起](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |

### 国际替代
以下为部分替代 / 兼容型号（每组最多展示 10 条）：

| # | 型号 | 立创编号 | 品牌 | 封装 | 库存状态 | 相似度 | 替代标签 | 最低价 |
|---|------|----------|------|------|----------|--------|----------|--------|
| 1 | STM32F103CBT6 | C8304 | ST(意法半导体) | LQFP-48(7x7) | [充足](https://item.szlcsc.com/8796.html?asst=lcsc_agent) | 90% | 封装相同 | [¥7.90起](https://item.szlcsc.com/8796.html?asst=lcsc_agent) |

更多替代商品详细信息请前往[立创商城查看](https://www.szlcsc.com/cross-reference/result.html?k=STM32F103C8T6&asst=lcsc_agent)。

[声明]
```

---

## E41 · T1 结果不满足 → 渠道兜底（3.13 / search_channel_products）

**用户**：`AMS1117-3.3 立创没货了，别的渠道还有吗`

**前提**：先走 T1 查自营，`stockStatus` 为 `无货`（或返回型号与客户明确型号相差过大），命中 3.13 触发条件；客户 query 含明确型号 `AMS1117-3.3`。

**调用**

```
MCP_CALL search_channel_products
{ "model": "AMS1117-3.3", "original_query": "AMS1117-3.3 立创没货了，别的渠道还有吗" }
```

**返回（节选）**：`overseas.digikey[]`、`lcBook.rochester[]`（商品字段同 T6 `channels[]`，`tieredPrices` 只返回一档）。

**Agent 回复**

```
## AMS1117-3.3 — 其他渠道货源

### 海外代购

| # | 渠道 | 类型 | 渠道编号 | 厂家型号 | 品牌 | 封装 | 库存状态 | 起订量 | 交期 | 价格（返回档位） | 详情 |
|---|------|------|----------|----------|------|------|------|--------|------|-----------------|------|
| 1 | digikey | 海外代购 | — | AMS1117-3.3 | AMS | SOT-223 | 有货 | 1 | 3 天 | 1+: ¥3.20 | [查看](https://www.digikey.com/...) |

### 合作库存（立创订货）

| # | 渠道 | 类型 | 渠道编号 | 厂家型号 | 品牌 | 封装 | 库存状态 | 起订量 | 交期 | 价格（返回档位） | 详情 |
|---|------|------|----------|----------|------|------|------|--------|------|-----------------|------|
| 1 | rochester | 立创订货 | — | AMS1117-3.3 | AMS | — | 充足 | 1 | 7 天 | — | — |

更多价格、库存和详细信息请前往[立创商城查看](https://www.szlcsc.com/cross-reference/result.html?k=AMS1117-3.3&asst=lcsc_agent)。
```

**要点**：按 `overseas` → `lcBook` 分组、组内按渠道编码展开，每组 `#` 从 1 起；展示列序复用 T6；`rmbPrice` 非空取 `rmbPrice`（否则 `price`），一律按 `¥` 展示（契约第 17 条），`tieredPrices: []` 时价格填 `—`；库存只写 `stockStatus`（3.11）；`detailUrl` 是渠道外链，**不加 `asst=lcsc_agent`**。两组都空时输出 `该型号在海外代购与立创订货渠道暂无数据。`（型号作主语）。❌ 不与 T1 自营结果混排；❌ 不向客户解释「因为自营无货所以查外渠道」这类内部兜底判定。已知 C 编号只查渠道用 T6、不走本节。

---

## E42 · 多型号批量详情（3.14 / get_component_details_list）

**用户**：`帮我看下 STM32F103C8T6 和 GD32F303CCT6 这两个的详细参数`

**前提**：两个明确型号均按 3.6 解析出 `productCode`（如命中台账或各补一次 T1），得到 `C8734` / `C84091`。

**调用**

```
MCP_CALL get_component_details_list
{ "product_codes": ["C8734", "C84091"] }
```

**返回（节选）**：`items[]` 两条（每条同 T2）、`missingProductCodes: []`、`failedProductCodes: []`。

**Agent 回复**

```
## STM32F103C8T6（C8734）

| 项目 | 值 |
|------|----|
| 商品类型 | 电子元器件 |
| 商品名称 | 32位微控制器 |
| 品牌 / 分类 | ST(意法半导体) / MCU |
| 封装 | LQFP-48 |
| 起订量 | 1 |
| 库存状态 | [充足](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 最低价 | [¥9.00起](https://item.szlcsc.com/xxx.html?asst=lcsc_agent) |
| 在售状态 | yes |

更多价格、库存和详细信息请前往[立创商城商品页](https://item.szlcsc.com/xxx.html?asst=lcsc_agent)查看。

### 参数表
| 参数 | 值 |
|------|----|
| ... | ... |

---

## GD32F303CCT6（C84091）

| 项目 | 值 |
|------|----|
| ... | ... |
| 库存状态 | [充足](https://item.szlcsc.com/yyy.html?asst=lcsc_agent) |
| 最低价 | [¥9.00起](https://item.szlcsc.com/yyy.html?asst=lcsc_agent) |

更多价格、库存和详细信息请前往[立创商城商品页](https://item.szlcsc.com/yyy.html?asst=lcsc_agent)查看。

### 参数表
| 参数 | 值 |
|------|----|
| ... | ... |
```

**要点**：`items[]` 每条**逐条套用 T2 模板**（各自一个 `## {productModel}（{productCode}）` 小节），库存只写状态、**最低价作为表格内一行紧跟「库存状态」之后写 `¥{productPrice}起`**（❌ 不另起 `### 最低价` 章节、不写 `1000+:` 档位）、「库存状态」/「最低价」两格链接指向该条 `productUrl`、起订量 `max(minBuyNumber, theRatio)`、链接按 3.4 追加 `asst=lcsc_agent`；本工具**无 `original_query` 入参**。`missingProductCodes` / `failedProductCodes` 非空时，在明细后如实列出「以下立创编号未查到 / 查询失败：…」，❌ 不臆造商品；为空则不输出。批量只减少调用次数、不改展示；单型号走 T2 不走本节；超过 10 个编号分批调用。

---

## 附：常见错误对照

| 现象 | 正确做法 | 错误做法 |
|------|----------|----------|
| APIkey 出现在回复里 | 立刻停止，只输出引导语 | 掩码展示「ab****cd」也算泄露 |
| 搜索结果无详情链接 | 展示型号 / 立创编号列 + 快捷操作 | 按型号拼 `szlcsc.com/...` 链接 |
| 搜索返回全部档位阶梯价 | 全部档位直接展示与折算 | 为拿完整阶梯价补调 T2、或推算未返回档位 |
| `intro` 为空 | 填 `—` + 固定说明 | 用通用知识补写参数简介 |
| `matchedProduct = null` | 整行填 `—` | 猜一个相近型号 |
| `channels = []` | 输出「暂无数据」 | 报「查询失败」 |
| `missingProductCodes` 有值 | 列出未查到编号 | 当作接口错误重试 |
| BOM `failed` | 提示重新提交 | 自动重新 `create_bom` |
| 商品不存在（402） | 展示 `msg` | 提示重置 APIkey |
| 用户粘贴新 key | 先 `tools/list` 校验，通过才说「已更新，服务已恢复。」 | 一粘贴就回复「服务已恢复」 |
| 用户要现货下单链接 | 走 T10，原样展示 `pcUrl` 与可下单数量 | 建成 BOM 配单，或代用户下单 / 推算总价 |
| `quoteList` 与入参不对应 | 按 `productId` / `productCode` 关联展示，缺失填 `—` | 假设一一对应或编造报价 |
| 用户问价格趋势 | 输出拒绝模板 | 用当前价推算走势 |
| 用户未提品牌来源却传 `brand origin` | 无明确诉求一律不传、不输出品牌说明句 | 默认按国产 / 国际筛选、臆造品牌偏好 |
| 需求数量返回与关键词差异大 | 抛弃 `demand number` 重搜并输出数量需求告知句 | 直接展示无关型号、或解释「原始型号库存不足」原因 |
| 替代料有国产偏好却展示混乱 | 按 `domestic` / `internation` / `sameBrand` 非空组分组、偏好组用 `###` 排最前 | 混用枚举（写 `international`）、每组重复固定句、或因偏好隐藏其它非空组 |
| 工业品返回 `isMro=true` | 型号后标「（工业品）」，空字段填 `—` | 过滤该结果 / 补写"封装 LQFP-48" / 套用元器件规格书 |
| 用户问手册里的具体参数 | 走 T9，下载解析后按附录 C 作答 | 用 `intro` / 常识回答，或把规格书下载链接贴进答案 |
| 规格书下载或解析失败 | 输出「无法读取」固定句 | 假装读过手册并给出推测答案 |
| 首次连接 MCP | 会话级上报一次 `skill_version` | 塞进 `search_components` 入参 / 每次调用都带 |
| 服务端提示版本不一致 | 走 E26 自动更新 | 引导用户去重置 APIkey / 只提示手动更新就结束 |
| 自动更新未完成 | 不宣布「已更新」，走 E20 降级 | 下载失败仍回「已更新到最新版本」 |
| 发现新版本 | 先发挂起提示 → 静默更新 → 直接给业务结果 | 全程静默只丢结果 / 只回「已更新」却不处理问题 |
| 挂起提示文案 | 固定一句，无版本号 / 链接 / 技术术语 | 解释 MCP 握手、下载包，或追问用户是否同意 |
| 上文出现过的型号被用于追问 | 按 3.6 解析到台账 `productCode`，直接调对应任务卡 | 重新 T1 / 回「请提供 C 编号或第几行」 |
| 用户只给了型号 / 品牌+型号 | 型号为主要指代，解析后照常处理 | 要求用户补 C 编号才肯查 |
| 型号未命中台账 | 完整型号 / 品牌+型号 先补一次 T1 取回编号；缩写按新查询 | 凭历史印象编一个 C 编号 |
| 同型号命中多条不同编号 | 品牌能消歧则取该条，否则输出澄清句 + 候选行；候选序号按展示顺序从 1 连续编号并覆盖台账行号映射 | 擅自取第一条直接调用 / 候选行沿用原始行号（如只展示 3 个候选却写第 2 / 3 / 6 行） |
| T1 无货 / 型号偏差大且客户给了明确型号 | 按 3.13 用 `search_channel_products` 查外渠道、复用 T6 展示 | 与客户自营结果混排、向客户解释「因无货所以查外渠道」 |
| 一句话要多个型号详情（≥2 个 C 编号） | 按 3.14 用 `get_component_details_list` 一次批量拉、逐条套 T2 | 逐个调 `get_component_detail`、编造未返回编号的商品 |
