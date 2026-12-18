#!/usr/bin/env python3
"""
parse_ioc.py — CubeMX .ioc 文件解析器

功能：
  - 解析 STM32 CubeMX .ioc 文件（ISO-8859-1 编码）
  - 提取芯片型号、引脚分配、外设配置、时钟参数
  - 输出 board.yaml 格式（与 SKILL.md 配套的结构化配置）
  - 输出 board.md 格式（人类可读版本）

用法：
  python parse_ioc.py <project.ioc> [--yaml] [--md] [--output DIR]

选项：
  --yaml    输出 board.yaml（默认）
  --md      输出 board.md
  --output  指定输出目录（默认与 .ioc 同目录）
  --all     同时输出 board.yaml 和 board.md
"""

import re
import sys
import os
import json
import argparse
from pathlib import Path
from typing import Optional

# ---------------------------------------------------------------------------
# 常量
# ---------------------------------------------------------------------------
_IOC_ENCODING = "iso-8859-1"

# 系列 → vendor/core 映射（完整版 + 动态推断）
_SERIES_INFO = {
    "STM32F0": {"vendor": "STMicroelectronics", "core": "Cortex-M0",   "fpu": False, "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32F1": {"vendor": "STMicroelectronics", "core": "Cortex-M3",   "fpu": False, "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32F2": {"vendor": "STMicroelectronics", "core": "Cortex-M3",   "fpu": False, "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32F3": {"vendor": "STMicroelectronics", "core": "Cortex-M4",   "fpu": True,  "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32F4": {"vendor": "STMicroelectronics", "core": "Cortex-M4",   "fpu": True,  "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32F7": {"vendor": "STMicroelectronics", "core": "Cortex-M7",   "fpu": True,  "cache": True,  "flash_kb": 0,   "ram_kb": 0},
    "STM32H5": {"vendor": "STMicroelectronics", "core": "Cortex-M33",  "fpu": True,  "cache": True,  "flash_kb": 0,   "ram_kb": 0},
    "STM32H7": {"vendor": "STMicroelectronics", "core": "Cortex-M7",   "fpu": True,  "cache": True,  "flash_kb": 0,   "ram_kb": 0},
    "STM32L0": {"vendor": "STMicroelectronics", "core": "Cortex-M0+",  "fpu": False, "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32L1": {"vendor": "STMicroelectronics", "core": "Cortex-M3",   "fpu": False, "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32L4": {"vendor": "STMicroelectronics", "core": "Cortex-M4",   "fpu": True,  "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32L5": {"vendor": "STMicroelectronics", "core": "Cortex-M33",  "fpu": True,  "cache": True,  "flash_kb": 0,   "ram_kb": 0},
    "STM32G0": {"vendor": "STMicroelectronics", "core": "Cortex-M0+",  "fpu": False, "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32G4": {"vendor": "STMicroelectronics", "core": "Cortex-M4",   "fpu": True,  "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32U5": {"vendor": "STMicroelectronics", "core": "Cortex-M33",  "fpu": True,  "cache": True,  "flash_kb": 0,   "ram_kb": 0},
    "STM32WB": {"vendor": "STMicroelectronics", "core": "Cortex-M4",   "fpu": True,  "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32WL": {"vendor": "STMicroelectronics", "core": "Cortex-M4",   "fpu": True,  "cache": False, "flash_kb": 0,   "ram_kb": 0},
    "STM32MP1": {"vendor": "STMicroelectronics", "core": "Cortex-A7+M4","fpu": True, "cache": True,  "flash_kb": 0,   "ram_kb": 0},
}

# 根据芯片型号字符串后缀推断 Flash/RAM 大小（单位：KB）
# STM32 型号编码规则，例如 STM32F407VGT6 → F407, V=100pin, G=1024KB Flash, T=LQFP, 6=温度
_STM32_FLASH_SIZE_MAP = {
    "4": 16,   "6": 32,   "8": 64,   "B": 128,
    "C": 256,  "D": 384,  "E": 512,  "F": 768,
    "G": 1024, "H": 1536, "I": 2048, "J": 4096,
}


def _parse_flash_ram_from_model(model: str) -> dict:
    """从 STM32 型号字符串推断 Flash 和 RAM 大小（单位：bytes）"""
    result = {"flash_size": 0, "ram_size": 0}

    # STM32 型号格式: STM32F407VGT6
    # 去掉前缀 "STM32"
    rest = model.replace("STM32", "", 1) if model.startswith("STM32") else model

    # STM32 型号编码: STM32F407VGT6
    #   F=系列, 407=产品线, V=引脚数, G=Flash代码, T=封装, 6=温度
    # 匹配: 系列字母 + 数字 + 引脚字母 + Flash代码 + 封装字母 + 温度数字
    import re
    match = re.search(r"[A-Z](\d+)[A-Z]([4-8BCDEFGHIJ])[A-Z]\d?", rest)
    if match:
        flash_code = match.group(2)
        result["flash_size"] = _STM32_FLASH_SIZE_MAP.get(flash_code, 0) * 1024

        line_code = match.group(1)  # 如 "407"
        # RAM 近似推断（按系列常见规格）
        ram_guess = {
            "F103": 20 * 1024,  "F407": 192 * 1024, "F429": 256 * 1024,
            "F405": 192 * 1024, "F411": 128 * 1024, "F401": 96 * 1024,
            "F103C8": 20 * 1024, "F103CB": 20 * 1024,
        }
        for key, val in ram_guess.items():
            if key in model:
                result["ram_size"] = val
                break

    return result

# ---------------------------------------------------------------------------
# 内部数据结构
# ---------------------------------------------------------------------------

class IocParseError(Exception):
    """解析异常（文件损坏、格式不识别等）"""
    pass


class IocReader:
    """安全读取 .ioc 文件内容"""

    def __init__(self, path: str):
        self.path = Path(path)
        self._content: Optional[str] = None
        self._lines: Optional[list[str]] = None

    def read(self) -> str:
        """懒加载读取整个文件内容"""
        if self._content is None:
            try:
                with open(self.path, "r", encoding=_IOC_ENCODING) as f:
                    self._content = f.read()
            except FileNotFoundError:
                raise IocParseError(f"文件不存在: {self.path}")
            except UnicodeDecodeError as e:
                raise IocParseError(f"编码错误（尝试 ISO-8859-1）: {e}")
            except OSError as e:
                raise IocParseError(f"读取失败: {e}")
        return self._content

    def lines(self) -> list[str]:
        """按行读取（带行号，便于调试）"""
        if self._lines is None:
            self._lines = self.read().splitlines()
        return self._lines

    def find(self, pattern: str, group_idx: int = 1) -> list[str]:
        """查找所有匹配项，返回第 group_idx 个捕获组"""
        results = []
        regex = re.compile(pattern)
        for line in self.lines():
            m = regex.search(line)
            if m:
                results.append(m.group(group_idx).strip())
        return results

    def find_one(self, pattern: str, group_idx: int = 1) -> Optional[str]:
        """查找唯一匹配项，未找到或找到多个均报错"""
        hits = self.find(pattern, group_idx)
        if not hits:
            return None
        if len(hits) > 1:
            sys.stderr.write(f"警告: 模式 '{pattern}' 在文件中有多处匹配，仅使用第一个\n")
        return hits[0]

    def section(self, prefix: str) -> list[tuple[str, str]]:
        """返回所有以 prefix 开头的行，形如 [(key, value), ...]"""
        pairs = []
        for line in self.lines():
            if line.startswith(prefix):
                # 分离 key=value
                if "=" in line:
                    key, val = line.split("=", 1)
                    pairs.append((key.strip(), val.strip()))
        return pairs


# ---------------------------------------------------------------------------
# 解析逻辑
# ---------------------------------------------------------------------------

def detect_series(model: str) -> str:
    """从芯片型号推断系列"""
    for series_prefix in sorted(_SERIES_INFO.keys(), key=len, reverse=True):
        if model.startswith(series_prefix):
            return series_prefix
    return "STM32"  # 未知系列


def parse_pin_params(reader: IocReader) -> dict:
    """解析引脚参数（key=value 结构）"""
    pin_params = {}

    # 匹配格式: P[A-G]\d+.KeyName=Value
    pin_pattern = re.compile(r"^(P[A-G]\d+)\.(\w+?)=(.*)$")

    for line_no, line in enumerate(reader.lines(), 1):
        m = pin_pattern.match(line)
        if not m:
            continue

        pin = m.group(1)
        param = m.group(2)
        value = m.group(3).strip()

        if pin not in pin_params:
            pin_params[pin] = {}
        pin_params[pin][param] = value

    return pin_params


def resolve_gpio_mode(mode: str) -> tuple[str, str, str]:
    """解析 GPIO 模式，返回 (type, mode_str, af)
    type: INPUT / OUTPUT / AF / ANALOG
    mode_str: PP / OD / ...
    af: AF编号字符串（从 .ioc 的 AlternateFunction 字段获取，而非 GPIO_Mode）
    """
    mode = mode.replace("GPIO_MODE_", "")

    if mode.startswith("AF_"):
        # AF_PP / AF_OD → AF 编号不在 Mode 字符串中，需从 AlternateFunction 字段获取
        # .ioc 格式: PA9.GPIO_Mode=GPIO_MODE_AF_PP
        #            PA9.AlternateFunction=7  (AF7 = USART1)
        otype = "OD" if "OD" in mode else "PP"
        return ("AF", otype, "")  # af 由 extract_pins 从 AlternateFunction 字段补填
    elif "OUTPUT" in mode:
        otype = "OD" if "OD" in mode else "PP"
        return ("OUTPUT", otype, "")
    elif mode.startswith("INPUT") or mode.startswith("IT_"):
        # INPUT / IT_RISING / IT_FALLING / IT_RISING_FALLING → INPUT
        return ("INPUT", "", "")
    elif mode.startswith("ANALOG"):
        return ("ANALOG", "", "")
    elif mode.startswith("EVENT_"):
        # EVENT_RISING / EVENT_FALLING → 事件模式（视为 INPUT 变体）
        return ("INPUT", "", "")
    else:
        return ("UNKNOWN", "", "")


# STM32 AF 编号 → 功能名对照（仅常见复用）
_AF_FUNCTION_MAP = {
    # AF0: 系统功能（MCO, SYS, JTAG/SWD 等）
    # AF1-15: 各外设不同系列复用不同，以下为 F4 系列基线
    "AF0":  "SYS",     "AF1":  "TIM1/TIM2",
    "AF2":  "TIM3/TIM4/TIM5", "AF3": "TIM8/TIM9/TIM10/TIM11",
    "AF4":  "I2C1/I2C2/I2C3", "AF5": "SPI1/SPI2",
    "AF6":  "SPI3",    "AF7":  "USART1/USART2/USART3",
    "AF8":  "UART4/UART5/USART6", "AF9": "CAN1/CAN2/TIM12/TIM13/TIM14",
    "AF10": "OTG_FS/OTG_HS", "AF11": "ETH",
    "AF12": "FSMC/SDIO/OTG_HS_FS", "AF13": "DCMI",
    "AF14": "",         "AF15": "EVENTOUT",
}


def _af_to_function(af_str: str, signal: str = "") -> str:
    """AF 编号 → 功能名（优先使用 Signal 字段）"""
    if signal:
        return signal
    if af_str and af_str.startswith("AF"):
        return _AF_FUNCTION_MAP.get(af_str, af_str)
    return af_str


def extract_pins(pin_params: dict) -> list[dict]:
    """从解析好的引脚参数字典提取结构化引脚信息"""
    pins = []

    # 排序输出（按 Port 字母，再按编号数字）
    for pin_name in sorted(pin_params.keys(), key=lambda x: (x[1], int(re.search(r"\d+", x).group()))):
        params = pin_params[pin_name]

        pin_info = {
            "name": "",              # 由 function 字段推断填充
            "port": pin_name[1],     # "A" from "PA9"
            "number": int(pin_name[2:]),
            "full": pin_name,        # "PA9"
            "type": "",
            "mode": "",
            "af": "",
            "speed": "",
            "pupd": "",
            "otype": "",
            "function": "",
            "remark": "",
        }

        # GPIO_Mode → 提取 type/mode
        if "GPIO_Mode" in params:
            pin_type, otype, af_from_mode = resolve_gpio_mode(params["GPIO_Mode"])
            pin_info["type"] = pin_type
            pin_info["otype"] = otype

        # 速度
        if "GPIO_Speed" in params:
            pin_info["speed"] = params["GPIO_Speed"].replace("GPIO_SPEED_FREQ_", "").lower()

        # 上下拉
        if "GPIO_PuPd" in params:
            pin_info["pupd"] = params["GPIO_PuPd"].replace("GPIO_PuPd_", "")

        # 输出类型（推挽/开漏）
        if "GPIO_OutputType" in params:
            pin_info["otype"] = params["GPIO_OutputType"].replace("GPIO_OTYPE_", "").lower()

        # Signal → 引脚功能名（如 USART1_TX）
        signal = params.get("Signals", "")
        if signal:
            pin_info["function"] = signal
            # 从信号名推断 name：USART1_TX → "USART1_TX"
            if not pin_info["name"]:
                pin_info["name"] = signal

        # AlternateFunction → AF 编号（.ioc 中独立字段）
        af_str = params.get("AlternateFunction", "")
        if af_str:
            pin_info["af"] = af_str
            func = _af_to_function(af_str, signal)
            if func:
                pin_info["function"] = pin_info["function"] or func
                pin_info["name"] = pin_info["name"] or func

        # 最终 fallback: name 为空时用引脚名
        if not pin_info["name"]:
            pin_info["name"] = pin_name

        # mode 字段（AF_PP / OUTPUT_PP 等）
        if pin_info["type"] == "AF":
            pin_info["mode"] = f"AF_{pin_info['otype']}" if pin_info["otype"] else "AF_PP"
        elif pin_info["type"] == "OUTPUT":
            pin_info["mode"] = f"OUTPUT_{pin_info['otype']}" if pin_info["otype"] else "OUTPUT_PP"
        elif pin_info["type"]:
            pin_info["mode"] = pin_info["type"]

        pins.append(pin_info)

    return pins


def extract_chip(reader: IocReader) -> dict:
    """提取芯片信息（含 Flash/RAM 推断）"""
    chip = {}

    model = reader.find_one(r"Mcu\.Name\s*=\s*(.+)")
    if not model:
        raise IocParseError("无法从文件中识别芯片型号（查找 Mcu.Name 失败）")

    model = model.strip()
    chip["model"] = model
    series = detect_series(model)
    chip["series"] = series

    info = _SERIES_INFO.get(series, {})
    chip["vendor"] = info.get("vendor", "STMicroelectronics")
    chip["core"] = info.get("core", "Cortex-M")
    chip["fpu"] = info.get("fpu", False)
    chip["cache"] = info.get("cache", False)

    # Flash / RAM 大小提取优先级：
    # 1. .ioc 文件中的 Mcu.Flash / Mcu.RAM（如果存在）
    # 2. 从型号字符串推断
    flash_from_ioc = reader.find_one(r"Mcu\.Flash\s*=\s*(\d+)")
    ram_from_ioc = reader.find_one(r"Mcu\.RAM\s*=\s*(\d+)")

    if flash_from_ioc:
        # .ioc 中以 KB 为单位
        chip["flash_size"] = int(flash_from_ioc) * 1024
    else:
        sizes = _parse_flash_ram_from_model(model)
        chip["flash_size"] = sizes.get("flash_size", 0)

    if ram_from_ioc:
        chip["ram_size"] = int(ram_from_ioc) * 1024
    else:
        if chip["flash_size"] == 0:
            sizes = _parse_flash_ram_from_model(model)
        chip["ram_size"] = sizes.get("ram_size", 0)

    return chip


def extract_clock(reader: IocReader) -> dict:
    """提取时钟配置"""
    clock = {}

    # 常见时钟参数（不同系列略有差异）
    candidates = {
        "hse_value":    r"RCC\.HSEValue\s*=\s*(\d+)",
        "hse_state":    r"RCC\.HSEState\s*=\s*(\w+)",
        "sysclk":       r"ProjectManager\.SYSCLKValue\s*=\s*(\d+)",
        "hclk":         r"ProjectManager\.HCLKFreqValue\s*=\s*(\d+)",
        "pclk1":        r"ProjectManager\.PCLK1FreqValue\s*=\s*(\d+)",
        "pclk2":        r"ProjectManager\.PCLK2FreqValue\s*=\s*(\d+)",
        "pllm":         r"RCC\.PLLM\s*=\s*(\d+)",
        "plln":         r"RCC\.PLLN\s*=\s*(\d+)",
        "pllp":         r"RCC\.PLLP\s*=\s*(\d+)",
        "mco":          r"RCC\.MCO1?\s*=\s*(\w+)",
    }

    for key, pattern in candidates.items():
        val = reader.find_one(pattern)
        if val:
            clock[key] = val

    return clock


def extract_peripherals(reader: IocReader) -> dict:
    """提取外设配置（USART/I2C/SPI/TIM/ADC 等）"""
    periph = {"usart": [], "i2c": [], "spi": [], "timer": [], "adc": []}

    # ---- USART ----
    for line in reader.lines():
        # USART1.TX=PA9
        m = re.match(r"(USART\d+)\.TX\s*=\s*(P[A-G]\d+)", line)
        if m:
            inst = m.group(1)
            tx = m.group(2)
            rx_pat = re.compile(rf"{re.escape(inst)}\.RX\s*=\s*(P[A-G]\d+)")
            rx_m = rx_pat.search(reader.read())
            rx = rx_m.group(1) if rx_m else ""
            periph["usart"].append({"name": inst, "tx_pin": tx, "rx_pin": rx})

    # ---- I2C ----
    for line in reader.lines():
        m = re.match(r"(I2C\d+)\.SCL\s*=\s*(P[A-G]\d+)", line)
        if m:
            inst = m.group(1)
            scl = m.group(2)
            sda_pat = re.compile(rf"{re.escape(inst)}\.SDA\s*=\s*(P[A-G]\d+)")
            sda_m = sda_pat.search(reader.read())
            sda = sda_m.group(1) if sda_m else ""
            periph["i2c"].append({"name": inst, "scl_pin": scl, "sda_pin": sda})

    # ---- SPI ----
    for line in reader.lines():
        m = re.match(r"(SPI\d+)\.SCK\s*=\s*(P[A-G]\d+)", line)
        if m:
            inst = m.group(1)
            sck = m.group(2)
            def find_pin(name):
                p = re.compile(rf"{re.escape(inst)}\.{name}\s*=\s*(P[A-G]\d+)")
                r = p.search(reader.read())
                return r.group(1) if r else ""
            periph["spi"].append({
                "name": inst, "sck_pin": sck,
                "mosi_pin": find_pin("MOSI"),
                "miso_pin": find_pin("MISO"),
                "nss_pin":  find_pin("NSS"),
            })

    return periph


def extract_interrupts(reader: IocReader) -> list[dict]:
    """提取中断优先级配置"""
    interrupts = []
    nv_pattern = re.compile(r"NVIC\.(\w+)\.IRQ_priority\s*=\s*(\d+)")
    for m in nv_pattern.finditer(reader.read()):
        interrupts.append({
            "name": m.group(1),
            "priority": int(m.group(2)),
        })
    return interrupts


# ---------------------------------------------------------------------------
# 主解析函数
# ---------------------------------------------------------------------------

def parse_ioc(ioc_path: str) -> dict:
    """解析 .ioc 文件，返回完整的配置字典"""
    reader = IocReader(ioc_path)
    try:
        reader.read()
    except IocParseError:
        raise

    # 1. 芯片信息
    chip = extract_chip(reader)

    # 2. 引脚参数 → 结构化引脚列表
    raw_pin_params = parse_pin_params(reader)
    pins = extract_pins(raw_pin_params)

    # 3. 时钟
    clock = extract_clock(reader)

    # 4. 外设
    peripherals = extract_peripherals(reader)

    # 5. 中断
    interrupts = extract_interrupts(reader)

    return {
        "chip": chip,
        "pins": pins,
        "clock": clock,
        "peripherals": peripherals,
        "interrupts": interrupts,
    }


# ---------------------------------------------------------------------------
# 输出生成器
# ---------------------------------------------------------------------------

def to_yaml(config: dict) -> str:
    """将解析结果生成为 board.yaml 格式字符串"""
    lines = []
    chip = config.get("chip", {})
    clock = config.get("clock", {})
    pins = config.get("pins", [])
    periph = config.get("peripherals", {})
    interrupts = config.get("interrupts", [])

    def sec(title):
        lines.append(f"\n# ---------------------------------------------------------------------------")
        lines.append(f"# {title}")
        lines.append(f"# ---------------------------------------------------------------------------")

    def kv(key, val, indent=0):
        lines.append(f"{'  '*indent}{key}: {val}")

    def blank():
        lines.append("")

    # ---- 芯片 ----
    sec("芯片信息")
    lines.append("chip:")
    for k, v in chip.items():
        if isinstance(v, bool):
            lines.append(f"  {k}: {str(v).lower()}")
        else:
            lines.append(f"  {k}: \"{v}\"")

    lines.append("\n  # 内存布局（需手动确认或查看数据手册）")
    lines.append("  flash_size: 0")
    lines.append("  ram_size: 0")
    lines.append("  flash_base: 0x08000000")
    lines.append("  ram_base: 0x20000000")

    # ---- 时钟 ----
    if clock:
        lines.append("\n  clock:")
        for k, v in clock.items():
            lines.append(f"    {k}: \"{v}\"")
    else:
        lines.append("\n  clock:")
        lines.append("    source: \"\"")
        lines.append("    hse_value: 0")
        lines.append("    sysclk: 0")
        lines.append("    hclk: 0")
        lines.append("    pclk1: 0")
        lines.append("    pclk2: 0")

    # ---- 引脚 ----
    sec("引脚分配")
    lines.append("pins:")
    if pins:
        for p in pins:
            name = p.get("name", p["full"])
            lines.append(f"  - name: \"{name}\"")
            lines.append(f"    port: \"{p['port']}\"")
            lines.append(f"    number: {p['number']}")
            lines.append(f"    full: \"{p['full']}\"")
            if p.get("function"):
                lines.append(f"    function: \"{p['function']}\"")
            if p.get("mode"):
                lines.append(f"    mode: \"{p['mode']}\"")
            if p.get("af"):
                lines.append(f"    af: {p['af']}")
            if p.get("speed"):
                lines.append(f"    speed: \"{p['speed']}\"")
            if p.get("pupd"):
                lines.append(f"    pupd: \"{p['pupd']}\"")
            if p.get("otype"):
                lines.append(f"    otype: \"{p['otype']}\"")
            lines.append("    remark: \"\"")
    else:
        lines.append("  # （未检测到引脚配置，请手动填写）")

    # ---- 外设 ----
    sec("外设配置")
    lines.append("peripherals:")
    if periph.get("usart"):
        lines.append("  usart:")
        for u in periph["usart"]:
            lines.append(f"    - name: \"{u['name']}\"")
            lines.append(f"      tx_pin: \"{u.get('tx_pin', '')}\"")
            lines.append(f"      rx_pin: \"{u.get('rx_pin', '')}\"")
            lines.append("      baudrate: 115200")
            lines.append("      parity: none")
            lines.append("      stop_bits: 1")
    else:
        lines.append("  usart: []")

    if periph.get("i2c"):
        lines.append("  i2c:")
        for i in periph["i2c"]:
            lines.append(f"    - name: \"{i['name']}\"")
            lines.append(f"      scl_pin: \"{i.get('scl_pin', '')}\"")
            lines.append(f"      sda_pin: \"{i.get('sda_pin', '')}\"")
            lines.append("      speed: 400000")
            lines.append("      addressing_mode: 7bit")
    else:
        lines.append("  i2c: []")

    if periph.get("spi"):
        lines.append("  spi:")
        for s in periph["spi"]:
            lines.append(f"    - name: \"{s['name']}\"")
            lines.append(f"      sck_pin: \"{s.get('sck_pin', '')}\"")
            lines.append(f"      mosi_pin: \"{s.get('mosi_pin', '')}\"")
            lines.append(f"      miso_pin: \"{s.get('miso_pin', '')}\"")
            lines.append(f"      nss_pin: \"{s.get('nss_pin', '')}\"")
            lines.append("      mode: 3")
            lines.append("      prescaler: 2")
    else:
        lines.append("  spi: []")

    # ---- 中断 ----
    if interrupts:
        lines.append("\ninterrupts:")
        for intr in interrupts:
            lines.append(f"  - name: \"{intr['name']}\"")
            lines.append(f"    priority: {intr['priority']}")
            lines.append("    subpriority: 0")
    else:
        lines.append("\ninterrupts: []")

    # ---- 项目配置（默认值）----
    lines.append("\nproject:")
    lines.append("  dynamic_memory: forbidden")
    lines.append("  rtos: none")
    lines.append("  misra_level: basic")
    lines.append("  toolchain: gcc")
    lines.append("  debug_level: 1")

    lines.append("\nmeta:")
    lines.append("  project_name: \"\"")
    lines.append("  author: \"\"")
    lines.append(f"  created_date: \"\"")
    lines.append("  board_md_version: \"1.0\"")

    return "\n".join(lines)


def to_markdown(config: dict) -> str:
    """生成 board.md 人类可读格式"""
    chip = config.get("chip", {})
    clock = config.get("clock", {})
    pins = config.get("pins", [])
    periph = config.get("peripherals", {})

    lines = [
        "# Board Config — 硬件配置说明",
        "",
        "> 此文件为人类可读版本。AI 实际读取的是同目录下的 `board.yaml`（结构化机器可读格式）。",
        "",
        "---",
        "",
        "## 芯片信息",
        "",
        "| 项目 | 值 |",
        "|------|-----|",
    ]

    chip_items = [
        ("型号", chip.get("model", "_（未知）")),
        ("系列", chip.get("series", "_（未知）")),
        ("厂商", chip.get("vendor", "_（未知）")),
        ("内核", chip.get("core", "_（未知）")),
        ("FPU", str(chip.get("fpu", False))),
        ("Cache", str(chip.get("cache", False))),
    ]
    for k, v in chip_items:
        lines.append(f"| {k} | {v} |")

    if clock:
        lines.extend(["", "### 时钟配置", "", "| 项目 | 值（Hz） |", "|------|----------|"])
        for k, v in clock.items():
            lines.append(f"| {k} | {v} |")

    if pins:
        lines.extend(["", "## 引脚分配", "",
            "| 引脚 | 端口 | 编号 | 类型 | 功能 | AF | 速度 | 上下拉 | 备注 |",
            "|------|------|------|------|------|----|------|--------|------|"])
        for p in pins:
            lines.append(
                f"| {p['full']} | {p['port']} | {p['number']} | "
                f"{p.get('type','')} | {p.get('function','')} | "
                f"{p.get('af','')} | {p.get('speed','')} | "
                f"{p.get('pupd','')} | |"
            )

    if periph.get("usart"):
        lines.extend(["", "### USART", "",
            "| 实例 | TX | RX |", "|------|----|----|"])
        for u in periph["usart"]:
            lines.append(f"| {u['name']} | {u.get('tx_pin','')} | {u.get('rx_pin','')} |")

    if periph.get("i2c"):
        lines.extend(["", "### I2C", "",
            "| 实例 | SCL | SDA |", "|------|-----|-----|"])
        for i in periph["i2c"]:
            lines.append(f"| {i['name']} | {i.get('scl_pin','')} | {i.get('sda_pin','')} |")

    if periph.get("spi"):
        lines.extend(["", "### SPI", "",
            "| 实例 | SCK | MOSI | MISO | NSS |", "|------|-----|------|------|-----|"])
        for s in periph["spi"]:
            lines.append(
                f"| {s['name']} | {s.get('sck_pin','')} | "
                f"{s.get('mosi_pin','')} | {s.get('miso_pin','')} | "
                f"{s.get('nss_pin','')} |"
            )

    lines.extend(["", "---",
        "*此文件由 parse_ioc.py 自动生成于 " + "" + "*"])
    return "\n".join(lines)


def find_ioc(start: str) -> str:
    """在目录中搜索 .ioc 文件"""
    path = Path(start)
    if path.is_file():
        return str(path) if path.suffix == ".ioc" else ""
    if path.is_dir():
        results = list(path.rglob("*.ioc"))
        return str(results[0]) if results else ""
    return ""


# ---------------------------------------------------------------------------
# CLI 入口
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(
        description="解析 CubeMX .ioc 文件，生成 board.yaml / board.md",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    parser.add_argument("ioc", nargs="?", help=".ioc 文件路径")
    parser.add_argument("--yaml", action="store_true", help="输出 board.yaml（默认）")
    parser.add_argument("--md", action="store_true", help="输出 board.md")
    parser.add_argument("--all", action="store_true", help="同时输出两种格式")
    parser.add_argument("--output", "-o", default="", help="输出目录（默认与 .ioc 同目录）")
    parser.add_argument("--json", action="store_true", help="输出原始 JSON（调试用）")
    args = parser.parse_args()

    # 如果没有任何格式标志，默认输出 yaml
    if not any([args.yaml, args.md, args.all, args.json]):
        args.yaml = True

    # 定位文件
    if not args.ioc:
        # 搜索当前目录
        found = find_ioc(".")
        if not found:
            sys.stderr.write("错误: 未指定 .ioc 文件，且在当前目录未找到 .ioc 文件\n")
            sys.exit(1)
        ioc_path = found
    else:
        ioc_path = args.ioc
        if not os.path.exists(ioc_path):
            found = find_ioc(ioc_path)
            if not found:
                sys.stderr.write(f"错误: 文件不存在: {ioc_path}\n")
                sys.exit(1)
            ioc_path = found

    # 解析
    try:
        config = parse_ioc(ioc_path)
    except IocParseError as e:
        sys.stderr.write(f"解析错误: {e}\n")
        sys.exit(1)

    # 确定输出目录
    out_dir = Path(args.output) if args.output else Path(ioc_path).parent

    # 输出
    if args.json:
        print(json.dumps(config, indent=2, ensure_ascii=False))

    if args.yaml or args.all:
        yaml_out = out_dir / "board.yaml"
        yaml_content = to_yaml(config)
        try:
            with open(yaml_out, "w", encoding="utf-8") as f:
                f.write("# board.yaml — 结构化硬件配置（AI 解析用）\n")
                f.write(f"# 来源: {Path(ioc_path).name}\n")
                f.write(yaml_content)
            print(f"[OK] 生成: {yaml_out}", file=sys.stderr)
        except OSError as e:
            sys.stderr.write(f"写入失败: {e}\n")
            sys.exit(1)

    if args.md or args.all:
        md_out = out_dir / "board.md"
        md_content = to_markdown(config)
        try:
            with open(md_out, "w", encoding="utf-8") as f:
                f.write(md_content)
            print(f"[OK] 生成: {md_out}", file=sys.stderr)
        except OSError as e:
            sys.stderr.write(f"写入失败: {e}\n")
            sys.exit(1)

    if not any([args.yaml, args.md, args.all, args.json]):
        # 默认行为：输出 yaml 到 stdout
        print(to_yaml(config))


if __name__ == "__main__":
    main()
