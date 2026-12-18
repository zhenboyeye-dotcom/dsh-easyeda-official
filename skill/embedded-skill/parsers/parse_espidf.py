#!/usr/bin/env python3
"""
parse_espidf.py — ESP-IDF 项目解析器

功能：
  - 解析 ESP-IDF 项目配置（sdkconfig, Kconfig.projbuild, CMakeLists.txt, partitions.csv）
  - 提取芯片型号、引脚分配、外设配置、时钟参数、FreeRTOS 配置
  - 扫描源码目录中的 GPIO 宏定义（#define PIN_*）
  - 输出 board.yaml 格式（与 SKILL.md 配套的结构化配置）
  - 输出 board.md 格式（人类可读版本）

用法：
  python parse_espidf.py <project_dir> [--yaml] [--md] [--json] [--output DIR] [--all]

选项：
  --yaml    输出 board.yaml（默认）
  --md      输出 board.md
  --json    输出原始 JSON 字典
  --output  指定输出目录（默认与项目目录相同）
  --all     同时输出 board.yaml 和 board.md

示例：
  python parse_espidf.py . --all                           # 解析当前目录
  python parse_espidf.py ~/esp32-led --yaml --output ./      # 解析并输出到当前目录
"""

import re
import sys
import os
import json
import argparse
from pathlib import Path
from typing import Optional, List, Dict, Tuple
from collections import OrderedDict


# ============================================================================
# 常量
# ============================================================================

# ESP32 系列芯片信息
_CHIP_INFO = {
    "esp32":   {"model": "ESP32",     "series": "ESP32",   "vendor": "Espressif", "core": "Xtensa LX6",  "fpu": True,  "cache": True,  "max_flash_mb": 16, "sram_kb": 520},
    "esp32s2": {"model": "ESP32-S2",  "series": "ESP32S2", "vendor": "Espressif", "core": "Xtensa LX7",  "fpu": False, "cache": False, "max_flash_mb": 16, "sram_kb": 320},
    "esp32s3": {"model": "ESP32-S3",  "series": "ESP32S3", "vendor": "Espressif", "core": "Xtensa LX7",  "fpu": True,  "cache": True,  "max_flash_mb": 16, "sram_kb": 512},
    "esp32c2": {"model": "ESP32-C2",  "series": "ESP32C2", "vendor": "Espressif", "core": "RISC-V",      "fpu": False, "cache": False, "max_flash_mb": 4,  "sram_kb": 272},
    "esp32c3": {"model": "ESP32-C3",  "series": "ESP32C3", "vendor": "Espressif", "core": "RISC-V",      "fpu": False, "cache": False, "max_flash_mb": 16, "sram_kb": 400},
    "esp32c5": {"model": "ESP32-C5",  "series": "ESP32C5", "vendor": "Espressif", "core": "RISC-V",      "fpu": False, "cache": False, "max_flash_mb": 16, "sram_kb": 512},
    "esp32c6": {"model": "ESP32-C6",  "series": "ESP32C6", "vendor": "Espressif", "core": "RISC-V",      "fpu": False, "cache": False, "max_flash_mb": 16, "sram_kb": 512},
    "esp32h2": {"model": "ESP32-H2",  "series": "ESP32H2", "vendor": "Espressif", "core": "RISC-V",      "fpu": False, "cache": False, "max_flash_mb": 4,  "sram_kb": 320},
    "esp32p4": {"model": "ESP32-P4",  "series": "ESP32P4", "vendor": "Espressif", "core": "RISC-V",      "fpu": True,  "cache": True,  "max_flash_mb": 16, "sram_kb": 768},
}

# GPIO 编号 → 功能名映射（ESP-IDF 常用）
_GPIO_FUNCTION_HINTS = {
    # 默认 JTAG / 调试引脚（不可用于普通 GPIO）
    "GPIO_NUM_12": "MTDI",  "GPIO_NUM_13": "MTCK",
    "GPIO_NUM_14": "MTMS",  "GPIO_NUM_15": "MTDO",
    # 常见外设引脚（ESP32 系列）
    "GPIO_NUM_21": "I2C0_SDA", "GPIO_NUM_22": "I2C0_SCL",
    "GPIO_NUM_18": "SPI0_SCK", "GPIO_NUM_19": "SPI0_MISO",
    "GPIO_NUM_23": "SPI0_MOSI", "GPIO_NUM_5":  "SPI0_CS",
    "GPIO_NUM_1":  "UART0_TX",  "GPIO_NUM_3":  "UART0_RX",
    "GPIO_NUM_16": "UART2_TX",  "GPIO_NUM_17": "UART2_RX",
    "GPIO_NUM_2":  "LED_BUILTIN",  # 多数 ESP32 开发板内置 LED
}

# FreeRTOS 配置项 → board.yaml 映射
_RTOS_KEYS = [
    ("CONFIG_FREERTOS_HZ",                "tick_rate"),
    ("CONFIG_FREERTOS_MAX_TASK_NAME_LEN", "max_task_name_len"),
    ("CONFIG_FREERTOS_NUMBER_OF_CORES",   "cores"),
]

