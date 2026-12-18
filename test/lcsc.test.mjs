/**
 * lcsc.mjs 测试（node:test，零第三方依赖，Node 20+）。
 *
 * 运行：
 *   node test/lcsc.test.mjs
 *   LCSC_SKIP_LIVE=1 node test/lcsc.test.mjs    # 仅离线 fixture：完全可重复、不联网
 *
 * 结构：
 *   - [offline] 用 stub 替换 globalThis.fetch，内嵌裁剪后的真实响应 fixture（来源：2026-12-16 实测
 *     so.szlcsc.com / wmsc.lcsc.com，见 tmp_skillsearch/lcsc_*.json），覆盖字段映射、阶梯价、库存/起订量、
 *     重复料号、缺料、411 降级、熔断、缓存、重试、超时、替代料等确定性行为。
 *   - [live] 少量线上用例：C8734 搜索/详情/数量=100 阶梯价、AMS1117-3.3、中文关键词、C99999999 查无此料、
 *     BOM 缺料、替代料。国内站触发 411 游客限额时模块自动降级国际站（USD 折 CNY 估算），线上断言按
 *     返回的 source 分支校验。当前数据：国内 C8734 qty=100 = 6.80 CNY；国际 1.1212 USD × 6.06 = 6.7945 CNY。
 *   网络请求：超时 8s + 重试 1 次（见 mcp/lcsc.mjs httpJson）。
 */

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  searchParts,
  partDetail,
  bomCost,
  searchAlternatives,
  getSourceStatus,
  _resetForTests,
} from '../mcp/lcsc.mjs';

const REAL_FETCH = globalThis.fetch;
const SKIP_LIVE = process.env.LCSC_SKIP_LIVE === '1' || process.env.LCSC_SKIP_LIVE === 'true';

const DOM = 'https://so.szlcsc.com/query/product';
const INTL_DETAIL = 'https://wmsc.lcsc.com/ftps/wm/product/detail';
const INTL_LIST = 'https://wmsc.lcsc.com/ftps/wm/product/query/list';
const RATE = 6.06;

/* ------------------------------------------------------------------ */
/* 测试小工具                                                           */
/* ------------------------------------------------------------------ */

const cny = (usd, rate = RATE) => Math.round((usd * rate + Number.EPSILON) * 10000) / 10000;
const round2 = (x) => Math.round((Number(x) + Number.EPSILON) * 100) / 100;

