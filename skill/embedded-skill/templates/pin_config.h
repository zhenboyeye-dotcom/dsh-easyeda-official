/**
 * @file    pin_config.h
 * @brief   引脚配置定义头文件
 * @details 由 embedded-skill 自动生成
 *          基于 board.md 中的引脚分配信息
 */

#ifndef PIN_CONFIG_H
#define PIN_CONFIG_H

#ifdef __cplusplus
extern "C" {
#endif

// ============================================================================
// 芯片信息
// ============================================================================
// 型号: {{chip_model}}
// 系列: {{chip_series}}

// ============================================================================
// 头文件
// ============================================================================
#include "stm32f4xx_hal.h"

// ============================================================================
// 端口定义
// ============================================================================
#define PORT(x)    ((GPIO_TypeDef *)(GPIOA_BASE + (x) * 0x400UL))

// ============================================================================
// GPIO 端口基地址
// ============================================================================
#define GPIOA_BASE_ADDR    0x40020000UL
#define GPIOB_BASE_ADDR    0x40020400UL
#define GPIOC_BASE_ADDR    0x40020800UL
#define GPIOD_BASE_ADDR    0x40020C00UL
#define GPIOE_BASE_ADDR    0x40021000UL

// ============================================================================
// 引脚编号定义
// ============================================================================
// 以下为 board.md 中定义的所有引脚

// 调试串口 USART1
#define DEBUG_USART_TX_Pin         GPIO_PIN_9
#define DEBUG_USART_TX_GPIOx       GPIOA
#define DEBUG_USART_TX_Port        PORTA

#define DEBUG_USART_RX_Pin         GPIO_PIN_10
#define DEBUG_USART_RX_GPIOx       GPIOA
#define DEBUG_USART_RX_Port        PORTA

{% for pin in pins %}
// {{ pin.function }} - {{ pin.remark }}
#define {{ pin.name | upper }}_Pin         GPIO_PIN_{{ pin.pin }}
#define {{ pin.name | upper }}_GPIOx       GPIO{{ pin.port }}
#define {{ pin.name | upper }}_Port        PORT{{ pin.port }}
{% endfor %}

// ============================================================================
// 外设引脚映射
// ============================================================================

/* USART1 - 调试串口 */
#define USART1_TX_PORT    GPIOA
#define USART1_TX_PIN     GPIO_PIN_9
#define USART1_RX_PORT    GPIOA
#define USART1_RX_PIN     GPIO_PIN_10

{% for peripheral in peripherals %}
/* {{ peripheral.name }} - {{ peripheral.function }} */
{% for pin in peripheral.pins %}
#define {{ peripheral.name }}_{{ pin.function }}_PORT    GPIO{{ pin.port }}
#define {{ peripheral.name }}_{{ pin.function }}_PIN     GPIO_PIN_{{ pin.number }}
{% endfor %}

{% endfor %}

// ============================================================================
// 引脚初始化宏
// ============================================================================

/**
 * @brief  引脚初始化结构体定义
 */
typedef struct {
    GPIO_TypeDef *GPIOx;
    uint16_t GPIO_Pin;
    uint32_t GPIO_Mode;
    uint32_t GPIO_Speed;
    uint32_t GPIO_PuPd;
} pin_init_t;

/**
 * @brief  默认引脚配置（推挽输出，无上下拉）
 */
#define PIN_MODE_OUTPUT_PP    GPIO_MODE_OUTPUT_PP
#define PIN_SPEED_LOW         GPIO_SPEED_FREQ_LOW
#define PIN_SPEED_MEDIUM      GPIO_SPEED_FREQ_MEDIUM
#define PIN_SPEED_HIGH        GPIO_SPEED_FREQ_HIGH
#define PIN_SPEED_VERY_HIGH   GPIO_SPEED_FREQ_VERY_HIGH

/**
 * @brief  引脚初始化函数
 */
void pin_init(const pin_init_t *init);

#ifdef __cplusplus
}
#endif

#endif /* PIN_CONFIG_H */