# 外设 CONFIG_ 键 → board.yaml 路径映射（前缀匹配）
_PERIPH_CONFIG_MAP = {
    "CONFIG_I2C":    "i2c",
    "CONFIG_UART":   "usart",
    "CONFIG_USART":  "usart",
    "CONFIG_SPI":    "spi",
    "CONFIG_CAN":    "can",
    "CONFIG_I2S":    "i2s",
    "CONFIG_ADC":    "adc",
    "CONFIG_PWM":    "pwm",
    "CONFIG_LEDC":   "pwm",    # ESP-IDF LEDC = PWM
    "CONFIG_MCPWM":  "pwm",
    "CONFIG_RMT":    "rmt",
    "CONFIG_SDMMC":  "sdmmc",
    "CONFIG_USB":    "usb",
    "CONFIG_ETH":    "eth",
}

# Kconfig 文件中 GPIO 参数的命名模式
_GPIO_KCONFIG_PATTERNS = [
    re.compile(r"config\s+(\w*GPIO\w*)", re.IGNORECASE),
    re.compile(r"config\s+(\w*_PIN\w*)", re.IGNORECASE),
    re.compile(r"config\s+(\w*_SCL\w*)", re.IGNORECASE),
    re.compile(r"config\s+(\w*_SDA\w*)", re.IGNORECASE),
    re.compile(r"config\s+(\w*_TX\w*)", re.IGNORECASE),
    re.compile(r"config\s+(\w*_RX\w*)", re.IGNORECASE),
    re.compile(r"config\s+(\w*_SCK\w*)", re.IGNORECASE),
    re.compile(r"config\s+(\w*_MOSI\w*)", re.IGNORECASE),
    re.compile(r"config\s+(\w*_MISO\w*)", re.IGNORECASE),
    re.compile(r"config\s+(\w*_CS\w*)", re.IGNORECASE),
]


# ============================================================================
# 工具函数
# ============================================================================

class EspidfParseError(Exception):
    """解析异常"""
    pass


def _read_file_safe(path: Path) -> Optional[str]:
    """安全读取文件，失败返回 None"""
    try:
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            return f.read()
    except (OSError, UnicodeDecodeError):
        return None


def _find_files(project_dir: Path, name: str, max_depth: int = 3) -> List[Path]:
    """在项目中搜索指定名称的文件"""
    results = []
    try:
        for root, dirs, files in os.walk(str(project_dir)):
            rel_depth = Path(root).relative_to(project_dir)
            if len(rel_depth.parts) > max_depth:
                continue
            # 跳过构建输出
            dirs[:] = [d for d in dirs if d not in ("build", ".git", "managed_components")]
            if name in files:
                results.append(Path(root) / name)
    except OSError:
        pass
    return results


# ============================================================================
# sdkconfig 解析
# ============================================================================

def find_sdkconfig(project_dir: Path) -> Optional[Path]:
    """查找 sdkconfig 文件"""
    # 优先级：build/sdkconfig.json > build/sdkconfig > sdkconfig > sdkconfig.old
    candidates = [
        project_dir / "build" / "sdkconfig.json",
        project_dir / "build" / "sdkconfig",
        project_dir / "sdkconfig",
        project_dir / "sdkconfig.old",
    ]
    for c in candidates:
        if c.is_file():
            return c

    # 递归搜索（最多 2 层）
    try:
        for entry in project_dir.rglob("sdkconfig"):
            if entry.is_file() and len(entry.relative_to(project_dir).parts) <= 3:
                return entry
    except OSError:
        pass
    return None


def parse_sdkconfig(content: str) -> Dict[str, str]:
    """从 sdkconfig 文件提取所有键值对"""
    cfg: Dict[str, str] = {}
    for line in content.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        # 处理 "CONFIG_KEY=y" 布尔值
        if line.endswith("=y"):
            key = line[:-2]
            cfg[key] = "y"
        elif line.endswith("=n"):
            key = line[:-2]
            cfg[key] = "n"
        elif "=" in line:
            key, val = line.split("=", 1)
            cfg[key.strip()] = val.strip().strip('"')
    return cfg


def parse_sdkconfig_json(content: str) -> Dict[str, str]:
    """从 sdkconfig.json 提取键值对（ESP-IDF 4.4+ 的 JSON 格式）"""
    try:
        data = json.loads(content)
        cfg: Dict[str, str] = {}
        for key, value in data.items():
            cfg[key] = str(value) if not isinstance(value, bool) else ("y" if value else "n")
        return cfg
    except json.JSONDecodeError:
        return {}


def detect_esp_chip(cfg: Dict[str, str]) -> dict:
    """从 sdkconfig 推断芯片完整信息"""
    target = cfg.get("CONFIG_IDF_TARGET", cfg.get("IDF_TARGET", "esp32"))
    target = target.strip().lower()
    info = _CHIP_INFO.get(target, {
        "model": target.upper(),
        "series": target.upper(),
        "vendor": "Espressif",
        "core": "Unknown",
        "fpu": False,
        "cache": False,
        "max_flash_mb": 16,
        "sram_kb": 512,
    })
    return info