/** 与 lcsc.mjs 的 stripHtml 等价的测试侧清洗（仅用于构造期望值）。 */
const clean = (s) =>
  String(s ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** 与 lcsc.mjs 的 truncate 等价。 */
const trunc = (s, max) => {
  const chars = [...String(s ?? '')];
  return chars.length <= max ? chars.join('') : chars.slice(0, max - 1).join('') + '…';
};

const trunc80 = (s) => trunc(clean(s), 80);

/**
 * 安装 fetch stub。handler 按请求 URL 分发：
 *   handlers.domestic(keyword, body, call)   -> {status?, body} | Response | Error | undefined
 *   handlers.intlDetail(productCode, call)   -> 同上
 *   handlers.intlList(keyword, body, call)   -> 同上
 * handler 返回 undefined 即视为“意外请求”，会抛错（被测代码会转成网络错误，测试随之失败）。
 * 返回 calls 数组记录每次真实发起的请求。
 */
function install(handlers = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const call = {
      url: String(url),
      method: String(init.method || 'GET').toUpperCase(),
      body: init.body ? JSON.parse(String(init.body)) : null,
      headers: init.headers || {},
    };
    calls.push(call);
    const pick = (h, ...args) => (typeof h === 'function' ? h(...args) : h);
    let spec;
    if (call.url === DOM) {
      spec = pick(handlers.domestic, call.body?.keyword, call.body, call);
    } else if (call.url.startsWith(INTL_DETAIL)) {
      const code = new URL(call.url).searchParams.get('productCode');
      spec = pick(handlers.intlDetail, code, call);
    } else if (call.url === INTL_LIST) {
      spec = pick(handlers.intlList, call.body?.keyword, call.body, call);
    }
    if (spec === undefined) {
      throw new Error(`unexpected fetch: ${call.method} ${call.url} ${call.body ? JSON.stringify(call.body) : ''}`);
    }
    if (spec instanceof Error) throw spec;
    if (spec instanceof Response) return spec;
    return new Response(JSON.stringify(spec.body ?? spec), {
      status: spec.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return calls;
}

const domOk = (records, totalCount = records.length) => ({
  status: 200,
  body: {
    code: 200,
    ok: true,
    msg: '成功',
    result: { totalCount, searchResult: { productRecordList: records } },
  },
});
const DOM_411 = { status: 200, body: { code: 411, msg: '强制用户登录！！！', ok: false } };
const intlDetailOk = (result) => ({ status: 200, body: { code: 200, ok: true, result } });
const INTL_NOT_FOUND = { status: 200, body: { code: 200, ok: true, result: null } };
const intlListOk = (dataList, totalRow = dataList.length) => ({
  status: 200,
  body: { code: 200, ok: true, result: { totalRow, dataList } },
});

const timeoutError = () =>
  Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });

/* ------------------------------------------------------------------ */
/* 离线 fixture（裁剪自真实响应）                                        */
/* ------------------------------------------------------------------ */

/** 构造国内站 productRecordList 记录（字段结构对齐 so.szlcsc.com/query/product 实测）。 */
function domRecord(o) {
  const {
    code,
    model,
    brand = 'ST(意法半导体)',
    pkg = 'LQFP-48(7x7)',
    stock = 1000,
    minBuy = 1,
    smt = 'SMT扩展库',
    price = [[1, -1, 1]],
    intro = '',
    params = {},
    productId = 1000,
    productName,
    productType = '单片机(MCU/MPU/SOC)',
    catalog = '单片机(MCU/MPU/SOC)',
    pdf = `/upload/public/pdf/source/20220812/${code}.pdf`,
    minPacketQty = 250,
    minPacketUnit = '托盘',
  } = o;
  return {
    productVO: {
      productId,
      productCode: code,
      productModel: model,
      productName: productName || model,
      productType,
      productGradePlateName: brand, // 注意：这个字段是品牌，不是“基础/扩展”等级
      encapsulationModel: pkg,
      stockNumber: stock,
      minBuyNumber: minBuy,
      smtLabel: smt, // “基础/扩展”等级来自 smtLabel（SMT基础库 / SMT扩展库）
      remark: '',
      productStockStatus: 'yes',
      productMinEncapsulationNumber: minPacketQty,
      productMinEncapsulationUnit: minPacketUnit,
      lcedaProjectUrl: `https://lceda.cn/editor#project_id=${code}`,
      productPriceList: price.map(([start, end, p]) => ({
        startPurchasedNumber: start,
        endPurchasedNumber: end,
        productPrice: p,
      })),
      fileTypeVOList: [
        {
          fileType: 'pdf_property',
          detailVOList: pdf ? [{ fileName: `${code}.pdf`, fileUrl: pdf, linkAddress: null }] : [],
        },
        { fileType: 'certification_data_property', detailVOList: [] },
      ],
    },
    lightProductCode: code,
    lightProductModel: model,
    lightBrandName: brand,
    lightStandard: pkg,
    lightProductName: productName || model,
    lightProductIntro: intro,
    lightCatalogName: catalog,
    paramLinkedMap: params,
  };
}

/** 构造国际站 item（detail / query/list / alternatePartList 通用）。 */
const intlTiers = (pairs) =>
  pairs.map(([ladder, usdPrice, priceText]) => ({
    ladder,
    productPrice: priceText ?? String(usdPrice),
    usdPrice,
    currencyPrice: usdPrice,
    currencySymbol: '$',
    cnyProductPriceList: null,
  }));

/* ---- 国内站 fixture ---- */

const C8734_PRICES = [
  [1, 9, 8.85],
  [10, 29, 7.65],
  [30, 249, 6.8],
  [250, 499, 6.03],
  [500, 999, 5.67],
  [1000, -1, 5.52],
];
const C8734_INTRO =
  '<em>STM32F103C8T6</em> 中容量性能系列，ARM Cortex-M3 内核，72MHz，64KB Flash，20KB RAM，LQFP-48 封装。';
const C8734_PARAMS = {
  'CPU内核': 'ARM Cortex-M3',
  'CPU最大主频': '72MHz',
  'CPU位数': '32 Bit',
  '程序存储容量': '64KB',
  '程序存储器类型': 'FLASH',
  'RAM总容量': '20KB',
  '工作电压': '2V~3.6V',
  '工作温度': '-40℃~+85℃',
  'I/O数量': '37',
  'ADC(位数)': '12bit',
  '振荡器类型': '内部',
  '封装/规格': 'LQFP-48(7x7)',
};
const C8734_PDF = 'https://atta.szlcsc.com/upload/public/pdf/source/20220812/8363568e1fba4e1eb2e1d4e5b1b2e6c8.pdf';

const C8734_DOM = domRecord({
  code: 'C8734',
  model: 'STM32F103C8T6',
  brand: 'ST(意法半导体)',
  pkg: 'LQFP-48(7x7)',
  stock: 55333,
  minBuy: 1,
  smt: 'SMT扩展库',
  price: C8734_PRICES,
  intro: C8734_INTRO,
  params: C8734_PARAMS,
  productId: 9243,
  productName: 'STM32F103C8T6 中容量性能系列',
  pdf: '/upload/public/pdf/source/20220812/8363568e1fba4e1eb2e1d4e5b1b2e6c8.pdf',
});

const C6186_PRICES = [
  [1, 9, 1.2297],
  [10, 29, 0.952],
  [30, 99, 0.8165],
  [100, 499, 0.6955],
  [500, 999, 0.6623],
  [1000, -1, 0.6424],
];
const C6186_INTRO =
  'AMS1117-3.3 是一款低压差线性稳压器（LDO），最大输出电流 1A，固定输出电压 3.3V，最大输入电压 15V，SOT-223 封装，适用于 5V 转 3.3V 电源转换，广泛应用于单片机系统与嵌入式开发板供电，具有过流保护与过热保护功能。';
const C6186_PARAMS = {
  '输出极性': '正极',
  '工作电压': '15V',
  '输出电压': '3.3V',
  '输出电流': '1A',
  '静态电流': '5mA',
  '输出类型': '固定',
  '封装/规格': 'SOT-223',
  '最小包装量': '2500',
};
const C6186_DOM = domRecord({
  code: 'C6186',
  model: 'AMS1117-3.3',
  brand: 'AMS(美国模拟系统)',
  pkg: 'SOT-223',
  stock: 247682,
  minBuy: 1,
  smt: 'SMT基础库',
  price: C6186_PRICES,
  intro: C6186_INTRO,
  params: C6186_PARAMS,
  productId: 6186,
  productName: 'AMS1117-3.3 低压差线性稳压器',
});

const C2969777_DOM = domRecord({
  code: 'C2969777',
  model: 'STM32F103C8T6TR',
  brand: 'ST(意法半导体)',
  pkg: 'LQFP-48(7x7)',
  stock: 4,
  minBuy: 1,
  smt: 'SMT扩展库',
  price: [[1, 9, 15.2], [10, 29, 12.5], [30, -1, 11]],
  intro: 'STM32F103C8T6TR 中容量性能系列 微控制器',
  params: { 'CPU内核': 'ARM Cortex-M3' },
  productId: 2969777,
});

const C22396880_DOM = domRecord({
  code: 'C22396880',
  model: 'STM32F103C8T6',
  brand: 'LCSC',
  pkg: '-',
  stock: 100,
  minBuy: 1,
  smt: 'SMT基础库',
  price: [[1, -1, 12.9]],
  intro: 'STM32F103C8T6 最小系统开发板 核心板 学习板，含 Type-C 接口与 SWD 调试口',
  params: { '类型': '开发板' },
  productId: 22396880,
});

const C129291_DOM = domRecord({
  code: 'C129291',
  model: 'GD32F330C8T6',
  brand: 'GigaDevice(兆易创新)',
  pkg: 'LQFP-48(7x7)',
  stock: 50000,
  minBuy: 1,
  smt: 'SMT扩展库',
  price: [[1, 9, 6.2], [10, 29, 5.4], [30, -1, 4.9]],
  intro: 'GD32F330C8T6 ARM Cortex-M4 108MHz 64KB Flash 微控制器',
  params: { 'CPU内核': 'ARM Cortex-M4' },
  productId: 129291,
});

const C3151837_DOM = domRecord({
  code: 'C3151837',
  model: 'FCM32F103C8T6',
  brand: 'FCM(富昌微)',
  pkg: 'LQFP-48(7x7)',
  stock: 8000,
  minBuy: 1,
  smt: 'SMT扩展库',
  price: [[1, 9, 7.5], [10, -1, 6.9]],
  intro: 'FCM32F103C8T6 ARM Cortex-M3 72MHz 64KB Flash 微控制器',
  params: { 'CPU内核': 'ARM Cortex-M3' },
  productId: 3151837,
});

const C20652313_DOM = domRecord({
  code: 'C20652313',
  model: 'STM32F103C8T6',
  brand: 'ST(意法半导体)',
  pkg: 'LQFP-48(7x7)',
  stock: 0,
  minBuy: 1,
  smt: 'SMT扩展库',
  price: [[1, -1, 8.9]],
  intro: 'STM32F103C8T6 中容量性能系列（缺货）',
  productId: 20652313,
});

const C1555661_DOM = domRecord({
  code: 'C1555661',
  model: 'DAC8734',
  brand: 'TI(德州仪器)',
  pkg: 'TSSOP-16',
  stock: 500,
  minBuy: 1,
  smt: 'SMT基础库',
  price: [[1, -1, 45.0]],
  intro: 'DAC8734 16 位高精度数模转换器',
  productId: 1555661,
});

// 关键词 "STM32F103C8T6"：含重复行（C8734 出现两次）、缺货行、开发板行、同型号替代料
const STM32_KEYWORD_RECORDS = [
  C8734_DOM,
  C2969777_DOM,
  C22396880_DOM,
  C129291_DOM,
  C3151837_DOM,
  C20652313_DOM,
  C8734_DOM,
];

const C347222_DOM = domRecord({
  code: 'C347222',
  model: 'AMS1117-3.3',
  brand: 'UMW(友台半导体)',
  pkg: 'SOT-223',
  stock: 100000,
  minBuy: 1,
  smt: 'SMT基础库',
  price: [[1, 9, 1.1], [10, 99, 0.95], [100, -1, 0.82]],
  intro: 'AMS1117-3.3 1A 低压差线性稳压器 LDO SOT-223',
  productId: 347222,
});
const C347256_DOM = domRecord({
  code: 'C347256',
  model: 'AMS1117-3.3',
  brand: 'AMS(美国模拟系统)',
  pkg: 'SOT-89',
  stock: 30000,
  minBuy: 1,
  smt: 'SMT扩展库',
  price: [[1, -1, 1.35]],
  intro: 'AMS1117-3.3 LDO 稳压器 SOT-89',
  productId: 347256,
});
const C9990001_DOM = domRecord({
  code: 'C9990001',
  model: 'AMS1117-3.3',
  brand: 'AMS(美国模拟系统)',
  pkg: 'SOT-223',
  stock: 0,
  minBuy: 1,
  smt: 'SMT基础库',
  price: [[1, -1, 1.05]],
  intro: 'AMS1117-3.3 LDO (缺货)',
  productId: 9990001,
});
const AMS_KEYWORD_RECORDS = [C6186_DOM, C347222_DOM, C347256_DOM, C9990001_DOM];

// 起订量 / 首档 / 库存不足 专用 fixture
const C100001_DOM = domRecord({
  code: 'C100001',
  model: 'MINBUY-PART',
  brand: 'TEST(测试)',
  pkg: '0603',
  stock: 20,
  minBuy: 10,
  smt: 'SMT基础库',
  price: [[1, 9, 1.0], [10, 99, 0.8]],
  intro: '起订量测试料',
  params: { '类型': '测试' },
  productId: 100001,
});
const C100002_DOM = domRecord({
  code: 'C100002',
  model: 'FIRSTTIER-PART',
  brand: 'TEST(测试)',
  pkg: '0603',
  stock: 1000,
  minBuy: 1,
  smt: 'SMT基础库',
  price: [[10, 99, 0.5], [100, -1, 0.4]],
  intro: '首档起订量测试料',
  params: {},
  productId: 100002,
});

/* ---- 国际站 fixture（USD；CNY 由 1 USD = 6.06 CNY 折算） ---- */

const INTL_ALT_C2969777 = {
  productId: 2969777,
  productCode: 'C2969777',
  productModel: 'STM32F103C8T6TR',
  brandNameEn: 'ST',
  encapStandard: 'LQFP-48(7x7)',
  stockNumber: 4,
  minBuyNumber: 1,
  smtLabel: 'EXPAND',
  productIntroEn: 'ARM Cortex-M3 32 Bit 72MHz LQFP-48(7x7) Microcontrollers',
  pdfUrl: 'https://datasheet.lcsc.com/datasheet/pdf/c2969777.pdf?productCode=C2969777',
  url: 'https://www.lcsc.com/product-detail/C2969777.html',
  productPriceList: intlTiers([[1, 2.0626], [10, 1.985], [30, 1.8042]]),
};
const INTL_ALT_C129291 = {
  productId: 129291,
  productCode: 'C129291',
  productModel: 'GD32F330C8T6',
  brandNameEn: 'GigaDevice Semicon Beijing',
  encapStandard: 'LQFP-48(7x7)',
  stockNumber: 50000,
  minBuyNumber: 1,
  smtLabel: 'EXPAND',
  productIntroEn: 'ARM Cortex-M4 32 Bit 108MHz LQFP-48(7x7) Microcontrollers',
  pdfUrl: 'https://datasheet.lcsc.com/datasheet/pdf/c129291.pdf?productCode=C129291',
  url: 'https://www.lcsc.com/product-detail/C129291.html',
  productPriceList: intlTiers([[1, 0.8123], [10, 0.7642], [30, 0.7123]]),
};
const INTL_ALT_C22396880 = {
  productId: 22396880,
  productCode: 'C22396880',
  productModel: 'STM32F103C8T6',
  brandNameEn: 'LCSC',
  encapStandard: '-',
  stockNumber: 100,
  minBuyNumber: 1,
  smtLabel: 'BASE',
  productIntroEn: 'STM32F103C8T6 Development Board Minimum System Board',
  pdfUrl: '',
  url: 'https://www.lcsc.com/product-detail/C22396880.html',
  productPriceList: intlTiers([[1, 1.9]]),
};
const INTL_ALT_C3151837 = {
  productId: 3151837,
  productCode: 'C3151837',
  productModel: 'FCM32F103C8T6',
  brandNameEn: 'FCM',
  encapStandard: 'LQFP-48(7x7)',
  stockNumber: 8000,
  minBuyNumber: 1,
  smtLabel: 'EXPAND',
  productIntroEn: 'ARM Cortex-M3 32 Bit 72MHz LQFP-48(7x7) Microcontrollers',
  pdfUrl: 'https://datasheet.lcsc.com/datasheet/pdf/c3151837.pdf?productCode=C3151837',
  url: 'https://www.lcsc.com/product-detail/C3151837.html',
  productPriceList: intlTiers([[1, 1.12], [10, 1.05]]),
};

const INTL_DETAIL_C8734 = {
  productId: 9243,
  productCode: 'C8734',
  productModel: 'STM32F103C8T6',
  brandNameEn: 'ST',
  encapStandard: 'LQFP-48(7x7)',
  stockNumber: 55128,
  minBuyNumber: 1,
  minPacketNumber: 250,
  minPacketUnit: 'Tray',
  smtLabel: 'EXPAND',
  productStatus: 'Normal',
  title: 'ST STM32F103C8T6',
  catalogName: 'Microcontrollers',
  productIntroEn: 'ARM Cortex-M3 32 Bit 72MHz LQFP-48(7x7) Microcontrollers RoHS',
  pdfUrl: 'https://datasheet.lcsc.com/datasheet/pdf/ac66debd4c13334db1d28037926f8881.pdf?productCode=C8734',
  url: 'https://www.lcsc.com/product-detail/C8734.html',
  productPriceList: intlTiers([
    [1, 1.4592],
    [10, 1.2614],
    [30, 1.1212],
    [250, 0.9943],
    [500, 0.9349],
    [1000, 0.9102],
  ]),
  paramVOList: [
    { paramName: 'CPU内核', paramValue: 'ARM Cortex-M3' },
    { paramName: 'CPU最大主频', paramValue: '72MHz' },
    { paramName: 'CPU位数', paramValue: '32 Bit' },
    { paramName: '程序存储容量', paramValue: '64KB' },
    { paramName: '工作电压', paramValue: '2V~3.6V' },
    { paramName: '工作温度', paramValue: '-40℃~+85℃' },
    { paramName: 'I/O数量', paramValue: '37' },
  ],
  alternatePartList: [INTL_ALT_C2969777, INTL_ALT_C129291, INTL_ALT_C22396880, INTL_ALT_C3151837],
};

const INTL_C6186 = {
  productId: 6186,
  productCode: 'C6186',
  productModel: 'AMS1117-3.3',
  brandNameEn: 'AMS',
  encapStandard: 'SOT-223',
  stockNumber: 247000,
  minBuyNumber: 1,
  smtLabel: 'BASE',
  productIntroEn: 'AMS1117-3.3 1A Low Dropout Linear Voltage Regulator LDO SOT-223 RoHS',
  pdfUrl: 'https://datasheet.lcsc.com/datasheet/pdf/ams1117.pdf?productCode=C6186',
  url: 'https://www.lcsc.com/product-detail/C6186.html',
  productPriceList: intlTiers([
    [1, 0.2029],
    [10, 0.1571],
    [30, 0.1347],
    [100, 0.1148],
    [500, 0.1093],
    [1000, 0.106],
  ]),
};
const INTL_C347222 = {
  productId: 347222,
  productCode: 'C347222',
  productModel: 'AMS1117-3.3',
  brandNameEn: 'UMW',
  encapStandard: 'SOT-223',
  stockNumber: 100000,
  minBuyNumber: 1,
  smtLabel: 'BASE',
  productIntroEn: 'AMS1117-3.3 1A LDO SOT-223',
  pdfUrl: 'https://datasheet.lcsc.com/datasheet/pdf/c347222.pdf?productCode=C347222',
  url: 'https://www.lcsc.com/product-detail/C347222.html',
  productPriceList: intlTiers([[1, 0.1815], [10, 0.1618], [100, 0.1412]]),
};
const INTL_C347256 = {
  productId: 347256,
  productCode: 'C347256',
  productModel: 'AMS1117-3.3',
  brandNameEn: 'AMS',
  encapStandard: 'SOT-89',
  stockNumber: 30000,
  minBuyNumber: 1,
  smtLabel: 'EXPAND',
  productIntroEn: 'AMS1117-3.3 LDO SOT-89',
  pdfUrl: 'https://datasheet.lcsc.com/datasheet/pdf/c347256.pdf?productCode=C347256',
  url: 'https://www.lcsc.com/product-detail/C347256.html',
  productPriceList: intlTiers([[1, 0.2229]]),
};
const INTL_C9990001 = {
  productId: 9990001,
  productCode: 'C9990001',
  productModel: 'AMS1117-3.3',
  brandNameEn: 'AMS',
  encapStandard: 'SOT-223',
  stockNumber: 0,
  minBuyNumber: 1,
  smtLabel: 'BASE',
  productIntroEn: 'AMS1117-3.3 LDO (out of stock)',
  pdfUrl: 'https://datasheet.lcsc.com/datasheet/pdf/c9990001.pdf?productCode=C9990001',
  url: 'https://www.lcsc.com/product-detail/C9990001.html',
  productPriceList: intlTiers([[1, 0.1733]]),
};

/* ------------------------------------------------------------------ */
/* 每个用例前后的清理                                                   */
/* ------------------------------------------------------------------ */

beforeEach(() => {
  _resetForTests();
});

afterEach(() => {
  globalThis.fetch = REAL_FETCH;
  delete process.env.LCSC_FORCE_INTL;
  delete process.env.LCSC_NO_FALLBACK;
  delete process.env.LCSC_USD_CNY_RATE;
  delete process.env.LCSC_DOMESTIC_COOLDOWN_MS;
});

/* ------------------------------------------------------------------ */
/* 离线：searchParts                                                    */
/* ------------------------------------------------------------------ */

test('[offline] searchParts：精确料号 C8734，过滤 DAC8734 等模糊匹配，字段映射正确', async () => {
  const calls = install({
    // 服务端把 DAC8734 排在最前，验证精确匹配只取 productCode === C8734
    domestic: (kw) => (kw === 'C8734' ? domOk([C1555661_DOM, C8734_DOM, C2969777_DOM], 14) : undefined),
  });
  const r = await searchParts({ query: 'C8734', limit: 5 });

  assert.equal(r.ok, true);
  assert.equal(r.source, 'szlcsc');
  assert.equal(r.currency, 'CNY');
  assert.equal(r.estimatedCny, false);
  assert.equal(r.exact, true);
  assert.equal(r.total, 1);
  assert.equal(r.returned, 1);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.parts.length, 1);

  const p = r.parts[0];
  assert.deepEqual(p, {
    productCode: 'C8734',
    model: 'STM32F103C8T6',
    brand: 'ST(意法半导体)', // 来自 productVO.productGradePlateName
    package: 'LQFP-48(7x7)',
    stock: 55333,
    minBuy: 1,
    priceCny: 8.85,
    priceUsd: null,
    priceCnyEstimated: false,
    grade: '扩展', // 来自 productVO.smtLabel = SMT扩展库
    description: clean(C8734_INTRO),
    datasheetUrl: C8734_PDF, // 相对路径补 https://atta.szlcsc.com
    productUrl: 'https://item.szlcsc.com/9243.html',
  });
  assert.ok(!p.description.includes('<'), 'HTML 高亮应被清除');
  assert.equal(p.description, 'STM32F103C8T6 中容量性能系列，ARM Cortex-M3 内核，72MHz，64KB Flash，20KB RAM，LQFP-48 封装。');

  // 请求体
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, DOM);
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, {
    currentPage: 1,
    pageSize: 20,
    keyword: 'C8734',
    sortNumber: 0,
    spotFilter: 1,
    discountFilter: 1,
    hasDataFile: false,
  });

  // 纯 JSON 可序列化（MCP 工具透传要求）
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
});

