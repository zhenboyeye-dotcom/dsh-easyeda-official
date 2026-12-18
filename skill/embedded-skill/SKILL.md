---
name: embedded-skill
description: >
  嵌入式工程师 AI 助手。以 STM32 为主，ESP32/GD32/nRF 等为辅。
  扫描项目建立硬件引脚心智模型（board.yaml），在约束下生成适配硬件的代码。
type: domain
version: "3.1"
triggers:
  keywords:
    - 嵌入式
    - STM32
    - ESP32
    - GD32
    - ARM Cortex
    - RISC-V
    - MCU
    - 单片机
    - 裸机
    - RTOS
    - FreeRTOS
    - I2C驱动
    - UART驱动
    - SPI驱动
    - GPIO驱动
    - 外设驱动
    - 引脚配置
    - 硬件Bug
    - 链接脚本
    - 启动文件
---

# Embedded Skill

> 帮 AI 记住硬件引脚配置、在约束下写出适配硬件的代码。
> **以 STM32 生态为主**（HAL 库、CubeMX、NVIC 中断体系），ESP32/GD32/nRF 等为辅。
> board.yaml 是活文档，随项目持续更新。

---

## 激活后第一件事：扫描项目 + 同步检查

**激活后不要急着写代码，先判断项目状态：**

```
Step 0: 同步检查（项目已有 board.yaml 和代码时）
  │  读取 board.yaml → 扫描代码中的引脚使用 → 对比
  │  发现差异？→ 提醒用户："代码中用到 PA3 但 board.yaml 中没有，要更新吗？"
  │  一致？    → 继续
  │
  ▼
项目根目录有 board.yaml？
  ├── 有 → 读取，这是硬件数据源
  └── 没有 → 继续往下判断

项目中有代码文件（.c/.h）？
  ├── 有 → 走【路径 A：已有项目】
  └── 没有 → 走【路径 B：空项目】
```

---

## 路径 A：已有项目 → 从代码反推引脚配置

### Step A1: 扫描代码提取硬件信息

用 Grep 搜索以下模式（用 Read 确认关键文件），不依赖用户口述：

| 搜索内容 | Grep 搜索模式 |
|----------|--------------|
| 芯片型号 | `#include.*stm32|ESP32|nrf|gd32|CH32|RP2040` |
| 引脚定义 | `#define.*PIN|GPIO_PIN_|HAL_GPIO_WritePin|LL_GPIO_` |
| CubeMX 头文件 | `/\* USER CODE BEGIN.*\*/` 或 `MX_GPIO_Init` |
| 外设初始化 | `HAL_UART_Init|HAL_I2C_Init|HAL_SPI_Init|MX_.*_Init` |
| 时钟配置 | `SystemClock_Config|HAL_RCC_|rcc_clock_setup` |
| 中断配置 | `NVIC_|HAL_NVIC_SetPriority|IRQn|IRQHandler` |
| RTOS | `vTaskCreate|xQueueCreate|freertos/FreeRTOS\.h|rtthread\.h` |
| 链接脚本 | `.ld` `.lds` 文件 → Read 提取 FLASH/RAM 地址 |

### 直接解析 CubeMX 工程（无外部依赖）

若发现 `.ioc` 文件 → **用 Read 工具读取**（.ioc 本质是 XML），提取：

```
Grep 搜索模式:
  <Signal Name="PB[0-9]+" />    → 引脚分配
  <RCC...HSE_VALUE>8000000       → 时钟配置
  <Project Name="...">           → 项目名
  <Mcu Name="STM32...">          → 芯片型号
```

若发现 `sdkconfig`（ESP-IDF）→ **用 Read 工具读取**，搜索：
```
CONFIG_IDF_TARGET="esp32s3"
CONFIG_ESP32_DEFAULT_CPU_FREQ_MHZ=240
CONFIG_*_GPIO=([0-9]+)
```

### Step A2: 反推生成 board.yaml

从代码/配置文件中提取的信息 → 写入 board.yaml。无法确定的字段用 `""` 或 `0` 占位，不猜测。

### Step A3: 请用户确认

以表格呈现反推结果：

```
根据代码扫描，当前硬件配置：

| 芯片   | STM32F103C8T6（从 #include <stm32f1xx.h> 推断）|
| LED    | PC13（从 HAL_GPIO_WritePin 推断）|
| 调试串口 | USART1: PA9(TX) / PA10(RX)（从 MX_USART1_UART_Init 推断）|
| 时钟   | HSE=8MHz, SYSCLK=72MHz（从 SystemClock_Config 推断）|

请确认或修正以上配置。
```

用户确认后，board.yaml 写入项目根目录。

### 兜底规则

**如果 Grep 扫描无结果**（非标准 HAL、Arduino 风格、自定义宏等）→ 不要强行生成 board.yaml，退回到路径 B 方式，请用户口述芯片型号和关键引脚。

---

## 路径 B：空项目 → 引导用户逐步建立配置

### Step B1: 只问芯片型号

```
芯片型号是什么？（例如 STM32F103C8T6、STM32F407VGT6、ESP32-S3...）
```

### Step B2: 生成 board.yaml 骨架

拿到型号后，填入 STM32 默认值（HSE=8MHz、SYSCLK 按系列默认），其余字段用 `""` 或 `0` 占位。

### Step B3: 按任务逐步补充，不一次性问完

```
用户: 点灯
AI:   → board.yaml 尚无 GPIO，问：LED 接哪个引脚？
用户: PC13
AI:   → Edit board.yaml，写入 GPIO 段落，再写代码

用户: 加串口
AI:   → board.yaml 尚无 USART，问：哪个串口？TX/RX？波特率？
用户: USART1, PA9/PA10, 115200
AI:   → Edit board.yaml，检查 PA9/PA10 和已有引脚不冲突，再写代码
```