def extract_flash_config(cfg: Dict[str, str]) -> dict:
    """从 sdkconfig 提取 Flash / PSRAM 配置"""
    result: dict = {
        "flash_size_mb": 0,
        "flash_freq_mhz": 0,
        "flash_mode": "",
        "psram_size_mb": 0,
        "psram_freq_mhz": 0,
    }

    # Flash 大小
    flash_mb = cfg.get("CONFIG_ESPTOOLPY_FLASHSIZE", "")
    if flash_mb and flash_mb.endswith("MB"):
        result["flash_size_mb"] = int(flash_mb.replace("MB", ""))
    elif flash_mb.isdigit():
        result["flash_size_mb"] = int(flash_mb)

    # Flash 频率
    freq = cfg.get("CONFIG_ESPTOOLPY_FLASHFREQ", "")
    if freq and freq.endswith("MHz"):
        result["flash_freq_mhz"] = int(freq.replace("MHz", ""))
    elif freq.isdigit():
        result["flash_freq_mhz"] = int(freq)

    # Flash 模式
    flash_mode = cfg.get("CONFIG_ESPTOOLPY_FLASHMODE", "")
    if flash_mode:
        result["flash_mode"] = flash_mode.strip('"')

    # PSRAM（外部 SPI RAM）
    if cfg.get("CONFIG_SPIRAM", "") == "y":
        result["psram_size_mb"] = _parse_psram_size(cfg)
        psram_freq = cfg.get("CONFIG_SPIRAM_SPEED", "")
        if psram_freq.isdigit():
            result["psram_freq_mhz"] = int(psram_freq)

    return result


def _parse_psram_size(cfg: Dict[str, str]) -> int:
    """推断 PSRAM 大小"""
    # ESP32 常见配置：2MB 或 8MB
    if cfg.get("CONFIG_SPIRAM_SIZE_8MB", "") == "y":
        return 8
    if cfg.get("CONFIG_SPIRAM_SIZE_4MB", "") == "y":
        return 4
    if cfg.get("CONFIG_SPIRAM_SIZE_2MB", "") == "y":
        return 2
    return 0