test('[offline] searchParts：关键词 STM32F103C8T6（库存过滤/去重/等级/分页参数/limit）', async () => {
  const calls = install({
    domestic: (kw) => (kw === 'STM32F103C8T6' ? domOk(STM32_KEYWORD_RECORDS, 6) : undefined),
  });

  const r = await searchParts({ query: 'STM32F103C8T6', limit: 8 });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'szlcsc');
  assert.equal(r.estimatedCny, false);
  assert.equal(r.currency, 'CNY');
  assert.equal(r.exact, undefined);
  assert.equal(r.total, 6);
  assert.equal(r.returned, 5);
  assert.equal(r.filteredOutOfStock, 1);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(
    r.parts.map((p) => p.productCode),
    ['C8734', 'C2969777', 'C22396880', 'C129291', 'C3151837'],
  );
  assert.equal(new Set(r.parts.map((p) => p.productCode)).size, r.parts.length, '不能有重复料号');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.pageSize, 16); // min(20, max(10, limit*2))
  assert.equal(calls[0].body.keyword, 'STM32F103C8T6');
  for (const p of r.parts) {
    assert.ok(p.stock > 0, `${p.productCode} 应为有库存`);
    assert.ok([...p.description].length <= 80);
    assert.match(p.productCode, /^C\d+$/);
    assert.equal(typeof p.priceCny, 'number');
    assert.equal(p.priceUsd, null);
    assert.equal(p.priceCnyEstimated, false);
  }
  // 同型号不同封装/库存
  const c2969777 = r.parts.find((p) => p.productCode === 'C2969777');
  assert.equal(c2969777.model, 'STM32F103C8T6TR');
  assert.equal(c2969777.stock, 4);
  assert.equal(c2969777.priceCny, 15.2);
  assert.equal(c2969777.grade, '扩展');
  // 基础库
  const dev = r.parts.find((p) => p.productCode === 'C22396880');
  assert.equal(dev.grade, '基础');
  assert.equal(dev.package, '-');

  // inStockOnly=false：缺货行也保留（有库存的仍排前）
  const r2 = await searchParts({ query: 'STM32F103C8T6', limit: 20, inStockOnly: false });
  assert.equal(r2.ok, true);
  assert.equal(r2.returned, 6);
  assert.equal(r2.filteredOutOfStock, 0);
  assert.equal(r2.parts[5].productCode, 'C20652313');
  assert.equal(r2.parts[5].stock, 0);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.pageSize, 20);

  // limit 截断
  const r3 = await searchParts({ query: 'STM32F103C8T6', limit: 2 });
  assert.equal(r3.returned, 2);
  assert.equal(r3.total, 6);
  assert.deepEqual(r3.parts.map((p) => p.productCode), ['C8734', 'C2969777']);
  assert.equal(calls[2].body.pageSize, 10);
});

test('[offline] searchParts：中文关键词「单片机」与「AMS1117-3.3」', async () => {
  const calls = install({
    domestic: (kw) => {
      if (kw === '单片机') return domOk([C8734_DOM, C129291_DOM, C20652313_DOM], 3);
      if (kw === 'AMS1117-3.3') return domOk(AMS_KEYWORD_RECORDS, 4);
      return undefined;
    },
  });

  // 中文关键词
  const r = await searchParts({ query: '单片机', limit: 8 });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'szlcsc');
  assert.equal(r.total, 3);
  assert.equal(r.returned, 2);
  assert.equal(r.filteredOutOfStock, 1);
  assert.deepEqual(r.parts.map((p) => p.productCode), ['C8734', 'C129291']);
  assert.equal(calls[0].body.keyword, '单片机');
  assert.equal(calls[0].body.currentPage, 1);
  assert.ok(calls[0].headers['Content-Type'].includes('application/json'));

  // AMS1117-3.3：基础库 + 描述截断
  const r2 = await searchParts({ query: 'AMS1117-3.3', limit: 8 });
  assert.equal(r2.ok, true);
  assert.equal(r2.total, 4);
  assert.equal(r2.returned, 3);
  assert.equal(r2.filteredOutOfStock, 1);
  assert.deepEqual(r2.parts.map((p) => p.productCode), ['C6186', 'C347222', 'C347256']);
  const c6186 = r2.parts[0];
  assert.equal(c6186.model, 'AMS1117-3.3');
  assert.equal(c6186.brand, 'AMS(美国模拟系统)');
  assert.equal(c6186.package, 'SOT-223');
  assert.equal(c6186.stock, 247682);
  assert.equal(c6186.priceCny, 1.2297);
  assert.equal(c6186.grade, '基础');
  assert.equal(c6186.datasheetUrl, 'https://atta.szlcsc.com/upload/public/pdf/source/20220812/C6186.pdf');
  assert.equal(c6186.productUrl, 'https://item.szlcsc.com/6186.html');
  assert.equal(c6186.description, trunc80(C6186_INTRO));
  assert.equal([...c6186.description].length, 80);
  assert.ok(c6186.description.endsWith('…'));
  assert.ok(!c6186.description.includes('<'));
  assert.equal(calls[1].body.keyword, 'AMS1117-3.3');
});