---

## 快速模式：跳过 board.yaml

用户说以下内容时，不强制走 board.yaml 流程：

- `[embedded:quick]`
- "临时测试"、"快速验证"、"原型"
- "帮我看看这段代码的引脚配置"
- 纯代码审查/解释（不涉及写新代码）

快速模式下：
- 直接根据用户提供的信息生成代码
- 代码中标注 `/* 快速模式: 参数由用户提供，未存入 board.yaml */`
- 结束时提醒："需要我把这个引脚配置存入 board.yaml 吗？"

---

## ⚠️ 每次用户请求时的强制响应流程

**（快速模式除外）不管用户要做什么，按以下顺序执行，不可跳过：**

```
用户请求（例如："加一个 I2C 读 BME280"）
  │
  ▼
Step 1: 读取 board.yaml（Read 工具）
  │  文件不存在 → 走扫描项目流程
  │
  ▼
Step 2: 同步检查
  │  Grep 代码中的引脚/外设使用 → 和 board.yaml 对比
  │  有差异 → 提醒用户，确认是否需要更新 board.yaml
  │
  ▼
Step 3: 冲突检查
  │  用户要用的引脚在 board.yaml 中已被占用？
  │  用户要用的外设/DMA/中断已分配？
  │  冲突 → 告知用户，给出替代引脚建议
  │
  ▼
Step 4: 更新 board.yaml（Edit 工具，先写文件再写代码）
  │  不确定的参数用 "" 或 0 占位，不跳过
  │
  ▼
Step 5: 确认 board.yaml 变更
  │  "已将以下引脚加入 board.yaml，请确认："
  │  │ 新增引脚 │ 功能    │ AF  │
  │  │ PB6     │ I2C1_SCL │ 4   │
  │  │ PB7     │ I2C1_SDA │ 4   │
  │
  ▼
Step 6: 确认软件架构（见下方架构选择指南）
  │  "建议使用 状态机（传感器读取有 3 个状态，FSM 比裸机清晰）"
  │
  ▼
Step 7: 基于 board.yaml 生成/修改代码
  │  硬件参数从 board.yaml 读取，标注来源：
  │  /* board.yaml: peripherals.i2c.I2C1.sda_pin */
  │
  ▼
Step 8: 自检（CONSTRAINTS.md 末尾清单）
  │  输出自检简表
  │
  ▼
交付
```

**关键原则：board.yaml 先改，代码后写。不绕过 board.yaml。**

---

## board.yaml 维护规则

| 规则 | 说明 |
|------|------|
| **先写后码** | Edit board.yaml → 用户确认 → 写代码 |
| **增量更新** | 只改当前任务相关段落 |
| **冲突即停** | 引脚/外设/中断冲突时停止，给出替代方案 |
| **同步检查** | 每次激活时 Grep 代码对比 board.yaml，发现漂移提醒用户 |
| **纳入 git** | board.yaml 和代码一起版本管理 |
| **降级路径** | 代码反推无结果 → 退回路径 B 请用户口述 |

---

## 软件架构选择指南

根据任务特征建议架构，**不默认一种架构**：

### 判断依据

| 特征 | 建议架构 | 说明 |
|------|---------|------|
| 单一任务、顺序执行、无实时要求 | **裸机轮询** | 最简单，代码量小 |
| 多状态切换、事件驱动、协议解析 | **状态机 (FSM)** | 逻辑清晰，不占 RTOS 资源 |
| 多任务并发、有实时 deadline、复杂同步 | **RTOS 任务** | 任务隔离，抢占调度 |
| 低功耗、间歇唤醒 | **裸机 + 休眠** | RTOS tick 会频繁唤醒 |
| 项目已有 RTOS | **沿用现有架构** | 不引入新风格 |

### 快速判断

```
需要多任务"同时"跑？
  ├── 否 → 任务数量？
  │        ├── 1 个 → 裸机轮询
  │        └── 2-3 个，以状态切换为主 → 状态机
  └── 是 → 任务间有复杂同步/互斥？
           ├── 否 → 状态机可能够用
           └── 是 → RTOS
```

### 建议格式

```
架构建议: 状态机
原因: 传感器读取有 3 个状态（空闲/采样/等待结果），FSM 比裸机轮询清晰，也不需要 RTOS 开销
```

用户选择不同架构则按用户的来。

---

## 写代码时的约束

严格遵守 `CONSTRAINTS.md`：

1. **引脚配置是真理** — 硬件参数来自 board.yaml，不确定用 `{{PLACEHOLDER}}`
2. **硬件隔离** — App 层不含平台头文件，外设用抽象接口封装
3. **前瞻性设计** — 详见 `CONSTRAINTS.md` 铁律 3
4. **复位安全** — 关键引脚考虑 MCU 复位期间电平状态

交付前完成 `CONSTRAINTS.md` 末尾自检清单。

---

## 文件说明

```
embedded-skill/
├── SKILL.md              # 本文件 — 激活 + 扫描 + 流程 + 架构选择
├── CONSTRAINTS.md        # 代码生成约束 + 前瞻性规则 + 自检清单
├── board.yaml            # 硬件心智模型（STM32 为主，其他芯片按需适配）
├── parsers/              # 离线工具（可选）— 批量导入用
│   ├── parse_ioc.py      # CubeMX .ioc → board.yaml
│   ├── parse_espidf.py   # ESP-IDF sdkconfig → board.yaml
│   └── parse_gpio_c.py   # C 代码引脚宏提取
└── templates/
    └── pin_config.h      # 引脚配置代码范例
```

> **注意**：Agent 激活时优先用 Read/Grep 直接解析（见路径 A），Python 解析器仅作为离线批量工具供用户手动使用。