def extract_clock_config(cfg: Dict[str, str]) -> dict:
    """从 sdkconfig 提取时钟配置"""
    clock: dict = {
        "cpu_freq": 0,
        "xtal_freq": 0,
        "apb_freq": 0,
    }

    # CPU 频率
    cpu_freq_map = {
        "CONFIG_ESPTOOLPY_FREQ_240M":  240_000_000,
        "CONFIG_ESPTOOLPY_FREQ_160M":  160_000_000,
        "CONFIG_ESPTOOLPY_FREQ_80M":    80_000_000,
        "CONFIG_ESPTOOLPY_FREQ_40M":    40_000_000,
        "CONFIG_ESPTOOLPY_FREQ_26M":    26_000_000,
        "CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ_240": 240_000_000,
        "CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ_160": 160_000_000,
        "CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ_80":   80_000_000,
    }
    for key, freq in cpu_freq_map.items():
        if cfg.get(key, "") == "y":
            clock["cpu_freq"] = freq
            break

    # 晶振频率
    xtal_raw = cfg.get("CONFIG_XTAL_FREQ", cfg.get("CONFIG_ESP32_XTAL_FREQ", ""))
    if xtal_raw.isdigit():
        clock["xtal_freq"] = int(xtal_raw)
    else:
        # 默认：大多数 ESP32 开发板为 40MHz
        clock["xtal_freq"] = 40_000_000

    # APB 频率（通常为 CPU/2 或 80MHz 最大值）
    if clock["cpu_freq"] > 0:
        clock["apb_freq"] = min(clock["cpu_freq"] // 2, 80_000_000)

    return clock


def extract_rtos_config(cfg: Dict[str, str]) -> dict:
    """从 sdkconfig 提取 FreeRTOS 配置"""
    rtos: dict = {}
    for cfg_key, field in _RTOS_KEYS:
        val = cfg.get(cfg_key, "")
        if val.isdigit():
            rtos[field] = int(val)
        elif val:
            rtos[field] = val
    return rtos


# ============================================================================
# Kconfig 引脚提取
# ============================================================================

def find_kconfig_files(project_dir: Path) -> List[Path]:
    """查找所有 Kconfig 文件"""
    files: List[Path] = []
    patterns = ["Kconfig.projbuild", "Kconfig", "main/Kconfig.projbuild"]
    for pat in patterns:
        p = project_dir / pat
        if p.is_file():
            files.append(p)
    files.extend(_find_files(project_dir, "Kconfig.projbuild", max_depth=3))
    return list(set(files))  # 去重


def parse_kconfig_pins(kconfig_content: str) -> List[dict]:
    """从 Kconfig 文件提取引脚配置

    ESP-IDF Kconfig 中引脚定义的典型格式：

        config EXAMPLE_I2C_SCL
            int "I2C SCL Pin"
            range 0 48
            default 22
            help
                GPIO number for I2C SCL signal.

    返回: [{"name": "EXAMPLE_I2C_SCL", "gpio": 22, "description": "I2C SCL Pin"}, ...]
    """
    pins: List[dict] = []
    lines = kconfig_content.splitlines()

    current_config: Optional[str] = None
    current_desc: str = ""
    current_default: Optional[int] = None

    for i, line in enumerate(lines):
        stripped = line.strip()

        # 检测 config 块开头
        m = re.match(r"config\s+(\w+)", stripped)
        if m:
            # 保存上一项
            if current_config and current_default is not None:
                pins.append({
                    "name": current_config,
                    "gpio": current_default,
                    "description": current_desc or current_config,
                })
            current_config = m.group(1)
            current_desc = ""
            current_default = None
            continue

        # 提取 default 值
        if current_config:
            m_default = re.match(r"default\s+(\d+)", stripped)
            if m_default:
                current_default = int(m_default.group(1))

            # 提取描述
            m_desc = re.match(r'(?:int|bool|string|hex)\s+"([^"]+)"', stripped)
            if m_desc:
                current_desc = m_desc.group(1)

        # 检测 config 块结束（空行或新 config）
        if not stripped and current_config is not None and current_default is not None:
            pins.append({
                "name": current_config,
                "gpio": current_default,
                "description": current_desc or current_config,
            })
            current_config = None
            current_default = None
            current_desc = ""

    # 最后一项
    if current_config and current_default is not None:
        pins.append({
            "name": current_config,
            "gpio": current_default,
            "description": current_desc or current_config,
        })

    return pins


# ============================================================================
# CMakeLists.txt 组件检测
# ============================================================================

def find_cmakelists(project_dir: Path) -> Optional[Path]:
    """查找主 CMakeLists.txt"""
    candidates = [
        project_dir / "CMakeLists.txt",
        project_dir / "main" / "CMakeLists.txt",
    ]
    for c in candidates:
        if c.is_file():
            return c
    files = _find_files(project_dir, "CMakeLists.txt", max_depth=2)
    return files[0] if files else None


def parse_cmake_components(content: str) -> List[str]:
    """从 CMakeLists.txt 提取驱动组件名

    典型格式：
        idf_component_register(SRCS "main.c"
                               REQUIRES driver nvs_flash spi_flash)
        set(COMPONENT_REQUIRES i2c uart)
    """
    components: List[str] = []

    # 模式 1: REQUIRES driver nvs_flash ...
    for m in re.finditer(r"REQUIRES\s+((?:\w+\s*)+)", content, re.IGNORECASE):
        comps = m.group(1).split()
        components.extend(c for c in comps if c.lower() not in ("driver",))

    # 模式 2: PRIV_REQUIRES ...
    for m in re.finditer(r"PRIV_REQUIRES\s+((?:\w+\s*)+)", content, re.IGNORECASE):
        comps = m.group(1).split()
        components.extend(comps)

    # 模式 3: set(COMPONENT_REQUIRES ...)
    for m in re.finditer(r"COMPONENT_REQUIRES\s+((?:\w+\s*)+)", content):
        comps = m.group(1).split()
        components.extend(comps)

    return list(set(components))


def detect_peripherals_from_components(components: List[str]) -> dict:
    """从组件名推断使用的外设"""
    periph: dict = {"usart": [], "i2c": [], "spi": [], "can": [], "pwm": [], "adc": [], "i2s": []}
    comp_lower = [c.lower() for c in components]

    if any("i2c" in c for c in comp_lower):
        periph["i2c"].append({"name": "I2C0", "detected_from": "cmake"})
    if any("uart" in c or "usart" in c for c in comp_lower):
        periph["usart"].append({"name": "UART0", "detected_from": "cmake"})
    if any("spi" in c for c in comp_lower):
        periph["spi"].append({"name": "SPI2", "detected_from": "cmake"})  # ESP32 默认 SPI2=FSPI
    if any("can" in c for c in comp_lower):
        periph["can"].append({"name": "CAN0", "detected_from": "cmake"})
    if any("ledc" in c or "mcpwm" in c or "pwm" in c for c in comp_lower):
        periph["pwm"].append({"name": "LEDC0", "detected_from": "cmake"})
    if any("adc" in c for c in comp_lower):
        periph["adc"].append({"name": "ADC1", "detected_from": "cmake"})
    if any("i2s" in c for c in comp_lower):
        periph["i2s"].append({"name": "I2S0", "detected_from": "cmake"})

    return periph


# ============================================================================
# 源码 GPIO 扫描
# ============================================================================

def find_source_files(project_dir: Path) -> List[Path]:
    """查找 C/C++ 源文件和头文件"""
    src_files: List[Path] = []
    extensions = {".c", ".h", ".cpp", ".hpp"}
    try:
        for root, dirs, files in os.walk(str(project_dir)):
            dirs[:] = [d for d in dirs if d not in ("build", ".git", "managed_components")]
            for f in files:
                if Path(f).suffix in extensions:
                    src_files.append(Path(root) / f)
    except OSError:
        pass
    return src_files


def scan_gpio_defines(source_files: List[Path]) -> List[dict]:
    """从源码中扫描 GPIO 宏定义

    识别模式：
        #define PIN_SDA   GPIO_NUM_21
        #define I2C_SCL_IO  22
        const int LED_PIN = 2;
        gpio_set_direction(GPIO_NUM_5, GPIO_MODE_OUTPUT);

    返回: [{"name": "PIN_SDA", "gpio": 21, "source": "main.c"}, ...]
    """
    pins: List[dict] = []

    # 模式 1: #define NAME GPIO_NUM_N
    define_re = re.compile(r"#define\s+(\w+)\s+GPIO_NUM_(\d+)", re.IGNORECASE)

    # 模式 2: #define NAME N (N 为数字，且上下文暗示 GPIO)
    define_num_re = re.compile(r"#define\s+(\w*(?:PIN|GPIO|IO|SCL|SDA|TX|RX|SCK|MOSI|MISO|CS)\w*)\s+(\d+)", re.IGNORECASE)

    # 模式 3: const int/static const NAME = GPIO_NUM_N
    const_re = re.compile(r"(?:const|static\s+const)\s+(?:int|uint8_t|gpio_num_t)\s+(\w+)\s*=\s*GPIO_NUM_(\d+)", re.IGNORECASE)

    for src_file in source_files[:50]:  # 最多扫描 50 个文件
        content = _read_file_safe(src_file)
        if not content:
            continue

        rel_path = str(src_file.name)

        for m in define_re.finditer(content):
            name = m.group(1)
            gpio = int(m.group(2))
            hint = _GPIO_FUNCTION_HINTS.get(f"GPIO_NUM_{gpio}", "")
            pins.append({
                "name": name,
                "gpio": gpio,
                "function": hint,
                "source": rel_path,
            })

        for m in define_num_re.finditer(content):
            name = m.group(1)
            gpio = int(m.group(2))
            if 0 <= gpio <= 48:  # ESP32 最大 GPIO 48
                hint = _GPIO_FUNCTION_HINTS.get(f"GPIO_NUM_{gpio}", "")
                pins.append({
                    "name": name,
                    "gpio": gpio,
                    "function": hint,
                    "source": rel_path,
                })

        for m in const_re.finditer(content):
            name = m.group(1)
            gpio = int(m.group(2))
            hint = _GPIO_FUNCTION_HINTS.get(f"GPIO_NUM_{gpio}", "")
            pins.append({
                "name": name,
                "gpio": gpio,
                "function": hint,
                "source": rel_path,
            })

    return pins


# ============================================================================
# 分区表解析
# ============================================================================

def find_partition_table(project_dir: Path) -> Optional[Path]:
    """查找分区表文件"""
    candidates = [
        project_dir / "partitions.csv",
        project_dir / "partitions_singleapp.csv",
        project_dir / "partitions_two_ota.csv",
    ]
    for c in candidates:
        if c.is_file():
            return c
    files = _find_files(project_dir, "partitions*.csv", max_depth=3)
    return files[0] if files else None


def parse_partition_csv(content: str) -> List[dict]:
    """解析 partitions.csv

    格式：
        # Name,   Type, SubType, Offset,  Size, Flags
        nvs,      data, nvs,     0x9000,  24K,
        factory,  app,  factory, 0x10000, 1M,
    """
    partitions: List[dict] = []
    for line in content.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        fields = [f.strip() for f in line.split(",")]
        if len(fields) >= 5:
            partitions.append({
                "name":    fields[0],
                "type":    fields[1],
                "subtype": fields[2],
                "offset":  fields[3],
                "size":    fields[4],
                "flags":   fields[5] if len(fields) > 5 else "",
            })
    return partitions


# ============================================================================
# 主解析函数
# ============================================================================

def parse_project(project_dir: str) -> dict:
    """解析 ESP-IDF 项目目录，返回完整的 board.yaml 格式配置字典"""
    project_path = Path(project_dir).resolve()

    # ---- 1. sdkconfig ----
    sdkconfig_path = find_sdkconfig(project_path)
    cfg: Dict[str, str] = {}

    if sdkconfig_path:
        content = _read_file_safe(sdkconfig_path) or ""
        if sdkconfig_path.suffix == ".json":
            cfg = parse_sdkconfig_json(content)
        else:
            cfg = parse_sdkconfig(content)
    else:
        sys.stderr.write(f"⚠ 警告: 未在 {project_dir} 中找到 sdkconfig，使用默认配置\n")

    # ---- 2. 芯片信息 ----
    chip_info = detect_esp_chip(cfg)
    flash_info = extract_flash_config(cfg)
    clock_info = extract_clock_config(cfg)

    chip: dict = {
        "model":      chip_info.get("model", ""),
        "series":     chip_info.get("series", ""),
        "vendor":     chip_info.get("vendor", "Espressif"),
        "core":       chip_info.get("core", ""),
        "fpu":        chip_info.get("fpu", False),
        "cache":      chip_info.get("cache", False),
        "flash_size": flash_info.get("flash_size_mb", 0) * 1024 * 1024,
        "ram_size":   chip_info.get("sram_kb", 0) * 1024,
        "flash_base": 0x00000000,
        "ram_base":   0x3FC00000,  # ESP32 DRAM 基址
        "clock":      clock_info,
    }

    # PSRAM
    if flash_info.get("psram_size_mb", 0) > 0:
        chip["psram_size"] = flash_info["psram_size_mb"] * 1024 * 1024

    # ---- 3. Kconfig 引脚 ----
    kconfig_pins: List[dict] = []
    for kf in find_kconfig_files(project_path):
        content = _read_file_safe(kf)
        if content:
            kconfig_pins.extend(parse_kconfig_pins(content))

    # ---- 4. 源码 GPIO ----
    source_files = find_source_files(project_path)
    gpio_pins = scan_gpio_defines(source_files)

    # 合并引脚（Kconfig 优先，源码补充）
    pin_map: Dict[str, dict] = {}
    for p in gpio_pins:
        pin_map[str(p["gpio"])] = p
    for p in kconfig_pins:
        pin_map[str(p["gpio"])] = p  # Kconfig 覆盖源码

    pins: List[dict] = []
    for gpio_str, info in sorted(pin_map.items(), key=lambda x: int(x[0])):
        pins.append({
            "name":     info.get("name", f"GPIO{gpio_str}"),
            "gpio":     info["gpio"],
            "function": info.get("function", ""),
            "source":   info.get("source", ""),
        })

    # ---- 5. CMakeLists 组件 ----
    cmake_path = find_cmakelists(project_path)
    components: List[str] = []
    if cmake_path:
        content = _read_file_safe(cmake_path)
        if content:
            components = parse_cmake_components(content)
    periph_from_cmake = detect_peripherals_from_components(components)

    # ---- 6. 分区表 ----
    pt_path = find_partition_table(project_path)
    partitions: List[dict] = []
    if pt_path:
        content = _read_file_safe(pt_path)
        if content:
            partitions = parse_partition_csv(content)

    # ---- 7. FreeRTOS 配置 ----
    rtos_config = extract_rtos_config(cfg)

    # ---- 8. Wi-Fi / BLE 检测 ----
    wifi_enabled = cfg.get("CONFIG_ESP_WIFI_ENABLED", cfg.get("CONFIG_WIFI_ENABLED", "")) == "y"
    ble_enabled = cfg.get("CONFIG_BT_ENABLED", "") == "y"

    # ---- 9. 组装结果 ----
    peripherals = {
        "usart": periph_from_cmake.get("usart", []),
        "i2c":   periph_from_cmake.get("i2c", []),
        "spi":   periph_from_cmake.get("spi", []),
        "can":   periph_from_cmake.get("can", []),
        "pwm":   periph_from_cmake.get("pwm", []),
        "adc":   periph_from_cmake.get("adc", []),
        "i2s":   periph_from_cmake.get("i2s", []),
    }

    # 如果有引脚信息，填充外设配置
    for p in pins:
        func = p.get("function", "").lower()
        gpio = p["gpio"]
        if "sda" in func or (func.startswith("i2c") and "sda" in func):
            if not peripherals["i2c"]:
                peripherals["i2c"].append({"name": "I2C0", "sda_pin": gpio})
            elif "sda_pin" not in peripherals["i2c"][0]:
                peripherals["i2c"][0]["sda_pin"] = gpio
        if "scl" in func or (func.startswith("i2c") and "scl" in func):
            if not peripherals["i2c"]:
                peripherals["i2c"].append({"name": "I2C0", "scl_pin": gpio})
            elif "scl_pin" not in peripherals["i2c"][0]:
                peripherals["i2c"][0]["scl_pin"] = gpio
        if "tx" in func and "uart" in func.lower():
            for u in peripherals["usart"]:
                if "tx_pin" not in u:
                    u["tx_pin"] = gpio
                    break
        if "rx" in func and "uart" in func.lower():
            for u in peripherals["usart"]:
                if "rx_pin" not in u:
                    u["rx_pin"] = gpio
                    break

    return {
        "chip":        chip,
        "pins":        pins,
        "peripherals": peripherals,
        "interrupts":  [],  # ESP-IDF 使用中断分配器，无需静态配置
        "partitions":  partitions,
        "project": {
            "dynamic_memory": "allowed",
            "rtos":           "freertos",
            "misra_level":    "none",
            "toolchain":      "gcc",
            "debug_level":    1,
            "debug_probe":    "openocd",
            "wifi_enabled":   wifi_enabled,
            "ble_enabled":    ble_enabled,
        },
        "rtos_config": rtos_config,
        "meta": {
            "project_name":      project_path.name,
            "author":            "",
            "created_date":      "",
            "board_md_version":  "2.0",
            "parser":            "parse_espidf.py",
            "sdkconfig_source":  str(sdkconfig_path) if sdkconfig_path else "(not found)",
            "kconfig_files":     [str(f) for f in find_kconfig_files(project_path)],
        },
    }


# ============================================================================
# 输出生成器
# ============================================================================

def _bool_str(val) -> str:
    return str(val).lower() if isinstance(val, bool) else str(val)


def to_yaml(config: dict) -> str:
    """生成 board.yaml 格式"""
    chip = config.get("chip", {})
    clock = chip.get("clock", {})
    pins = config.get("pins", [])
    periph = config.get("peripherals", {})
    partitions = config.get("partitions", [])
    project = config.get("project", {})
    rtos = config.get("rtos_config", {})
    meta = config.get("meta", {})

    lines: List[str] = []

    # ---- 头部 ----
    lines.append("# board.yaml — 结构化硬件配置（AI 解析用）")
    lines.append(f"# 来源: ESP-IDF 项目（parse_espidf.py 生成）")
    lines.append(f"# 项目: {meta.get('project_name', '')}")
    if meta.get("sdkconfig_source"):
        lines.append(f"# sdkconfig: {meta['sdkconfig_source']}")
    lines.append("")

    # ---- 芯片 ----
    lines.append("# " + "-" * 75)
    lines.append("# 芯片信息")
    lines.append("# " + "-" * 75)
    lines.append("chip:")
    chip_fields = [
        ("model",      chip.get("model", "")),
        ("series",     chip.get("series", "")),
        ("vendor",     chip.get("vendor", "")),
        ("core",       chip.get("core", "")),
        ("fpu",        _bool_str(chip.get("fpu", False))),
        ("cache",      _bool_str(chip.get("cache", False))),
        ("flash_size", chip.get("flash_size", 0)),
        ("ram_size",   chip.get("ram_size", 0)),
    ]
    for k, v in chip_fields:
        if isinstance(v, str) and v not in ("true", "false"):
            lines.append(f"  {k}: \"{v}\"")
        else:
            lines.append(f"  {k}: {v}")

    if chip.get("psram_size"):
        lines.append(f"  psram_size: {chip['psram_size']}")

    lines.append("")
    lines.append("  clock:")
    for k in ("cpu_freq", "xtal_freq", "apb_freq"):
        lines.append(f"    {k}: {clock.get(k, 0)}")

    # ---- 引脚 ----
    lines.append("")
    lines.append("# " + "-" * 75)
    lines.append("# 引脚分配")
    lines.append("# " + "-" * 75)
    lines.append("pins:")
    if pins:
        for p in pins:
            lines.append(f"  - name: \"{p.get('name', '')}\"")
            lines.append(f"    gpio: {p['gpio']}")
            if p.get("function"):
                lines.append(f"    function: \"{p['function']}\"")
            if p.get("source"):
                lines.append(f"    remark: \"来源: {p['source']}\"")
            else:
                lines.append("    remark: \"\"")
    else:
        lines.append("  # （未检测到引脚配置，请手动填写）")

    # ---- 外设 ----
    lines.append("")
    lines.append("# " + "-" * 75)
    lines.append("# 外设配置")
    lines.append("# " + "-" * 75)
    lines.append("peripherals:")

    for periph_name, items in periph.items():
        if items:
            lines.append(f"  {periph_name}:")
            for item in items:
                lines.append(f"    - name: \"{item.get('name', '')}\"")
                for k, v in item.items():
                    if k != "name" and k != "detected_from":
                        if isinstance(v, str):
                            lines.append(f"      {k}: \"{v}\"")
                        else:
                            lines.append(f"      {k}: {v}")
        else:
            lines.append(f"  {periph_name}: []")

    # ---- 分区表 ----
    if partitions:
        lines.append("")
        lines.append("# " + "-" * 75)
        lines.append("# 分区表")
        lines.append("# " + "-" * 75)
        lines.append("partitions:")
        for pt in partitions:
            lines.append(f"  - name: \"{pt['name']}\"")
            lines.append(f"    type: \"{pt['type']}\"")
            lines.append(f"    subtype: \"{pt['subtype']}\"")
            lines.append(f"    offset: \"{pt['offset']}\"")
            lines.append(f"    size: \"{pt['size']}\"")
            if pt.get("flags"):
                lines.append(f"    flags: \"{pt['flags']}\"")

    # ---- 项目配置 ----
    lines.append("")
    lines.append("# " + "-" * 75)
    lines.append("# 项目配置（Skill 行为控制）")
    lines.append("# " + "-" * 75)
    lines.append("project:")
    project_fields = [
        ("dynamic_memory", "allowed"),
        ("rtos",           "freertos"),
        ("misra_level",    "none"),
        ("toolchain",      "gcc"),
        ("debug_level",    1),
    ]
    for k, default in project_fields:
        val = project.get(k, default)
        if isinstance(val, str):
            lines.append(f"  {k}: \"{val}\"")
        else:
            lines.append(f"  {k}: {val}")

    if project.get("wifi_enabled"):
        lines.append(f"  wifi_enabled: true")
    if project.get("ble_enabled"):
        lines.append(f"  ble_enabled: true")

    # ---- RTOS 配置 ----
    if rtos:
        lines.append("")
        lines.append("rtos_config:")
        for k, v in rtos.items():
            if isinstance(v, str):
                lines.append(f"  {k}: \"{v}\"")
            else:
                lines.append(f"  {k}: {v}")

    # ---- 元信息 ----
    lines.append("")
    lines.append("meta:")
    lines.append(f"  project_name: \"{meta.get('project_name', '')}\"")
    lines.append(f"  author: \"{meta.get('author', '')}\"")
    lines.append(f"  created_date: \"{meta.get('created_date', '')}\"")
    lines.append(f"  board_md_version: \"{meta.get('board_md_version', '2.0')}\"")
    lines.append(f"  parser: \"{meta.get('parser', 'parse_espidf.py')}\"")

    return "\n".join(lines)


def to_markdown(config: dict) -> str:
    """生成 board.md 人类可读格式"""
    chip = config.get("chip", {})
    clock = chip.get("clock", {})
    pins = config.get("pins", [])
    periph = config.get("peripherals", {})
    partitions = config.get("partitions", [])
    project = config.get("project", {})
    rtos = config.get("rtos_config", {})

    lines: List[str] = [
        "# Board Config — 硬件配置说明",
        "",
        "> ESP-IDF 项目解析结果。此文件为人类可读版本。",
        "> AI 实际读取的是同目录下的 `board.yaml`。",
        "",
        "---",
        "",
        "## 芯片信息",
        "",
        "| 项目 | 值 |",
        "|------|-----|",
        f"| 型号 | {chip.get('model', '_')} |",
        f"| 系列 | {chip.get('series', '_')} |",
        f"| 厂商 | {chip.get('vendor', '_')} |",
        f"| 内核 | {chip.get('core', '_')} |",
        f"| FPU | {chip.get('fpu', False)} |",
        f"| Cache | {chip.get('cache', False)} |",
        f"| Flash | {chip.get('flash_size', 0) // 1048576} MB |",
        f"| SRAM | {chip.get('ram_size', 0) // 1024} KB |",
    ]

    if chip.get("psram_size"):
        lines.append(f"| PSRAM | {chip['psram_size'] // 1048576} MB |")

    lines.extend([
        "",
        "### 时钟配置",
        "",
        "| 时钟 | 频率 |",
        "|------|------|",
        f"| CPU | {clock.get('cpu_freq', 0) // 1_000_000} MHz |",
        f"| 晶振 | {clock.get('xtal_freq', 0) // 1_000_000} MHz |",
        f"| APB | {clock.get('apb_freq', 0) // 1_000_000} MHz |",
        "",
        "---",
        "",
        "## 引脚分配",
        "",
    ])

    if pins:
        lines.extend([
            "| 名称 | GPIO | 功能 | 来源 |",
            "|------|------|------|------|",
        ])
        for p in pins:
            lines.append(f"| {p.get('name', '')} | GPIO{p['gpio']} | {p.get('function', '-')} | {p.get('source', '-')} |")
    else:
        lines.append("_(未检测到引脚配置)_")

    lines.extend([
        "",
        "---",
        "",
        "## 外设配置",
        "",
    ])

    for periph_name, items in periph.items():
        if items:
            lines.append(f"### {periph_name.upper()}")
            for item in items:
                details = ", ".join(f"{k}={v}" for k, v in item.items() if k not in ("name", "detected_from"))
                lines.append(f"- **{item.get('name', '')}**: {details}" if details else f"- **{item.get('name', '')}**")

    if partitions:
        lines.extend([
            "",
            "---",
            "",
            "## 分区表",
            "",
            "| 名称 | 类型 | 子类型 | 偏移 | 大小 |",
            "|------|------|--------|------|------|",
        ])
        for pt in partitions:
            lines.append(f"| {pt['name']} | {pt['type']} | {pt['subtype']} | {pt['offset']} | {pt['size']} |")

    lines.extend([
        "",
        "---",
        "",
        "## 项目配置",
        "",
        f"- RTOS: {project.get('rtos', 'freertos')}",
        f"- 动态内存: {project.get('dynamic_memory', 'allowed')}",
        f"- 工具链: {project.get('toolchain', 'gcc')}",
        f"- Wi-Fi: {'✅' if project.get('wifi_enabled') else '❌'}",
        f"- BLE: {'✅' if project.get('ble_enabled') else '❌'}",
    ])

    if rtos:
        lines.append(f"- FreeRTOS Tick: {rtos.get('tick_rate', 'N/A')} Hz")

    return "\n".join(lines)


# ============================================================================
# CLI
# ============================================================================

def main():
    parser = argparse.ArgumentParser(
        description="ESP-IDF 项目解析器 — 提取芯片、引脚、外设配置并生成 board.yaml",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("project_dir", nargs="?", default=".", help="ESP-IDF 项目根目录（默认: 当前目录）")
    parser.add_argument("--yaml",  action="store_true", help="输出 board.yaml（默认）")
    parser.add_argument("--md",    action="store_true", help="输出 board.md（人类可读）")
    parser.add_argument("--json",  action="store_true", help="输出原始 JSON 字典")
    parser.add_argument("--all",   action="store_true", help="同时输出 board.yaml 和 board.md")
    parser.add_argument("--output", "-o", default=None, help="输出目录（默认: 与项目目录相同）")
    args = parser.parse_args()

    # 解析
    config = parse_project(args.project_dir)

    out_dir = Path(args.output) if args.output else Path(args.project_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    # JSON 模式（仅 stdout）
    if args.json:
        print(json.dumps(config, indent=2, ensure_ascii=False))
        return

    # YAML
    if args.yaml or args.all or (not args.md and not args.json):
        yaml_content = to_yaml(config)
        yaml_out = out_dir / "board.yaml"
        try:
            with open(yaml_out, "w", encoding="utf-8") as f:
                f.write(yaml_content)
            print(f"[OK] board.yaml → {yaml_out}", file=sys.stderr)
        except OSError as e:
            sys.stderr.write(f"写入失败: {e}\n")
            sys.exit(1)

    # Markdown
    if args.md or args.all:
        md_content = to_markdown(config)
        md_out = out_dir / "board.md"
        try:
            with open(md_out, "w", encoding="utf-8") as f:
                f.write(md_content)
            print(f"[OK] board.md → {md_out}", file=sys.stderr)
        except OSError as e:
            sys.stderr.write(f"写入失败: {e}\n")
            sys.exit(1)


if __name__ == "__main__":
    main()