test('[offline] searchParts：查无此料 C99999999 / 精确缺货料 / 纯数字料号 / 参数校验', async () => {
  let calls = install({ domestic: (kw) => (kw === 'C99999999' ? domOk([], 0) : undefined) });
  let r = await searchParts({ query: 'C99999999' });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'szlcsc');
  assert.equal(r.exact, true);
  assert.equal(r.total, 0);
  assert.equal(r.returned, 0);
  assert.deepEqual(r.parts, []);
  assert.equal(r.currency, 'CNY');
  assert.equal(r.estimatedCny, false);
  assert.equal(calls.length, 1);

  // 精确料号缺货：仍返回该料并提示
  calls = install({ domestic: (kw) => (kw === 'C20652313' ? domOk([C20652313_DOM], 1) : undefined) });
  r = await searchParts({ query: 'c20652313' });
  assert.equal(r.ok, true);
  assert.equal(r.exact, true);
  assert.equal(r.parts.length, 1);
  assert.equal(r.parts[0].productCode, 'C20652313');
  assert.equal(r.parts[0].stock, 0);
  assert.ok(r.warnings.some((w) => /库存为 0/.test(w)));

  // 纯数字 8734 按料号（补 C 前缀）处理，而不是当关键词模糊搜索
  calls = install({ domestic: (kw) => (kw === 'C8734' ? domOk([C8734_DOM], 14) : undefined) });
  r = await searchParts({ query: '8734' });
  assert.equal(r.ok, true);
  assert.equal(r.exact, true);
  assert.equal(r.parts[0].productCode, 'C8734');
  assert.equal(calls[0].body.keyword, 'C8734');

  // 空查询不联网
  const empty = await searchParts({ query: '   ' });
  assert.equal(empty.ok, false);
  assert.equal(empty.error.code, 'INVALID_INPUT');
  assert.equal(calls.length, 1);

  // limit 越界自动收敛
  calls = install({ domestic: () => domOk(STM32_KEYWORD_RECORDS, 6) });
  r = await searchParts({ query: 'STM32F103C8T6', limit: 999 });
  assert.equal(r.limit, 20);
  assert.equal(calls[0].body.pageSize, 20);
});

/* ------------------------------------------------------------------ */
/* 离线：partDetail                                                     */
/* ------------------------------------------------------------------ */

test('[offline] partDetail：C8734 完整阶梯价/参数/封装/文档字段', async () => {
  const calls = install({
    domestic: (kw) => (kw === 'C8734' ? domOk([C1555661_DOM, C8734_DOM], 14) : undefined),
  });
  const r = await partDetail({ productCode: 'C8734' });

  assert.equal(r.ok, true);
  assert.equal(r.source, 'szlcsc');
  assert.equal(r.currency, 'CNY');
  assert.equal(r.estimatedCny, false);
  assert.equal(r.exchangeRate, undefined);
  assert.deepEqual(r.warnings, []);

  const p = r.part;
  assert.equal(p.productCode, 'C8734');
  assert.equal(p.model, 'STM32F103C8T6');
  assert.equal(p.brand, 'ST(意法半导体)');
  assert.equal(p.package, 'LQFP-48(7x7)');
  assert.equal(p.stock, 55333);
  assert.equal(p.minBuy, 1);
  assert.equal(p.productId, '9243');
  assert.equal(p.productName, 'STM32F103C8T6 中容量性能系列');
  assert.equal(p.productType, '单片机(MCU/MPU/SOC)');
  assert.equal(p.catalogName, '单片机(MCU/MPU/SOC)');
  assert.equal(p.smtLabel, 'SMT扩展库');
  assert.equal(p.grade, '扩展');
  assert.equal(p.stockStatus, 'yes');
  assert.equal(p.minPacketQty, 250);
  assert.equal(p.minPacketUnit, '托盘');
  assert.equal(p.lcedaProjectUrl, 'https://lceda.cn/editor#project_id=C8734');
  assert.equal(p.priceCny, 8.85);
  assert.equal(p.priceUsd, null);
  assert.equal(p.priceCnyEstimated, false);
  assert.deepEqual(p.priceTiers, [
    { minQty: 1, maxQty: 9, priceCny: 8.85, priceUsd: null },
    { minQty: 10, maxQty: 29, priceCny: 7.65, priceUsd: null },
    { minQty: 30, maxQty: 249, priceCny: 6.8, priceUsd: null },
    { minQty: 250, maxQty: 499, priceCny: 6.03, priceUsd: null },
    { minQty: 500, maxQty: 999, priceCny: 5.67, priceUsd: null },
    { minQty: 1000, maxQty: null, priceCny: 5.52, priceUsd: null },
  ]);
  assert.deepEqual(p.params, C8734_PARAMS);
  assert.equal(p.description, clean(C8734_INTRO));
  assert.equal(p.datasheetUrl, C8734_PDF);
  assert.equal(p.productUrl, 'https://item.szlcsc.com/9243.html');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.keyword, 'C8734');

  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
});

test('[offline] partDetail：C6186（基础库、长描述截断 500、参数）', async () => {
  const calls = install({ domestic: (kw) => (kw === 'C6186' ? domOk([C6186_DOM], 1) : undefined) });
  const r = await partDetail({ productCode: 6186 }); // 数字入参也接受
  assert.equal(r.ok, true);
  assert.equal(r.source, 'szlcsc');
  const p = r.part;
  assert.equal(p.productCode, 'C6186');
  assert.equal(p.model, 'AMS1117-3.3');
  assert.equal(p.grade, '基础');
  assert.equal(p.smtLabel, 'SMT基础库');
  assert.equal(p.priceCny, 1.2297);
  assert.equal(p.description, clean(C6186_INTRO)); // 详情保留完整描述（< 500）
  assert.ok([...p.description].length > 80);
  assert.deepEqual(p.params, C6186_PARAMS);
  assert.equal(p.priceTiers.length, 6);
  assert.equal(p.priceTiers[3].minQty, 100);
  assert.equal(p.priceTiers[3].maxQty, 499);
  assert.equal(p.priceTiers[3].priceCny, 0.6955);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.keyword, 'C6186');
});

test('[offline] partDetail：查无此料 / 非法入参 / 空入参（不发起多余请求）', async () => {
  const calls = install({ domestic: (kw) => (kw === 'C99999999' ? domOk([], 0) : undefined) });

  const nf = await partDetail({ productCode: 'C99999999' });
  assert.equal(nf.ok, false);
  assert.equal(nf.error.code, 'NOT_FOUND');
  assert.equal(nf.error.message, '未找到料号 C99999999');
  assert.deepEqual(nf.warnings, []);
  assert.equal(calls.length, 1);

  const bad1 = await partDetail({ productCode: 'XYZ123' });
  assert.equal(bad1.ok, false);
  assert.equal(bad1.error.code, 'INVALID_INPUT');
  const bad2 = await partDetail({});
  assert.equal(bad2.ok, false);
  assert.equal(bad2.error.code, 'INVALID_INPUT');
  const bad3 = await partDetail({ productCode: '   ' });
  assert.equal(bad3.ok, false);
  assert.equal(bad3.error.code, 'INVALID_INPUT');
  assert.equal(calls.length, 1, '非法入参不应联网');
});

/* ------------------------------------------------------------------ */
/* 离线：bomCost                                                        */
/* ------------------------------------------------------------------ */

test('[offline] bomCost：数量=100 命中 30~249 档；缺料不失败并列入 totals.missing', async () => {
  const calls = install({
    domestic: (kw) => {
      if (kw === 'C8734') return domOk([C8734_DOM], 14);
      if (kw === 'C99999999') return domOk([], 0);
      return undefined;
    },
  });
  const r = await bomCost({
    items: [
      { productCode: 'C8734', quantity: 100 },
      { productCode: 'C99999999', quantity: 1 },
    ],
  });

  assert.equal(r.ok, true);
  assert.equal(r.source, 'szlcsc');
  assert.equal(r.currency, 'CNY');
  assert.equal(r.estimatedCny, false);
  assert.equal(r.exchangeRate, undefined);
  assert.equal(r.lines.length, 2);

  const [l0, l1] = r.lines;
  assert.deepEqual(l0, {
    productCode: 'C8734',
    model: 'STM32F103C8T6',
    brand: 'ST(意法半导体)',
    package: 'LQFP-48(7x7)',
    grade: '扩展',
    quantity: 100,
    effectiveQty: 100,
    unitPrice: 6.8,
    extended: 680,
    stockOk: true,
    found: true,
    note: '',
    stock: 55333,
    minBuy: 1,
    occurrences: 1,
    source: 'szlcsc',
    currency: 'CNY',
    estimatedCny: false,
    priceTierMinQty: 30,
    priceTierMaxQty: 249,
    priceUsd: null,
    extendedUsd: null,
  });
  assert.equal(l1.productCode, 'C99999999');
  assert.equal(l1.found, false);
  assert.equal(l1.note, '未查到该料号');
  assert.equal(l1.unitPrice, null);
  assert.equal(l1.extended, 0);
  assert.equal(l1.effectiveQty, null);
  assert.equal(l1.stockOk, false);
  assert.equal(l1.occurrences, 1);
  assert.equal(l1.source, 'szlcsc'); // 记录“在哪一侧判定查无此料”，便于排查
  assert.equal(l1.estimatedCny, false);
  assert.equal(l1.currency, 'CNY');
  assert.equal(l1.priceTierMinQty, undefined);

  assert.deepEqual(r.totals, {
    totalCny: 680,
    basicCny: 0,
    extendedCny: 680,
    otherGradeCny: 0,
    lineCount: 2,
    foundCount: 1,
    shortageCount: 0,
    missing: ['C99999999'],
    missingCount: 1,
    totalRequestedQty: 101,
    totalEffectiveQty: 100,
  });
  assert.equal('totalUsd' in r.totals, false);
  assert.deepEqual(r.warnings, ['未找到料号 C99999999，未计入总价']);
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
});

