#!/usr/bin/env python3
"""
解析 C 代码中的 GPIO 初始化代码，提取引脚配置。

解析 HAL_GPIO_Init() 调用和 GPIO_PIN_X 定义。
"""

import re
import sys
import os
from pathlib import Path
from typing import Optional


# GPIO_PIN_X 定义映射
PIN_BIT_MAP = {
    'GPIO_PIN_0': '0', 'GPIO_PIN_1': '1', 'GPIO_PIN_2': '2',
    'GPIO_PIN_3': '3', 'GPIO_PIN_4': '4', 'GPIO_PIN_5': '5',
    'GPIO_PIN_6': '6', 'GPIO_PIN_7': '7', 'GPIO_PIN_8': '8',
    'GPIO_PIN_9': '9', 'GPIO_PIN_10': '10', 'GPIO_PIN_11': '11',
    'GPIO_PIN_12': '12', 'GPIO_PIN_13': '13', 'GPIO_PIN_14': '14',
    'GPIO_PIN_15': '15',
}

# 端口名映射
PORT_MAP = {
    'GPIOA': 'A', 'GPIOB': 'B', 'GPIOC': 'C',
    'GPIOD': 'D', 'GPIOE': 'E', 'GPIOF': 'F',
    'GPIOG': 'G',
}


def parse_gpio_pin_define(content: str) -> dict:
    """解析 GPIO_PIN_X 宏定义，建立引脚位映射。"""
    pin_map = {}
    for line in content.split('\n'):
        # 匹配 #define GPIO_PIN_9    ((uint16_t)0x0200)
        match = re.match(r'#define\s+(GPIO_PIN_\d+)\s+', line)
        if match:
            pin_name = match.group(1)
            # 从右数第一个1的位置就是引脚号
            # 这种方式不太准确，但可以结合PIN_BIT_MAP来用
            pass
    return pin_map


def parse_hal_gpio_init(content: str) -> list:
    """
    解析 HAL_GPIO_Init() 调用。
    
    返回:
        [{"port": "A", "pin": "9", "mode": "AF_PP", "speed": "VERY_HIGH", ...}]
    """
    results = []
    
    # 匹配 HAL_GPIO_Init(GPIOA, GPIO_PIN_9, &GPIO_InitStruct);
    pattern = re.compile(
        r'HAL_GPIO_Init\s*\(\s*(\w+)\s*,\s*(\w+)\s*,\s*(&\w+)\s*\)'
    )
    
    for match in pattern.finditer(content):
        port_name = match.group(1)  # GPIOA
        pin_name = match.group(2)  # GPIO_PIN_9
        
        if port_name not in PORT_MAP:
            continue
        
        port = PORT_MAP[port_name]
        
        # 从 pin_name 提取引脚号
        pin_num = PIN_BIT_MAP.get(pin_name, '')
        if not pin_num:
            # 尝试从名称提取
            pin_match = re.search(r'GPIO_PIN_(\d+)', pin_name)
            if pin_match:
                pin_num = pin_match.group(1)
            else:
                continue
        
        results.append({
            'port': port,
            'pin': pin_num,
            'full_pin': f'P{port}{pin_num}',
            'init_struct': match.group(3),
        })
    
    return results


def parse_gpio_init_struct(content: str) -> dict:
    """
    解析 GPIO_InitTypeDef 结构体成员，推断引脚模式。
    
    需要查找结构体赋值语句。
    """
    config = {
        'mode': '',
        'speed': '',
        'pupd': '',
        'otype': '',
    }
    
    # 匹配 GPIO_InitStruct.Mode = GPIO_MODE_AF_PP;
    mode_match = re.search(r'(\w+)\.Mode\s*=\s*(GPIO_MODE_\w+)', content)
    if mode_match:
        config['mode'] = mode_match.group(2).replace('GPIO_MODE_', '')
    
    speed_match = re.search(r'(\w+)\.Speed\s*=\s*(GPIO_SPEED_FREQ_\w+)', content)
    if speed_match:
        config['speed'] = speed_match.group(2).replace('GPIO_SPEED_FREQ_', '').lower()
    
    pupd_match = re.search(r'(\w+)\.Pull\s*=\s*(GPIO_PuPd_\w+)', content)
    if pupd_match:
        config['pupd'] = pupd_match.group(2).replace('GPIO_PuPd_', '')
    
    otype_match = re.search(r'(\w+)\.OType\s*=\s*(GPIO_OTYPE_\w+)', content)
    if otype_match:
        config['otype'] = otype_match.group(2).replace('GPIO_OTYPE_', '').lower()
    
    return config


def find_gpio_init_function(content: str) -> str:
    """查找并返回 MX_GPIO_Init 函数的内容。"""
    # 简单匹配，找到 void MX_GPIO_Init(void) { ... }
    # 这是简化版本，实际可能更复杂
    pattern = re.compile(
        r'void\s+MX_GPIO_Init\s*\(\s*void\s*\)\s*\{(.*?)^\}',
        re.MULTILINE | re.DOTALL
    )
    match = pattern.search(content)
    if match:
        return match.group(0)
    return content


def find_gpio_init_file(search_path: str) -> str:
    """在目录中查找 GPIO 初始化文件。"""
    path = Path(search_path)
    if path.is_file():
        return str(path)
    
    # 常见文件名
    candidates = [
        'gpio.c', 'GPIO.c',
        'main.c', 'Main.c',
        'stm32f4xx_hal_msp.c',
        'hal_msp.c',
    ]
    
    for f in path.rglob('*'):
        if f.is_file() and f.name.lower() in candidates:
            return str(f)
    
    # 搜索包含 GPIO_Init 的文件
    for f in path.rglob('*.c'):
        try:
            with open(f, 'r', encoding='utf-8', errors='ignore') as fp:
                if 'HAL_GPIO_Init' in fp.read():
                    return str(f)
        except:
            pass
    
    return ""


def parse_file(file_path: str) -> dict:
    """解析单个文件，提取引脚配置。"""
    try:
        with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
            content = f.read()
    except Exception as e:
        return {"error": str(e)}
    
    result = {
        "pins": [],
        "file": file_path,
    }
    
    # 提取引脚
    pins = parse_hal_gpio_init(content)
    
    # 查找结构体配置
    init_config = parse_gpio_init_struct(content)
    
    for pin in pins:
        pin.update(init_config)
        result["pins"].append(pin)
    
    return result


def generate_board_md(config: dict) -> str:
    """生成 board.md 格式。"""
    lines = ["# Board Config", "", "## 引脚分配", ""]
    
    if config.get("pins"):
        lines.extend([
            "| 引脚 | 模式 | 速度 | 上下拉 | 类型 |",
            "|------|------|------|--------|------|"
        ])
        for pin in config["pins"]:
            mode = pin.get('mode', '')
            speed = pin.get('speed', '')
            pupd = pin.get('pupd', '')
            pin_type = 'AF' if mode.startswith('AF') else 'GPIO'
            lines.append(f"| P{pin['port']}{pin['pin']} | {mode} | {speed} | {pupd} | {pin_type} |")
    
    return "\n".join(lines)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("用法: python parse_gpio_c.py <file.c 或目录>")
        sys.exit(1)
    
    search_path = sys.argv[1]
    file_path = find_gpio_init_file(search_path)
    
    if not file_path:
        print(f"错误: 找不到 GPIO 初始化文件: {search_path}")
        sys.exit(1)
    
    config = parse_file(file_path)
    
    if "error" in config:
        print(f"错误: {config['error']}")
        sys.exit(1)
    
    board_md = generate_board_md(config)
    print(board_md)