test('[offline] bomCost：全部阶梯边界（1/9/10/29/30/100/249/250/500/1000/5000）', async () => {
  const calls = install({ domestic: (kw) => (kw === 'C8734' ? domOk([C8734_DOM], 14) : undefined) });
  const cases = [
    // [qty, unitPrice, extended, tierMin, tierMax]
    [1, 8.85, 8.85, 1, 9],
    [9, 8.85, 79.65, 1, 9],
    [10, 7.65, 76.5, 10, 29],
    [29, 7.65, 221.85, 10, 29],
    [30, 6.8, 204, 30, 249],
    [100, 6.8, 680, 30, 249],
    [249, 6.8, 1693.2, 30, 249],
    [250, 6.03, 1507.5, 250, 499],
    [500, 5.67, 2835, 500, 999],
    [999, 5.67, 5664.33, 500, 999],
    [1000, 5.52, 5520, 1000, null],
    [5000, 5.52, 27600, 1000, null],
  ];
  for (const [qty, unit, ext, tierMin, tierMax] of cases) {
    const r = await bomCost({ items: [{ productCode: 'C8734', quantity: qty }] });
    assert.equal(r.ok, true, `qty=${qty}`);
    const l = r.lines[0];
    assert.equal(l.found, true, `qty=${qty}`);
    assert.equal(l.quantity, qty);
    assert.equal(l.effectiveQty, qty);
    assert.equal(l.unitPrice, unit, `qty=${qty} unitPrice`);
    assert.equal(l.extended, ext, `qty=${qty} extended`);
    assert.equal(l.priceTierMinQty, tierMin, `qty=${qty} tierMin`);
    assert.equal(l.priceTierMaxQty, tierMax, `qty=${qty} tierMax`);
    assert.equal(l.stockOk, true);
    assert.equal(l.note, '');
    assert.equal(r.totals.totalCny, ext);
    assert.equal(r.totals.extendedCny, ext);
    assert.equal(r.totals.basicCny, 0);
    assert.equal(r.totals.shortageCount, 0);
    assert.equal(r.totals.foundCount, 1);
    assert.deepEqual(r.warnings, []);
  }
  assert.equal(calls.length, 1, '同一料号多次查询应命中缓存');
});

test('[offline] bomCost：基础库/扩展库分类汇总（C8734 + C6186，各 100 只）', async () => {
  const calls = install({
    domestic: (kw) => {
      if (kw === 'C8734') return domOk([C8734_DOM], 14);
      if (kw === 'C6186') return domOk([C6186_DOM], 1);
      return undefined;
    },
  });
  const r = await bomCost({
    items: [
      { productCode: 'C8734', quantity: 100 },
      { productCode: 'C6186', quantity: 100 },
    ],
  });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'szlcsc');
  assert.equal(r.estimatedCny, false);
  assert.equal(r.lines[0].extended, 680);
  assert.equal(r.lines[1].grade, '基础');
  assert.equal(r.lines[1].unitPrice, 0.6955);
  assert.equal(r.lines[1].extended, 69.55);
  assert.equal(r.lines[1].note, '');
  assert.deepEqual(r.totals, {
    totalCny: 749.55,
    basicCny: 69.55,
    extendedCny: 680,
    otherGradeCny: 0,
    lineCount: 2,
    foundCount: 2,
    shortageCount: 0,
    missing: [],
    missingCount: 0,
    totalRequestedQty: 200,
    totalEffectiveQty: 200,
  });
  assert.equal(calls.length, 2);
});

test('[offline] bomCost：起订量 minBuy、首档起订量、库存不足、重复料号合并', async () => {
  const calls = install({
    domestic: (kw) => {
      if (kw === 'C100001') return domOk([C100001_DOM], 1);
      if (kw === 'C100002') return domOk([C100002_DOM], 1);
      if (kw === 'C8734') return domOk([C8734_DOM], 14);
      return undefined;
    },
  });

  // minBuy=10，qty=5 → 按 10 只、进入 10~99 档（0.8）
  let r = await bomCost({ items: [{ productCode: 'C100001', quantity: 5 }] });
  let l = r.lines[0];
  assert.equal(r.ok, true);
  assert.equal(l.found, true);
  assert.equal(l.quantity, 5);
  assert.equal(l.effectiveQty, 10);
  assert.equal(l.unitPrice, 0.8);
  assert.equal(l.extended, 8);
  assert.equal(l.stockOk, true);
  assert.equal(l.priceTierMinQty, 10);
  assert.equal(l.priceTierMaxQty, 99);
  assert.ok(l.note.includes('起订量 minBuy=10'), `note=${l.note}`);
  assert.equal(r.totals.totalCny, 8);
  assert.equal(r.totals.totalRequestedQty, 5);
  assert.equal(r.totals.totalEffectiveQty, 10);
  assert.equal(r.totals.shortageCount, 0);

  // 库存 20 < 需求 100 → found 但 stockOk=false、shortageCount=1，仍计入总价并备注
  r = await bomCost({ items: [{ productCode: 'C100001', quantity: 100 }] });
  l = r.lines[0];
  assert.equal(l.found, true);
  assert.equal(l.effectiveQty, 100);
  assert.equal(l.unitPrice, 0.8);
  assert.equal(l.extended, 80);
  assert.equal(l.stockOk, false);
  assert.equal(l.stock, 20);
  assert.ok(l.note.includes('库存不足：库存 20 < 需求 100'), `note=${l.note}`);
  assert.equal(r.totals.shortageCount, 1);
  assert.equal(r.totals.totalCny, 80);
  assert.deepEqual(r.totals.missing, []);

  // 首档 minQty=10，qty=3 → effectiveQty 抬到 10，用首档 0.5
  r = await bomCost({ items: [{ productCode: 'C100002', quantity: 3 }] });
  l = r.lines[0];
  assert.equal(l.found, true);
  assert.equal(l.quantity, 3);
  assert.equal(l.effectiveQty, 10);
  assert.equal(l.unitPrice, 0.5);
  assert.equal(l.extended, 5);
  assert.equal(l.priceTierMinQty, 10);
  assert.ok(l.note.includes('首档起订量 10'), `note=${l.note}`);
  assert.equal(l.stockOk, true);

  // 重复料号合并：60 + 40 → 100 只，命中 30~249 档 6.8
  r = await bomCost({
    items: [
      { productCode: 'C8734', quantity: 60 },
      { productCode: 'C8734', quantity: 40 },
    ],
  });
  assert.equal(r.lines.length, 1);
  l = r.lines[0];
  assert.equal(l.quantity, 100);
  assert.equal(l.occurrences, 2);
  assert.equal(l.effectiveQty, 100);
  assert.equal(l.unitPrice, 6.8);
  assert.equal(l.extended, 680);
  assert.ok(l.note.includes('已合并重复料号 2 行'), `note=${l.note}`);
  assert.equal(r.totals.totalCny, 680);
  assert.equal(r.totals.totalRequestedQty, 100);
  assert.equal(r.totals.lineCount, 1);
  assert.equal(r.totals.foundCount, 1);

  assert.equal(calls.length, 3); // C100001（第二次走缓存）+ C100002 + C8734
});

test('[offline] bomCost：空 items / 非数组 / 非法料号 / 数量为 0 或负 / 有效+无效数量合并', async () => {
  // 空 items：不联网、不报错
  let calls = install({});
  let r = await bomCost({ items: [] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.lines, []);
  assert.equal(r.source, 'szlcsc');
  assert.equal(r.currency, 'CNY');
  assert.equal(r.estimatedCny, false);
  assert.deepEqual(r.totals, {
    totalCny: 0,
    basicCny: 0,
    extendedCny: 0,
    otherGradeCny: 0,
    lineCount: 0,
    foundCount: 0,
    shortageCount: 0,
    missing: [],
    missingCount: 0,
    totalRequestedQty: 0,
    totalEffectiveQty: 0,
  });
  assert.ok(r.warnings.some((w) => w.includes('items 为空')));
  assert.equal(calls.length, 0);

  // 省略 items 同样稳健
  r = await bomCost({});
  assert.equal(r.ok, true);
  assert.deepEqual(r.lines, []);
  assert.equal(calls.length, 0);

  // 非数组 items → INVALID_INPUT
  r = await bomCost({ items: 'C8734' });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'INVALID_INPUT');
  assert.equal(calls.length, 0);

  // 非法料号 / 无效数量：不联网，行标 found:false 并列入 missing
  r = await bomCost({
    items: [
      { productCode: '', quantity: 2 },
      { productCode: 'C8734', quantity: 0 },
      { productCode: 'ABC', quantity: 5 },
      { productCode: 'C100003', quantity: -3 },
    ],
  });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 0, '全部无效时不应联网');
  assert.equal(r.lines.length, 4);
  assert.equal(r.lines[0].productCode, '(空)');
  assert.equal(r.lines[0].found, false);
  assert.ok(r.lines[0].note.includes('缺少合法 LCSC 料号'));
  assert.equal(r.lines[1].productCode, 'C8734');
  assert.equal(r.lines[1].found, false);
  assert.equal(r.lines[1].quantity, 0);
  assert.equal(r.lines[1].note, '数量无效（需大于 0）');
  assert.equal(r.lines[2].productCode, 'ABC');
  assert.equal(r.lines[2].found, false);
  assert.equal(r.lines[3].productCode, 'C100003');
  assert.equal(r.lines[3].found, false);
  assert.equal(r.lines[3].note, '数量无效（需大于 0）');
  assert.deepEqual(r.totals.missing, ['(空)', 'C8734', 'ABC', 'C100003']);
  assert.equal(r.totals.missingCount, 4);
  assert.equal(r.totals.foundCount, 0);
  assert.equal(r.totals.totalCny, 0);
  assert.equal(r.totals.lineCount, 4);
  assert.equal(r.totals.totalRequestedQty, 0);

  // 同一料号既有有效行又有数量 0 的行：合并后按有效数量计价并备注忽略
  calls = install({ domestic: (kw) => (kw === 'C8734' ? domOk([C8734_DOM], 14) : undefined) });
  r = await bomCost({
    items: [
      { productCode: 'C8734', quantity: 50 },
      { productCode: 'C8734', quantity: 0 },
    ],
  });
  assert.equal(r.ok, true);
  assert.equal(r.lines.length, 1);
  const l = r.lines[0];
  assert.equal(l.found, true);
  assert.equal(l.quantity, 50);
  assert.equal(l.occurrences, 2);
  assert.equal(l.effectiveQty, 50);
  assert.equal(l.unitPrice, 6.8);
  assert.equal(l.extended, 340);
  assert.ok(l.note.includes('已忽略该料号的无效数量行'), `note=${l.note}`);
  assert.equal(r.totals.missingCount, 0);
  assert.equal(r.totals.totalCny, 340);
  assert.equal(calls.length, 1);
});

test('[offline] bomCost：国内 411 + 无降级 → UPSTREAM_UNAVAILABLE（保留逐行失败信息）', async () => {
  process.env.LCSC_NO_FALLBACK = '1';
  const calls = install({ domestic: () => DOM_411 });
  const r = await bomCost({ items: [{ productCode: 'C8734', quantity: 1 }] });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'UPSTREAM_UNAVAILABLE');
  assert.equal(r.source, 'szlcsc');
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].found, false);
  assert.equal(r.lines[0].note, '查询失败（RATE_LIMITED）');
  assert.equal(r.lines[0].source, 'szlcsc');
  assert.deepEqual(r.totals.missing, ['C8734']);
  assert.equal(r.totals.totalCny, 0);
  assert.equal(r.totals.foundCount, 0);
  assert.ok(r.warnings.some((w) => w.includes('411')));
  assert.equal(calls.length, 1);
});

test('[offline] bomCost：部分料号国内 411 → 仅失败项降级国际站，source=mixed + totalUsd', async () => {
  const calls = install({
    domestic: (kw) => (kw === 'C8734' ? domOk([C8734_DOM], 14) : DOM_411),
    intlDetail: (code) => (code === 'C6186' ? intlDetailOk(INTL_C6186) : undefined),
  });
  const r = await bomCost({
    items: [
      { productCode: 'C8734', quantity: 100 },
      { productCode: 'C6186', quantity: 100 },
    ],
  });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'mixed');
  assert.equal(r.currency, 'CNY');
  assert.equal(r.estimatedCny, true);
  assert.equal(r.exchangeRate, RATE);

  const [l0, l1] = r.lines;
  assert.equal(l0.source, 'szlcsc');
  assert.equal(l0.estimatedCny, false);
  assert.equal(l0.unitPrice, 6.8);
  assert.equal(l0.extended, 680);
  assert.equal(l0.priceUsd, null);
  assert.equal(l0.extendedUsd, null);

  assert.equal(l1.productCode, 'C6186');
  assert.equal(l1.source, 'lcsc-intl');
  assert.equal(l1.estimatedCny, true);
  assert.equal(l1.grade, '基础');
  assert.equal(l1.unitPrice, cny(0.1148)); // 100~499 档 0.1148 USD
  assert.equal(l1.unitPrice, 0.6957);
  assert.equal(l1.priceUsd, 0.1148);
  assert.equal(l1.extended, 69.57);
  assert.equal(l1.extendedUsd, 11.48);
  assert.equal(l1.stockOk, true);

  assert.equal(r.totals.totalCny, 749.57);
  assert.equal(r.totals.extendedCny, 680);
  assert.equal(r.totals.basicCny, 69.57);
  assert.equal(r.totals.otherGradeCny, 0);
  assert.equal(r.totals.totalUsd, 11.48);
  assert.equal(r.totals.foundCount, 2);
  assert.equal(r.totals.missingCount, 0);
  assert.ok(r.warnings.some((w) => w.includes('411') && w.includes('国际站')));
  assert.equal(calls.filter((c) => c.url === DOM).length, 2);
  assert.equal(calls.filter((c) => c.url.startsWith(INTL_DETAIL)).length, 1);
});

/* ------------------------------------------------------------------ */
/* 离线：411 降级 / 熔断 / 强制国际 / 汇率 / 缓存 / 重试 / 超时           */
/* ------------------------------------------------------------------ */

test('[offline] 411 降级：搜索/详情/BOM 自动改走国际站（USD 折 CNY 估算）、熔断期内不再打国内站', async () => {
  const calls = install({
    domestic: () => DOM_411,
    intlDetail: (code) => {
      if (code === 'C8734') return intlDetailOk(INTL_DETAIL_C8734);
      if (code === 'C99999999') return INTL_NOT_FOUND;
      return undefined;
    },
    intlList: (kw) => (kw === 'AMS1117-3.3' ? intlListOk([INTL_C6186, INTL_C347222, INTL_C347256, INTL_C9990001], 4) : undefined),
  });

  // 1) 搜索 C8734：国内 411 → 国际 detail（精确查询用 detail，避免国际站模糊结果）
  const s = await searchParts({ query: 'C8734', limit: 3 });
  assert.equal(s.ok, true);
  assert.equal(s.source, 'lcsc-intl');
  assert.equal(s.currency, 'CNY');
  assert.equal(s.estimatedCny, true);
  assert.equal(s.exchangeRate, RATE);
  assert.equal(s.exact, true);
  assert.equal(s.total, 1);
  assert.equal(s.returned, 1);
  assert.deepEqual(s.parts[0], {
    productCode: 'C8734',
    model: 'STM32F103C8T6',
    brand: 'ST',
    package: 'LQFP-48(7x7)',
    stock: 55128,
    minBuy: 1,
    priceCny: cny(1.4592), // 8.8428
    priceUsd: 1.4592,
    priceCnyEstimated: true,
    grade: '扩展', // EXPAND
    description: 'ARM Cortex-M3 32 Bit 72MHz LQFP-48(7x7) Microcontrollers RoHS',
    datasheetUrl: 'https://datasheet.lcsc.com/datasheet/pdf/ac66debd4c13334db1d28037926f8881.pdf?productCode=C8734',
    productUrl: 'https://www.lcsc.com/product-detail/C8734.html',
  });
  assert.equal(s.parts[0].priceCny, 8.8428);
  assert.ok(s.warnings.some((w) => w.includes('411')));
  assert.ok(s.warnings.some((w) => w.includes('国际站') && w.includes('估算')));
  assert.equal(getSourceStatus().domesticBlocked, true);
  assert.equal(getSourceStatus().domesticAvailable, false);
  assert.equal(calls.filter((c) => c.url === DOM).length, 1);
  assert.equal(calls.filter((c) => c.url.startsWith(INTL_DETAIL)).length, 1);

  // 2) 详情：熔断期内不再打国内站（直接国际 raw 缓存命中），仍带降级提示
  const d = await partDetail({ productCode: 'C8734' });
  assert.equal(d.ok, true);
  assert.equal(d.source, 'lcsc-intl');
  assert.equal(d.estimatedCny, true);
  assert.equal(d.exchangeRate, RATE);
  assert.ok(d.warnings.some((w) => w.includes('冷却')));
  const dp = d.part;
  assert.equal(dp.productCode, 'C8734');
  assert.equal(dp.productName, 'ST STM32F103C8T6');
  assert.equal(dp.catalogName, 'Microcontrollers');
  assert.equal(dp.productId, '9243');
  assert.equal(dp.smtLabel, 'EXPAND');
  assert.equal(dp.grade, '扩展');
  assert.equal(dp.stock, 55128);
  assert.equal(dp.minPacketQty, 250);
  assert.equal(dp.minPacketUnit, 'Tray');
  assert.equal(dp.stockStatus, 'Normal');
  assert.equal(dp.priceCny, 8.8428);
  assert.equal(dp.priceUsd, 1.4592);
  assert.equal(dp.priceCnyEstimated, true);
  assert.deepEqual(dp.priceTiers, [
    { minQty: 1, maxQty: 9, priceUsd: 1.4592, priceCny: cny(1.4592), priceCnyEstimated: true },
    { minQty: 10, maxQty: 29, priceUsd: 1.2614, priceCny: cny(1.2614), priceCnyEstimated: true },
    { minQty: 30, maxQty: 249, priceUsd: 1.1212, priceCny: cny(1.1212), priceCnyEstimated: true },
    { minQty: 250, maxQty: 499, priceUsd: 0.9943, priceCny: cny(0.9943), priceCnyEstimated: true },
    { minQty: 500, maxQty: 999, priceUsd: 0.9349, priceCny: cny(0.9349), priceCnyEstimated: true },
    { minQty: 1000, maxQty: null, priceUsd: 0.9102, priceCny: cny(0.9102), priceCnyEstimated: true },
  ]);
  assert.equal(dp.params['CPU内核'], 'ARM Cortex-M3');
  assert.equal(dp.params['工作温度'], '-40℃~+85℃');
  assert.equal(Object.keys(dp.params).length, 7);
  assert.equal(calls.filter((c) => c.url === DOM).length, 1, '熔断期内不应再请求国内站');

  // 3) BOM qty=100：1.1212 USD × 6.06 = 6.7945 CNY → 679.45
  const b = await bomCost({ items: [{ productCode: 'C8734', quantity: 100 }] });
  assert.equal(b.ok, true);
  assert.equal(b.source, 'lcsc-intl');
  assert.equal(b.estimatedCny, true);
  assert.equal(b.exchangeRate, RATE);
  assert.equal(b.lines[0].unitPrice, 6.7945);
  assert.equal(b.lines[0].extended, 679.45);
  assert.equal(b.lines[0].priceUsd, 1.1212);
  assert.equal(b.lines[0].extendedUsd, 112.12);
  assert.equal(b.lines[0].estimatedCny, true);
  assert.equal(b.lines[0].source, 'lcsc-intl');
  assert.equal(b.totals.totalCny, 679.45);
  assert.equal(b.totals.totalUsd, 112.12);
  assert.equal(b.totals.extendedCny, 679.45);
  assert.equal(b.totals.basicCny, 0);
  assert.equal(calls.filter((c) => c.url === DOM).length, 1);

  // 4) 关键词搜索降级到国际 query/list（中文关键词/型号关键词均走国际搜索）
  const k = await searchParts({ query: 'AMS1117-3.3', limit: 5 });
  assert.equal(k.ok, true);
  assert.equal(k.source, 'lcsc-intl');
  assert.equal(k.estimatedCny, true);
  assert.equal(k.total, 4);
  assert.equal(k.returned, 3);
  assert.equal(k.filteredOutOfStock, 1);
  assert.deepEqual(k.parts.map((p) => p.productCode), ['C6186', 'C347222', 'C347256']);
  const c6 = k.parts[0];
  assert.equal(c6.model, 'AMS1117-3.3');
  assert.equal(c6.brand, 'AMS');
  assert.equal(c6.package, 'SOT-223');
  assert.equal(c6.stock, 247000);
  assert.equal(c6.priceUsd, 0.2029);
  assert.equal(c6.priceCny, cny(0.2029));
  assert.equal(c6.priceCnyEstimated, true);
  assert.equal(c6.grade, '基础');
  assert.equal(c6.productUrl, 'https://www.lcsc.com/product-detail/C6186.html');
  assert.ok(k.warnings.some((w) => w.includes('411')));
  assert.equal(calls.filter((c) => c.url === DOM).length, 1);

  // 5) 国际站查无此料：searchParts 空列表 / partDetail NOT_FOUND
  const s2 = await searchParts({ query: 'C99999999' });
  assert.equal(s2.ok, true);
  assert.equal(s2.source, 'lcsc-intl');
  assert.equal(s2.estimatedCny, true);
  assert.equal(s2.total, 0);
  assert.equal(s2.exact, true);
  assert.deepEqual(s2.parts, []);
  const d2 = await partDetail({ productCode: 'C99999999' });
  assert.equal(d2.ok, false);
  assert.equal(d2.error.code, 'NOT_FOUND');
});

test('[offline] LCSC_FORCE_INTL=1 直接走国际站；LCSC_USD_CNY_RATE 可覆盖汇率', async () => {
  process.env.LCSC_FORCE_INTL = '1';
  let calls = install({
    domestic: () => {
      throw new Error('LCSC_FORCE_INTL=1 时不应请求国内站');
    },
    intlDetail: (code) => (code === 'C8734' ? intlDetailOk(INTL_DETAIL_C8734) : undefined),
  });
  let r = await partDetail({ productCode: 'C8734' });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'lcsc-intl');
  assert.equal(r.estimatedCny, true);
  assert.equal(r.part.priceCny, 8.8428);
  assert.equal(r.warnings.length, 0);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith(INTL_DETAIL));

  // 自定义汇率 7.0
  delete process.env.LCSC_FORCE_INTL;
  process.env.LCSC_USD_CNY_RATE = '7';
  _resetForTests();
  calls = install({
    domestic: () => DOM_411,
    intlDetail: () => intlDetailOk(INTL_DETAIL_C8734),
  });
  r = await partDetail({ productCode: 'C8734' });
  assert.equal(r.ok, true);
  assert.equal(r.exchangeRate, 7);
  assert.equal(r.part.priceCny, 10.2144); // 1.4592 × 7
  assert.equal(r.part.priceTiers[2].priceCny, 7.8484); // 1.1212 × 7
  assert.equal(r.part.priceCnyEstimated, true);
});

test('[offline] 缓存：详情/精确搜索共用原始缓存；_resetForTests 清空后重新请求', async () => {
  const calls = install({ domestic: (kw) => (kw === 'C8734' ? domOk([C8734_DOM], 14) : undefined) });
  await partDetail({ productCode: 'C8734' });
  await partDetail({ productCode: 'C8734' });
  await searchParts({ query: 'C8734' });
  assert.equal(calls.length, 1, '同料号应命中缓存');
  _resetForTests();
  await partDetail({ productCode: 'C8734' });
  assert.equal(calls.length, 2, 'reset 后应重新请求');
});

test('[offline] 重试：国内首次 HTTP 500，重试 1 次成功后正常返回', async () => {
  let n = 0;
  const calls = install({
    domestic: () => {
      n += 1;
      return n === 1 ? { status: 500, body: { code: 500, msg: 'temporary error' } } : domOk([C8734_DOM], 14);
    },
  });
  const r = await partDetail({ productCode: 'C8734' });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'szlcsc');
  assert.equal(r.part.priceCny, 8.85);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, DOM);
  assert.equal(calls[1].url, DOM);
});

test('[offline] 超时/网络错误：每源 8s 超时 + 重试 1 次，降级与关闭降级行为正确', async () => {
  // 国内、国际都超时（stub 立即抛 TimeoutError，不真等 8s）
  let calls = install({
    domestic: () => {
      throw timeoutError();
    },
    intlDetail: () => {
      throw timeoutError();
    },
  });
  let r = await partDetail({ productCode: 'C8734' });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'TIMEOUT');
  assert.match(r.error.message, /超时/);
  assert.deepEqual(
    calls.map((c) => (c.url === DOM ? 'dom' : 'intl')),
    ['dom', 'dom', 'intl', 'intl'],
    '国内 1+1 次重试，国际 1+1 次重试',
  );

  // LCSC_NO_FALLBACK=1：只重试国内 2 次，不触碰国际站
  _resetForTests();
  process.env.LCSC_NO_FALLBACK = '1';
  calls = install({
    domestic: () => {
      throw timeoutError();
    },
    intlDetail: () => {
      throw new Error('不应降级国际站');
    },
  });
  r = await partDetail({ productCode: 'C8734' });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'TIMEOUT');
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.url === DOM));

  // 网络错误（非超时）→ NETWORK，且同样重试 1 次
  _resetForTests();
  delete process.env.LCSC_NO_FALLBACK;
  calls = install({
    domestic: () => {
      throw new TypeError('fetch failed');
    },
    intlDetail: () => {
      throw new TypeError('fetch failed');
    },
  });
  r = await partDetail({ productCode: 'C8734' });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'NETWORK');
  assert.match(r.error.message, /网络请求失败/);
  assert.equal(calls.length, 4);
});

/* ------------------------------------------------------------------ */
/* 离线：searchAlternatives                                             */
/* ------------------------------------------------------------------ */

test('[offline] searchAlternatives：同型号/同封装/库存排序，排除自身、开发板、缺货料', async () => {
  const calls = install({
    domestic: (kw) => {
      if (kw === 'C8734') return domOk([C1555661_DOM, C8734_DOM], 14);
      if (kw === 'STM32F103C8T6') return domOk(STM32_KEYWORD_RECORDS, 6);
      return undefined;
    },
  });
  const r = await searchAlternatives({ productCode: 'C8734', limit: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.productCode, 'C8734');
  assert.equal(r.source, 'szlcsc');
  assert.equal(r.currency, 'CNY');
  assert.equal(r.estimatedCny, false);
  assert.equal(r.exchangeRate, undefined);
  assert.deepEqual(r.base, {
    productCode: 'C8734',
    model: 'STM32F103C8T6',
    brand: 'ST(意法半导体)',
    package: 'LQFP-48(7x7)',
    stock: 55333,
    minBuy: 1,
    priceCny: 8.85,
    priceUsd: null,
    priceCnyEstimated: false,
    grade: '扩展',
    description: clean(C8734_INTRO),
    datasheetUrl: C8734_PDF,
    productUrl: 'https://item.szlcsc.com/9243.html',
    source: 'szlcsc',
  });

  const codes = r.alternatives.map((a) => a.productCode);
  assert.deepEqual(codes, ['C2969777', 'C129291', 'C3151837']);
  assert.ok(!codes.includes('C8734'), '排除自身');
  assert.ok(!codes.includes('C22396880'), '排除开发板/封装为 - 的候选');
  assert.ok(!codes.includes('C20652313'), '排除缺货候选');

  const [a0, a1, a2] = r.alternatives;
  assert.equal(a0.sameModel, true); // STM32F103C8T6TR 以 STM32F103C8T6 开头
  assert.equal(a0.samePackage, true);
  assert.equal(a0.source, 'szlcsc');
  assert.equal(a0.priceCny, 15.2);
  assert.equal(a0.stock, 4);

  assert.equal(a1.sameModel, false);
  assert.equal(a1.samePackage, true);
  assert.equal(a1.source, 'szlcsc');
  assert.equal(a1.priceCny, 6.2);

  assert.equal(a2.sameModel, false);
  assert.equal(a2.samePackage, true);
  assert.equal(a2.source, 'szlcsc');

  assert.deepEqual(r.warnings, []);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, DOM);
  assert.equal(calls[0].body.keyword, 'C8734');
  assert.equal(calls[1].url, DOM);
  assert.equal(calls[1].body.keyword, 'STM32F103C8T6');
  assert.equal(calls[1].body.pageSize, 20);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
});

test('[offline] searchAlternatives：411 降级国际（detail.alternatePartList + query/list 合并去重）', async () => {
  const calls = install({
    domestic: () => DOM_411,
    intlDetail: (code) => (code === 'C8734' ? intlDetailOk(INTL_DETAIL_C8734) : undefined),
    intlList: (kw) =>
      kw === 'STM32F103C8T6'
        ? intlListOk(
            [INTL_DETAIL_C8734, INTL_ALT_C2969777, INTL_ALT_C129291, INTL_ALT_C22396880, INTL_ALT_C3151837],
            20,
          )
        : undefined,
  });
  const r = await searchAlternatives({ productCode: 'C8734', limit: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'lcsc-intl');
  assert.equal(r.currency, 'CNY');
  assert.equal(r.estimatedCny, true);
  assert.equal(r.exchangeRate, RATE);
  assert.equal(r.base.productCode, 'C8734');
  assert.equal(r.base.source, 'lcsc-intl');
  assert.equal(r.base.priceUsd, 1.4592);
  assert.equal(r.base.priceCny, 8.8428);
  assert.equal(r.base.priceCnyEstimated, true);
  assert.equal(r.base.description, 'ARM Cortex-M3 32 Bit 72MHz LQFP-48(7x7) Microcontrollers RoHS');

  const codes = r.alternatives.map((a) => a.productCode);
  assert.deepEqual(codes, ['C2969777', 'C129291', 'C3151837']);
  assert.ok(!codes.includes('C22396880'), '国际站开发板（封装 -）也应被排除');
  const [a0, a1, a2] = r.alternatives;
  assert.equal(a0.sameModel, true);
  assert.equal(a0.samePackage, true);
  assert.equal(a0.source, 'lcsc-intl');
  assert.equal(a0.priceUsd, 2.0626);
  assert.equal(a0.priceCny, cny(2.0626));
  assert.equal(a0.priceCnyEstimated, true);
  assert.equal(a0.grade, '扩展');
  assert.equal(a1.sameModel, false);
  assert.equal(a1.priceUsd, 0.8123);
  assert.equal(a1.priceCny, cny(0.8123));
  assert.equal(a2.productCode, 'C3151837');
  assert.ok(r.warnings.some((w) => w.includes('411')));
  assert.ok(calls.some((c) => c.url === INTL_LIST && c.body.keyword === 'STM32F103C8T6'));
});

test('[offline] searchAlternatives：非法料号 / 查无此料', async () => {
  const calls = install({ domestic: (kw) => (kw === 'C99999999' ? domOk([], 0) : undefined) });

  const nf = await searchAlternatives({ productCode: 'C99999999' });
  assert.equal(nf.ok, false);
  assert.equal(nf.error.code, 'NOT_FOUND');
  assert.equal(calls.length, 1);

  const bad = await searchAlternatives({ productCode: 'NOPE' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'INVALID_INPUT');
  const bad2 = await searchAlternatives({});
  assert.equal(bad2.ok, false);
  assert.equal(bad2.error.code, 'INVALID_INPUT');
  assert.equal(calls.length, 1);
});

/* ------------------------------------------------------------------ */
/* 线上用例（少量；LCSC_SKIP_LIVE=1 可跳过）                             */
/* ------------------------------------------------------------------ */

test('[live] searchParts：C8734 精确搜索（字段/价格/来源分支）', { skip: SKIP_LIVE }, async () => {
  const r = await searchParts({ query: 'C8734', limit: 3 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.exact, true);
  assert.equal(r.total, 1);
  assert.equal(r.returned, 1);
  assert.equal(r.parts.length, 1);
  assert.equal(r.currency, 'CNY');
  assert.ok(['szlcsc', 'lcsc-intl'].includes(r.source), `source=${r.source}`);

  const p = r.parts[0];
  assert.equal(p.productCode, 'C8734');
  assert.equal(p.model, 'STM32F103C8T6');
  assert.match(p.brand, /ST/i);
  assert.equal(p.package, 'LQFP-48(7x7)');
  assert.ok(p.stock > 1000, `stock=${p.stock}`);
  assert.equal(p.minBuy, 1);
  assert.ok(['基础', '扩展'].includes(p.grade), `grade=${p.grade}`);
  assert.ok(p.description.length > 0 && [...p.description].length <= 80);
  assert.match(p.datasheetUrl, /^https:\/\//);
  assert.match(p.productUrl, /^https:\/\//);

  if (r.source === 'szlcsc') {
    assert.equal(r.estimatedCny, false);
    assert.equal(p.priceCny, 8.85);
    assert.equal(p.priceUsd, null);
    assert.equal(p.grade, '扩展');
  } else {
    assert.equal(r.estimatedCny, true);
    assert.equal(r.exchangeRate, RATE);
    assert.equal(p.priceUsd, 1.4592);
    assert.equal(p.priceCny, 8.8428);
    assert.equal(p.priceCnyEstimated, true);
    assert.equal(p.grade, '扩展');
    assert.ok(r.warnings.some((w) => w.includes('411') || w.includes('冷却')));
  }
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
});

test('[live] partDetail：C8734 阶梯价/参数/文档；数量=100 命中 30~249 档', { skip: SKIP_LIVE }, async () => {
  const r = await partDetail({ productCode: 'C8734' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.currency, 'CNY');
  assert.ok(['szlcsc', 'lcsc-intl'].includes(r.source));
  const p = r.part;
  assert.equal(p.productCode, 'C8734');
  assert.equal(p.model, 'STM32F103C8T6');
  assert.equal(p.package, 'LQFP-48(7x7)');
  assert.ok(p.stock > 1000, `stock=${p.stock}`);
  assert.ok(Array.isArray(p.priceTiers) && p.priceTiers.length >= 5, `tiers=${p.priceTiers?.length}`);
  for (let i = 1; i < p.priceTiers.length; i++) {
    assert.ok(p.priceTiers[i].minQty > p.priceTiers[i - 1].minQty, '阶梯 minQty 应递增');
    assert.ok(p.priceTiers[i].priceCny < p.priceTiers[i - 1].priceCny, '阶梯价应递减');
  }
  const t30 = p.priceTiers.find((t) => t.minQty === 30);
  assert.ok(t30, '应存在 minQty=30 档');
  assert.equal(t30.maxQty, 249);
  assert.ok(p.params && Object.keys(p.params).length >= 5, `params=${JSON.stringify(p.params)}`);
  assert.ok(Object.keys(p.params).some((k) => /CPU/.test(k)), '应含 CPU 参数');
  assert.match(p.datasheetUrl, /^https:\/\//);
  assert.match(p.productUrl, /^https:\/\//);
  assert.ok(p.description.length > 0);

  const t1 = p.priceTiers[0];
  assert.equal(t1.minQty, 1);
  if (r.source === 'szlcsc') {
    assert.equal(r.estimatedCny, false);
    assert.equal(t1.priceCny, 8.85);
    assert.equal(t30.priceCny, 6.8);
    assert.equal(t30.priceUsd, null);
    assert.equal(p.priceCny, 8.85);
  } else {
    assert.equal(r.estimatedCny, true);
    assert.equal(r.exchangeRate, RATE);
    assert.equal(t1.priceUsd, 1.4592);
    assert.equal(t1.priceCny, 8.8428);
    assert.equal(t30.priceUsd, 1.1212);
    assert.equal(t30.priceCny, 6.7945);
    assert.equal(t30.priceCnyEstimated, true);
    assert.equal(p.priceCny, 8.8428);
    assert.equal(p.priceUsd, 1.4592);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
});

test('[live] bomCost：C8734 数量=100 + C99999999 缺料；阶梯价与缺料并列', { skip: SKIP_LIVE }, async () => {
  const r = await bomCost({
    items: [
      { productCode: 'C8734', quantity: 100 },
      { productCode: 'C99999999', quantity: 1 },
    ],
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.currency, 'CNY');
  assert.equal(r.lines.length, 2);

  const [l0, l1] = r.lines;
  assert.equal(l0.found, true);
  assert.equal(l0.productCode, 'C8734');
  assert.equal(l0.quantity, 100);
  assert.equal(l0.effectiveQty, 100);
  assert.equal(l0.priceTierMinQty, 30);
  assert.equal(l0.priceTierMaxQty, 249);
  assert.equal(l0.stockOk, true);
  assert.ok(['szlcsc', 'lcsc-intl'].includes(l0.source));

  if (l0.source === 'szlcsc') {
    assert.equal(r.source, 'szlcsc');
    assert.equal(r.estimatedCny, false);
    assert.equal(l0.unitPrice, 6.8);
    assert.equal(l0.extended, 680);
    assert.equal(l0.priceUsd, null);
    assert.equal(r.totals.totalCny, 680);
    assert.equal(r.totals.extendedCny, 680);
  } else {
    assert.equal(r.source, 'lcsc-intl');
    assert.equal(r.estimatedCny, true);
    assert.equal(r.exchangeRate, RATE);
    assert.equal(l0.unitPrice, 6.7945);
    assert.equal(l0.extended, 679.45);
    assert.equal(l0.priceUsd, 1.1212);
    assert.equal(l0.extendedUsd, 112.12);
    assert.equal(l0.estimatedCny, true);
    assert.equal(r.totals.totalCny, 679.45);
    assert.equal(r.totals.extendedCny, 679.45);
    assert.equal(r.totals.totalUsd, 112.12);
  }

  assert.equal(l1.productCode, 'C99999999');
  assert.equal(l1.found, false);
  assert.equal(l1.extended, 0);
  assert.equal(l1.stockOk, false);
  assert.ok(/未查到/.test(l1.note), `note=${l1.note}`);
  assert.deepEqual(r.totals.missing, ['C99999999']);
  assert.equal(r.totals.missingCount, 1);
  assert.equal(r.totals.foundCount, 1);
  assert.equal(r.totals.shortageCount, 0);
  assert.equal(r.totals.lineCount, 2);
  assert.equal(r.totals.totalCny, l0.extended);
  assert.equal(r.totals.basicCny + r.totals.extendedCny + r.totals.otherGradeCny, r.totals.totalCny);
  assert.ok(r.warnings.some((w) => w.includes('C99999999')));
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
});

test('[live] searchParts：AMS1117-3.3 关键词（基础库、库存过滤、价格）', { skip: SKIP_LIVE }, async () => {
  const r = await searchParts({ query: 'AMS1117-3.3', limit: 5 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(['szlcsc', 'lcsc-intl'].includes(r.source));
  assert.ok(r.returned >= 1, `returned=${r.returned}`);
  assert.ok(r.total >= r.returned, `total=${r.total}`);
  for (const p of r.parts) {
    assert.match(p.productCode, /^C\d+$/);
    assert.ok(p.stock > 0, `${p.productCode} 缺货不应出现在 inStockOnly 结果`);
    assert.ok(p.priceCny > 0);
    assert.ok([...p.description].length <= 80);
    assert.match(p.productUrl, /^https:\/\//);
  }
  const c6186 = r.parts.find((p) => p.productCode === 'C6186');
  assert.ok(c6186, `结果应含 C6186，实际: ${r.parts.map((p) => p.productCode)}`);
  assert.equal(c6186.model, 'AMS1117-3.3');
  assert.equal(c6186.package, 'SOT-223');
  assert.ok(c6186.stock > 1000, `stock=${c6186.stock}`);
  assert.equal(c6186.grade, '基础');
  if (r.source === 'szlcsc') {
    assert.equal(r.estimatedCny, false);
    assert.equal(c6186.priceCny, 1.2297);
    assert.equal(c6186.priceUsd, null);
  } else {
    assert.equal(r.estimatedCny, true);
    assert.equal(r.exchangeRate, RATE);
    assert.ok(c6186.priceUsd > 0, `priceUsd=${c6186.priceUsd}`);
    assert.equal(c6186.priceCny, cny(c6186.priceUsd));
    assert.equal(c6186.priceCnyEstimated, true);
    assert.ok(c6186.priceCny > 0.5 && c6186.priceCny < 3, `priceCny=${c6186.priceCny}`);
  }
});

test('[live] searchParts：中文关键词「STM32 单片机」返回有库存结果', { skip: SKIP_LIVE }, async () => {
  const r = await searchParts({ query: 'STM32 单片机', limit: 3 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(['szlcsc', 'lcsc-intl'].includes(r.source));
  assert.ok(r.total > 0, `total=${r.total}`);
  assert.ok(r.returned >= 1);
  assert.ok(r.parts.length === r.returned);
  for (const p of r.parts) {
    assert.match(p.productCode, /^C\d+$/);
    assert.ok(p.stock > 0);
    assert.ok(p.priceCny > 0);
    assert.match(p.model, /STM32/i);
  }
  assert.ok(r.parts.some((p) => p.productCode === 'C8734'), `应含 C8734，实际: ${r.parts.map((p) => p.productCode)}`);
});

test('[live] 查无此料 C99999999：searchParts 空列表 + partDetail NOT_FOUND', { skip: SKIP_LIVE }, async () => {
  const s = await searchParts({ query: 'C99999999' });
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.equal(s.exact, true);
  assert.equal(s.total, 0);
  assert.equal(s.returned, 0);
  assert.deepEqual(s.parts, []);
  assert.ok(['szlcsc', 'lcsc-intl'].includes(s.source));

  const d = await partDetail({ productCode: 'C99999999' });
  assert.equal(d.ok, false, JSON.stringify(d));
  assert.equal(d.error.code, 'NOT_FOUND');
  assert.match(d.error.message, /未找到料号 C99999999/);
});

test('[live] searchAlternatives：C8734 替代料（排除自身、有库存、非开发板）', { skip: SKIP_LIVE }, async () => {
  const r = await searchAlternatives({ productCode: 'C8734', limit: 5 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.productCode, 'C8734');
  assert.equal(r.base.productCode, 'C8734');
  assert.equal(r.base.model, 'STM32F103C8T6');
  assert.ok(['szlcsc', 'lcsc-intl'].includes(r.source));
  assert.ok(Array.isArray(r.alternatives));
  assert.ok(r.alternatives.length >= 1, '应至少找到 1 个可替代料');
  for (const a of r.alternatives) {
    assert.match(a.productCode, /^C\d+$/);
    assert.notEqual(a.productCode, 'C8734');
    assert.ok(a.stock > 0, `${a.productCode} 缺货`);
    assert.ok(a.package && a.package !== '-', `${a.productCode} 封装异常: ${a.package}`);
    assert.ok(a.priceCny > 0);
    assert.equal(typeof a.sameModel, 'boolean');
    assert.equal(typeof a.samePackage, 'boolean');
    assert.ok(['szlcsc', 'lcsc-intl'].includes(a.source));
  }
  // 第一个候选优先同型号/同封装
  assert.ok(
    r.alternatives[0].sameModel || r.alternatives[0].samePackage,
    `首个候选应同型号或同封装: ${JSON.stringify(r.alternatives[0])}`,
  );
});
