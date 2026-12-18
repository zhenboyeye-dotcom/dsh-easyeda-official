/**
 * lcsc.mjs — 立创商城（LCSC）公开接口查询模块（无 API Key，Node 20+ 内置 fetch，零依赖）
 *
 * 数据源（按优先级）：
 *   1) 国内站（CNY，主用）：POST https://so.szlcsc.com/query/product
 *      —— 游客搜索有频率/风控限额：超限后返回 HTTP 200 + {"code":411,"msg":"强制用户登录！！！"}。
 *         触发后模块进入冷却期（默认 120s，LCSC_DOMESTIC_COOLDOWN_MS 可调），期间自动跳过国内源。
 *   2) 国际站（USD，后备）：https://wmsc.lcsc.com/ftps/wm/product/detail（按料号精确查）
 *      与 /ftps/wm/product/query/list（关键词搜索）。
 *      —— 国际站只返回 USD；降级时按 LCSC 国内/国际实际价差（约 6.05~6.07）折算为 CNY 估算值：
 *         priceCny = priceUsd × LCSC_USD_CNY_RATE（默认 6.06，可用同名环境变量覆盖）。
 *         此时返回中 estimatedCny=true / priceCnyEstimated=true，并给出 warnings 与 priceUsd。
 *
 * 统一约定：
 *   - 所有价格字段 priceCny / unitPrice / extended / totals.*Cny 一律是 CNY（国内站真实价，或国际站 USD 的估算值）。
 *   - source = 'szlcsc'（国内真实 CNY）| 'lcsc-intl'（国际站 USD 折算）| 'mixed'（BOM 批量中两者混用）；
 *     estimatedCny 标识是否含估算价；priceUsd 仅国际站数据存在。
 *   - 所有导出函数返回可 JSON 序列化对象；网络/上游失败返回 {ok:false, error:{code,message}}，不抛异常；
 *     “查无此料”在 partDetail/searchAlternatives 返回 error.code='NOT_FOUND'，在 searchParts 返回空列表，
 *     在 bomCost 中为 found:false 的行（不视为整体失败）。
 *   - 单次请求超时 8s，失败重试 1 次（411 为确定性限额，不浪费重试）。
 *   - 额外环境变量：LCSC_FORCE_INTL=1 强制国际站；LCSC_NO_FALLBACK=1 禁用降级（国内失败即报错）；
 *     LCSC_DOMESTIC_COOLDOWN_MS 冷却毫秒数。
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const DOMESTIC_URL = 'https://so.szlcsc.com/query/product';
const INTL_BASE = 'https://wmsc.lcsc.com/ftps/wm';
const INTL_DETAIL_URL = `${INTL_BASE}/product/detail`;
const INTL_SEARCH_URL = `${INTL_BASE}/product/query/list`;
const ITEM_URL = 'https://item.szlcsc.com';
const ATTA_URL = 'https://atta.szlcsc.com';
const LCSC_PRODUCT_URL = 'https://www.lcsc.com/product-detail';

const TIMEOUT_MS = 8000;
const RETRIES = 1;
const RETRY_DELAY_MS = 350;
const DEFAULT_DOMESTIC_COOLDOWN_MS = 120_000;
const SOFT_BLOCK_MS = 30_000;
const DEFAULT_USD_CNY_RATE = 6.06;
const SEARCH_CACHE_TTL_MS = 90_000;
const DETAIL_CACHE_TTL_MS = 300_000;

const DOMESTIC_HEADERS = {
  'User-Agent': UA,
  'Content-Type': 'application/json',
  Origin: 'https://so.szlcsc.com',
  Referer: 'https://so.szlcsc.com/global.html',
};

const INTL_HEADERS = {
  'User-Agent': UA,
  Accept: 'application/json, text/plain, */*',
  'Content-Type': 'application/json;charset=UTF-8',
  Origin: 'https://www.lcsc.com',
  Referer: 'https://www.lcsc.com/',
};

/* ------------------------------------------------------------------ */
/* 配置与内部状态                                                       */
/* ------------------------------------------------------------------ */

function forceIntl() {
  return process.env.LCSC_FORCE_INTL === '1';
}

function fallbackEnabled() {
  return process.env.LCSC_NO_FALLBACK !== '1';
}

function domesticCooldownMs() {
  const n = Number(process.env.LCSC_DOMESTIC_COOLDOWN_MS);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_DOMESTIC_COOLDOWN_MS;
}

function usdCnyRate() {
  const n = Number(process.env.LCSC_USD_CNY_RATE);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_USD_CNY_RATE;
}

const state = {
  domesticBlockedUntil: 0,
  domesticLastError: null,
  cache: new Map(),
};

function domesticAllowed() {
  return !forceIntl() && Date.now() >= state.domesticBlockedUntil;
}

function markDomesticBlocked(error) {
  state.domesticBlockedUntil = Date.now() + domesticCooldownMs();
  state.domesticLastError = error || null;
}

function markDomesticSoftBlocked(error) {
  state.domesticBlockedUntil = Date.now() + Math.min(SOFT_BLOCK_MS, domesticCooldownMs());
  state.domesticLastError = error || null;
}

function pickSource() {
  return domesticAllowed() ? 'szlcsc' : 'lcsc-intl';
}

function cacheGet(key) {
  const entry = state.cache.get(key);
  if (!entry) return null;
  if (entry.exp <= Date.now()) {
    state.cache.delete(key);
    return null;
  }
  return entry.val;
}

function cacheSet(key, val, ttlMs) {
  state.cache.set(key, { val, exp: Date.now() + ttlMs });
  if (state.cache.size > 200) {
    const now = Date.now();
    for (const [k, v] of state.cache) if (v.exp <= now) state.cache.delete(k);
    while (state.cache.size > 200) state.cache.delete(state.cache.keys().next().value);
  }
}

function alreadyDegradedWarning() {
  return (
    `立创商城国内接口处于限流冷却期(code 411 游客限额)，本次使用国际站(lcsc.com) USD 价格，` +
    `按 1 USD≈${usdCnyRate()} CNY 估算（estimatedCny=true，仅供参考）`
  );
}

function fallbackWarning(reason) {
  const head =
    reason === 'rate_limited'
      ? '立创商城国内接口触发游客搜索限额(code 411 强制用户登录)'
      : '立创商城国内接口不可用';
  return (
    `${head}，已降级为国际站(lcsc.com) USD 价格，` +
    `按 1 USD≈${usdCnyRate()} CNY 估算（estimatedCny=true，仅供参考）`
  );
}

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function round(n, digits = 2) {
  const x = Number(n);
  if (!Number.isFinite(x)) return null;
  const f = 10 ** digits;
  return Math.round((x + Number.EPSILON) * f) / f;
}

function clampInt(v, min, max, def) {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function stripHtml(input) {
  return String(input ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(s, max) {
  const chars = [...String(s ?? '')];
  if (chars.length <= max) return chars.join('');
  return chars.slice(0, Math.max(0, max - 1)).join('') + '…';
}

function normalizeCode(raw) {
  let c = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (/^\d{2,}$/.test(c)) c = `C${c}`;
  return c;
}

function isLcscCode(s) {
  return /^C\d{1,}$/.test(String(s ?? '').trim().toUpperCase());
}

function gradeFromSmt(label) {
  const s = String(label ?? '');
  if (/基础|BASE/i.test(s)) return '基础';
  if (/扩展|EXPAND/i.test(s)) return '扩展';
  return '未知';
}

function isSameModel(a, b) {
  const x = String(a ?? '')
    .toUpperCase()
    .replace(/\s+/g, '');
  const y = String(b ?? '')
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!x || !y) return false;
  return x === y || x.startsWith(y) || y.startsWith(x);
}

function pageSizeFor(limit, inStockOnly) {
  // 国内接口 pageSize>=30 会返回空列表，上限锁 20；多取一些以抵消库存过滤。
  return Math.min(20, Math.max(10, inStockOnly ? limit * 2 : limit));
}

/* ------------------------------------------------------------------ */
/* HTTP 传输：8s 超时 + 1 次重试，永不抛异常                            */
/* ------------------------------------------------------------------ */

async function httpJson(url, { method = 'GET', headers, body } = {}) {
  const doFetch = globalThis.fetch;
  if (typeof doFetch !== 'function') {
    return { ok: false, error: { code: 'NO_FETCH', message: '当前 Node 环境不支持 fetch（需要 Node 20+）' } };
  }
  let lastError = { code: 'NETWORK', message: `请求失败: ${url}` };
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      const init = { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) };
      if (body !== undefined) init.body = body;
      const res = await doFetch(url, init);
      const text = await res.text();
      let json;
      try {
        json = text ? JSON.parse(text) : undefined;
      } catch {
        json = undefined;
      }
      if (res.ok && json !== undefined) return { ok: true, status: res.status, json };
      if (res.ok && json === undefined) {
        lastError = {
          code: 'BAD_RESPONSE',
          message: `上游返回非 JSON 响应（HTTP ${res.status}，可能是风控/限流页面）`,
        };
      } else {
        lastError = {
          code: res.status >= 500 ? 'UPSTREAM_5XX' : 'UPSTREAM_HTTP',
          message: `上游返回 HTTP ${res.status}`,
          status: res.status,
        };
        // 4xx 是确定性错误，不重试。
        if (res.status >= 400 && res.status < 500) return { ok: false, error: lastError };
      }
    } catch (e) {
      const isTimeout =
        e?.name === 'TimeoutError' ||
        e?.name === 'AbortError' ||
        /timeout|aborted|timed out/i.test(String(e?.message ?? ''));
      lastError = {
        code: isTimeout ? 'TIMEOUT' : 'NETWORK',
        message: isTimeout
          ? `请求超时（>${TIMEOUT_MS}ms）：${url}`
          : `网络请求失败：${e?.message || e}（${url}）`,
      };
    }
    if (attempt < RETRIES) await sleep(RETRY_DELAY_MS);
  }
  return { ok: false, error: lastError };
}

/* ------------------------------------------------------------------ */
/* 国内站（CNY）原始请求                                                */
/* ------------------------------------------------------------------ */

/**
 * @returns {Promise<{status:'ok', records:any[], total:number}
 *   | {status:'rate_limited', error:{code:string,message:string}}
 *   | {status:'error', error:{code:string,message:string}}>}
 */
async function domesticRawSearch(keyword, { page = 1, pageSize = 10 } = {}) {
  const cacheKey = `dom|q|${keyword}|${page}|${pageSize}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const res = await httpJson(DOMESTIC_URL, {
    method: 'POST',
    headers: DOMESTIC_HEADERS,
    body: JSON.stringify({
      currentPage: page,
      pageSize,
      keyword,
      sortNumber: 0,
      spotFilter: 1,
      discountFilter: 1,
      hasDataFile: false,
    }),
  });
  if (!res.ok) return { status: 'error', error: res.error };

  const j = res.json;
  if (j?.code === 411 || /强制用户登录/.test(String(j?.msg ?? ''))) {
    return {
      status: 'rate_limited',
      error: {
        code: 'RATE_LIMITED',
        message: '立创商城国内接口触发游客搜索限额（code 411 强制用户登录）',
      },
    };
  }
  if (j?.code !== 200 || j?.ok === false) {
    return {
      status: 'error',
      error: {
        code: 'UPSTREAM_ERROR',
        message: `国内接口返回 code=${j?.code ?? '?'} ${j?.msg ?? ''}`.trim(),
      },
    };
  }

  const records = Array.isArray(j?.result?.searchResult?.productRecordList)
    ? j.result.searchResult.productRecordList
    : [];
  const total = num(j?.result?.totalCount) ?? records.length;
  const out = { status: 'ok', records, total };
  cacheSet(cacheKey, out, SEARCH_CACHE_TTL_MS);
  return out;
}

/* ------------------------------------------------------------------ */
/* 国际站（USD）原始请求                                                */
/* ------------------------------------------------------------------ */

async function intlRawDetail(code) {
  const cacheKey = `intl|raw|${code}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const res = await httpJson(`${INTL_DETAIL_URL}?productCode=${encodeURIComponent(code)}`, {
    headers: INTL_HEADERS,
  });
  if (!res.ok) return { status: 'error', error: res.error };

  const j = res.json;
  if (j?.code === 200 && j?.result && j.result.productCode) {
    const out = { status: 'ok', result: j.result };
    cacheSet(cacheKey, out, DETAIL_CACHE_TTL_MS);
    return out;
  }
  if ((j?.code === 200 && !j?.result) || j?.code === 404) {
    const out = { status: 'not_found' };
    cacheSet(cacheKey, out, 60_000);
    return out;
  }
  return {
    status: 'error',
    error: {
      code: 'UPSTREAM_ERROR',
      message: `国际接口返回 code=${j?.code ?? '?'} ${j?.msg ?? ''}`.trim(),
    },
  };
}

async function intlRawSearch(keyword, { page = 1, pageSize = 10 } = {}) {
  const cacheKey = `intl|q|${keyword}|${page}|${pageSize}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const res = await httpJson(INTL_SEARCH_URL, {
    method: 'POST',
    headers: INTL_HEADERS,
    body: JSON.stringify({ keyword, currentPage: page, pageSize }),
  });
  if (!res.ok) return { status: 'error', error: res.error };

  const j = res.json;
  if (j?.code !== 200 || !j?.result) {
    return {
      status: 'error',
      error: {
        code: 'UPSTREAM_ERROR',
        message: `国际站搜索接口返回 code=${j?.code ?? '?'} ${j?.msg ?? ''}`.trim(),
      },
    };
  }
  const dataList = Array.isArray(j.result.dataList) ? j.result.dataList : [];
  const total = num(j.result.totalRow) ?? num(j.result.actualTotalRow) ?? dataList.length;
  const out = { status: 'ok', dataList, total };
  cacheSet(cacheKey, out, SEARCH_CACHE_TTL_MS);
  return out;
}

/* ------------------------------------------------------------------ */
/* 字段映射                                                             */
/* ------------------------------------------------------------------ */

function pdfFromDomestic(vo) {
  const groups = Array.isArray(vo?.fileTypeVOList) ? vo.fileTypeVOList : [];
  const pdf = groups.find((g) => g?.fileType === 'pdf_property');
  const d = pdf?.detailVOList?.[0];
  let url = null;
  if (d) {
    const link = String(d.linkAddress || '').trim();
    const file = String(d.fileUrl || '').trim();
    url = /^https?:\/\//i.test(link) ? link : file || link || null;
  }
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('//')) return `https:${url}`;
  return ATTA_URL + (url.startsWith('/') ? url : `/${url}`);
}

function normalizeDomesticParams(map) {
  const out = {};
  if (!map || typeof map !== 'object' || Array.isArray(map)) return out;
  for (const [k, v] of Object.entries(map)) {
    const key = stripHtml(k);
    const val = stripHtml(v);
    if (key && val) out[key] = val;
    if (Object.keys(out).length >= 40) break;
  }
  return out;
}

function normalizeIntlParams(list) {
  const out = {};
  if (!list || typeof list !== 'object') return out;
  const arr = Array.isArray(list)
    ? list
    : Object.entries(list).map(([k, v]) => ({ paramName: k, paramValue: v }));
  for (const p of arr) {
    if (!p || typeof p !== 'object') continue;
    const key = stripHtml(p.paramName || p.paramNameEn || p.name || '');
    const val = stripHtml(p.paramValue ?? p.paramValueEn ?? p.value ?? '');
    if (key && val) out[key] = val;
    if (Object.keys(out).length >= 40) break;
  }
  return out;
}

/** 国内站记录 → 统一 part 对象。detail=false 时为搜索用的紧凑结构。 */
function normalizeDomestic(rec, { detail = false } = {}) {
  const vo = rec?.productVO || {};
  const code = String(vo.productCode || rec?.lightProductCode || '')
    .trim()
    .toUpperCase();
  const rawTiers = (Array.isArray(vo.productPriceList) ? vo.productPriceList : [])
    .map((p) => ({
      minQty: num(p?.startPurchasedNumber),
      maxQtyRaw: num(p?.endPurchasedNumber),
      priceCny: round(num(p?.productPrice), 4),
    }))
    .filter((t) => t.minQty != null && t.priceCny != null && Number.isFinite(t.priceCny))
    .sort((a, b) => a.minQty - b.minQty)
    .map((t) => ({
      minQty: t.minQty,
      maxQty: t.maxQtyRaw != null && t.maxQtyRaw > 0 ? t.maxQtyRaw : null,
      priceCny: t.priceCny,
      priceUsd: null,
    }));

  const smtLabel = vo.smtLabel || null;
  const fullDesc = stripHtml(rec?.lightProductIntro || vo.remark || vo.productName || rec?.lightProductName || '');

  const part = {
    productCode: code,
    model: stripHtml(vo.productModel || rec?.lightProductModel || ''),
    brand: stripHtml(vo.productGradePlateName || rec?.lightBrandName || ''),
    package: stripHtml(vo.encapsulationModel || rec?.lightStandard || ''),
    stock: num(vo.stockNumber) ?? 0,
    minBuy: num(vo.minBuyNumber) ?? 1,
    priceCny: rawTiers.length ? rawTiers[0].priceCny : null,
    priceUsd: null,
    priceCnyEstimated: false,
    grade: gradeFromSmt(smtLabel),
    description: truncate(fullDesc, 80),
    datasheetUrl: pdfFromDomestic(vo),
    productUrl: vo.productId != null ? `${ITEM_URL}/${vo.productId}.html` : null,
  };

  if (detail) {
    part.productName = stripHtml(vo.productName || rec?.lightProductName || '');
    part.description = truncate(fullDesc, 500);
    part.productType = stripHtml(vo.productType || rec?.lightCatalogName || '');
    part.catalogName = stripHtml(rec?.lightCatalogName || vo.productType || '');
    part.productId = vo.productId != null ? String(vo.productId) : null;
    part.smtLabel = smtLabel;
    part.priceTiers = rawTiers;
    part.params = normalizeDomesticParams(rec?.paramLinkedMap || vo.paramLinkedMap);
    part.minPacketQty = num(vo.productMinEncapsulationNumber);
    part.minPacketUnit = vo.productMinEncapsulationUnit || null;
    part.lcedaProjectUrl = vo.lcedaProjectUrl || null;
    part.stockStatus = vo.productStockStatus || null;
  }
  return part;
}

/** 国际站记录（detail / query/list / alternatePartList 通用）→ 统一 part 对象（USD 折算 CNY 估算）。 */
function normalizeIntl(it, { detail = false, rate } = {}) {
  const fx = Number.isFinite(rate) && rate > 0 ? rate : usdCnyRate();
  const code = String(it?.productCode || '')
    .trim()
    .toUpperCase();
  const rawTiers = (Array.isArray(it?.productPriceList) ? it.productPriceList : [])
    .map((p) => ({
      minQty: num(p?.ladder),
      usd: num(p?.usdPrice ?? p?.productPrice ?? p?.currencyPrice),
    }))
    .filter((t) => t.minQty != null && t.usd != null && Number.isFinite(t.usd))
    .sort((a, b) => a.minQty - b.minQty);
  const tiers = rawTiers.map((t, i) => ({
    minQty: t.minQty,
    maxQty: i + 1 < rawTiers.length ? Math.max(t.minQty, rawTiers[i + 1].minQty - 1) : null,
    priceUsd: round(t.usd, 4),
    priceCny: round(t.usd * fx, 4),
    priceCnyEstimated: true,
  }));

  const smtLabel = it?.smtLabel || null;
  const fullDesc = stripHtml(
    it?.productIntroEn || it?.productDescEn || it?.productNameEn || it?.title || '',
  );
  const rawUrl = String(it?.url || '').trim();

  const part = {
    productCode: code,
    model: stripHtml(it?.productModel || ''),
    brand: stripHtml(it?.brandNameEn || ''),
    package: stripHtml(it?.encapStandard || ''),
    stock: num(it?.stockNumber) ?? 0,
    minBuy: num(it?.minBuyNumber) ?? 1,
    priceCny: tiers.length ? tiers[0].priceCny : null,
    priceUsd: tiers.length ? tiers[0].priceUsd : null,
    priceCnyEstimated: true,
    grade: gradeFromSmt(smtLabel),
    description: truncate(fullDesc, 80),
    datasheetUrl: it?.pdfUrl || it?.pdfLinkUrl || null,
    productUrl: /^https?:\/\//i.test(rawUrl)
      ? rawUrl
      : `${LCSC_PRODUCT_URL}/${code}.html`,
  };

  if (detail) {
    part.productName = stripHtml(it?.title || it?.productNameEn || '');
    part.description = truncate(fullDesc, 500);
    part.productType = stripHtml(it?.catalogName || it?.parentCatalogName || '');
    part.catalogName = stripHtml(it?.catalogName || '');
    part.productId = it?.productId != null ? String(it.productId) : null;
    part.smtLabel = smtLabel;
    part.priceTiers = tiers;
    part.params = normalizeIntlParams(it?.paramVOList || it?.paramPOList);
    part.minPacketQty = num(it?.minPacketNumber);
    part.minPacketUnit = it?.minPacketUnit || null;
    part.productKeyAttributes = it?.productKeyAttributes || null;
    part.stockStatus = it?.productStatus || null;
  }
  return part;
}

/** part → 搜索/替代列表用的紧凑 item。 */
function toSearchItem(p) {
  return {
    productCode: p.productCode,
    model: p.model,
    brand: p.brand,
    package: p.package,
    stock: p.stock,
    minBuy: p.minBuy,
    priceCny: p.priceCny,
    priceUsd: p.priceUsd ?? null,
    priceCnyEstimated: p.priceCnyEstimated === true,
    grade: p.grade,
    description: p.description,
    datasheetUrl: p.datasheetUrl || null,
    productUrl: p.productUrl || null,
  };
}

/* ------------------------------------------------------------------ */
/* 按料号查询（国内优先 + 国际降级 + 熔断）                             */
/* ------------------------------------------------------------------ */

async function domesticLookup(code) {
  const raw = await domesticRawSearch(code, { page: 1, pageSize: 20 });
  if (raw.status !== 'ok') return raw;
  const records = raw.records || [];
  const exact = records.find(
    (r) => String(r?.productVO?.productCode || '').trim().toUpperCase() === code,
  );
  if (!exact) return { status: 'not_found' };
  return { status: 'ok', part: normalizeDomestic(exact, { detail: true }) };
}

async function intlLookup(code) {
  const raw = await intlRawDetail(code);
  if (raw.status === 'ok') return { status: 'ok', part: normalizeIntl(raw.result, { detail: true }) };
  if (raw.status === 'not_found') return { status: 'not_found' };
  return { status: 'error', error: raw.error };
}

async function lookupBySource(code, source) {
  if (source === 'szlcsc') {
    const r = await domesticLookup(code);
    return { ...r, source: 'szlcsc' };
  }
  const r = await intlLookup(code);
  return { ...r, source: 'lcsc-intl' };
}

/**
 * 按 LCSC 料号查询详情，国内站优先，触发 411/失败时自动降级国际站。
 * 返回 {ok:true, source, part, warnings} | {ok:false, notFound:true, source, warnings} | {ok:false, error, source, warnings}
 */
async function lookupPart(code) {
  const warnings = [];
  if (domesticAllowed()) {
    const r = await domesticLookup(code);
    if (r.status === 'ok') return { ok: true, source: 'szlcsc', part: r.part, warnings };
    if (r.status === 'not_found') return { ok: false, notFound: true, source: 'szlcsc', warnings };
    if (r.status === 'rate_limited') markDomesticBlocked(r.error);
    else markDomesticSoftBlocked(r.error);
    if (!fallbackEnabled()) return { ok: false, error: r.error, source: 'szlcsc', warnings };
    warnings.push(fallbackWarning(r.status));
  } else if (!forceIntl()) {
    warnings.push(alreadyDegradedWarning());
  }

  const r2 = await intlLookup(code);
  if (r2.status === 'ok') return { ok: true, source: 'lcsc-intl', part: r2.part, warnings };
  if (r2.status === 'not_found') return { ok: false, notFound: true, source: 'lcsc-intl', warnings };
  return {
    ok: false,
    error: r2.error || {
      code: 'UPSTREAM_UNAVAILABLE',
      message: '立创商城国内与国际接口均不可用',
    },
    source: 'lcsc-intl',
    warnings,
  };
}

/** 并发池：保持结果顺序，限制并发数。 */
async function mapPool(items, fn, concurrency = 3) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i], i);
      } catch (e) {
        results[i] = {
          status: 'error',
          error: { code: 'INTERNAL', message: `内部错误: ${e?.message || e}` },
        };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

/* ------------------------------------------------------------------ */
/* 1) 搜索                                                              */
/* ------------------------------------------------------------------ */

/**
 * 搜索立创商城料号/关键词。
 * @param {object} opts
 * @param {string} opts.query         LCSC 料号（如 C8734）或中英文关键词（如 STM32F103C8T6 / AMS1117-3.3 / 单片机）
 * @param {number} [opts.limit=8]     返回条数（1~20）
 * @param {number} [opts.page=1]      页码（从 1 起）
 * @param {boolean} [opts.inStockOnly=true] 是否只保留 stock>0（精确料号查询始终返回该料并提示库存）
 * @returns {Promise<object>} {ok:true, source, currency:'CNY', estimatedCny, query, page, limit, total, returned, exact?, parts, warnings}
 */
export async function searchParts(options = {}) {
  const { query, limit: rawLimit = 8, page: rawPage = 1, inStockOnly = true } = options || {};
  const q = String(query ?? '').trim();
  if (!q) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'query 不能为空' } };
  }
  const limit = clampInt(rawLimit, 1, 20, 8);
  const page = clampInt(rawPage, 1, 1000, 1);
  const stockOnly = inStockOnly !== false;
  const warnings = [];

  // ---- 精确料号：直接返回该料，不混入模糊匹配（如 DAC8734）。 ----
  // 纯数字（如 "8734"）也按料号处理（补 C 前缀），避免被当作关键词做模糊搜索。
  const codeQuery = /^C\d+$/i.test(q) || /^\d{2,}$/.test(q);
  if (codeQuery) {
    const code = normalizeCode(q);
    const r = await lookupPart(code);
    warnings.push(...(r.warnings || []));
    if (!r.ok) {
      if (r.notFound) {
        return {
          ok: true,
          source: r.source || pickSource(),
          currency: 'CNY',
          estimatedCny: r.source === 'lcsc-intl',
          query: q,
          page,
          limit,
          total: 0,
          returned: 0,
          exact: true,
          parts: [],
          warnings,
        };
      }
      return { ok: false, error: r.error, warnings };
    }
    const item = toSearchItem(r.part);
    if (stockOnly && item.stock <= 0) {
      warnings.push(`料号 ${code} 当前库存为 0（精确料号查询仍返回，供确认是否缺货）`);
    }
    return {
      ok: true,
      source: r.source,
      currency: 'CNY',
      estimatedCny: r.source === 'lcsc-intl',
      ...(r.source === 'lcsc-intl' ? { exchangeRate: usdCnyRate() } : {}),
      query: q,
      page,
      limit,
      total: 1,
      returned: 1,
      exact: true,
      parts: [item],
      warnings,
    };
  }

  // ---- 关键词搜索 ----
  let source = pickSource();
  if (source === 'lcsc-intl' && !forceIntl()) warnings.push(alreadyDegradedWarning());
  if (source === 'szlcsc') {
    const raw = await domesticRawSearch(q, { page, pageSize: pageSizeFor(limit, stockOnly) });
    if (raw.status === 'ok') {
      const { parts, filteredOutOfStock, allCount } = mapDomesticKeyword(raw.records, {
        limit,
        inStockOnly: stockOnly,
      });
      return {
        ok: true,
        source: 'szlcsc',
        currency: 'CNY',
        estimatedCny: false,
        query: q,
        page,
        limit,
        total: raw.total,
        returned: parts.length,
        parts,
        filteredOutOfStock,
        warnings,
      };
    }
    if (raw.status === 'rate_limited') markDomesticBlocked(raw.error);
    else markDomesticSoftBlocked(raw.error);
    if (!fallbackEnabled()) return { ok: false, error: raw.error, warnings };
    warnings.push(fallbackWarning(raw.status));
    source = 'lcsc-intl';
  }

  const raw2 = await intlRawSearch(q, { page, pageSize: pageSizeFor(limit, stockOnly) });
  if (raw2.status !== 'ok') return { ok: false, error: raw2.error, warnings };
  const { parts, filteredOutOfStock } = mapIntlKeyword(raw2.dataList, {
    limit,
    inStockOnly: stockOnly,
  });
  return {
    ok: true,
    source: 'lcsc-intl',
    currency: 'CNY',
    estimatedCny: true,
    exchangeRate: usdCnyRate(),
    query: q,
    page,
    limit,
    total: raw2.total,
    returned: parts.length,
    parts,
    filteredOutOfStock,
    warnings,
  };
}

function mapDomesticKeyword(records, { limit, inStockOnly }) {
  const all = [];
  const seen = new Set();
  for (const rec of records || []) {
    const p = normalizeDomestic(rec, { detail: false });
    if (!p.productCode || seen.has(p.productCode)) continue;
    seen.add(p.productCode);
    all.push(p);
  }
  const filtered = inStockOnly ? all.filter((p) => p.stock > 0) : all;
  // 稳定排序：有库存的排前面，其余保持服务端相关性顺序。
  const sorted = [...filtered].sort((a, b) => (b.stock > 0 ? 1 : 0) - (a.stock > 0 ? 1 : 0));
  return {
    parts: sorted.slice(0, limit).map(toSearchItem),
    filteredOutOfStock: all.length - filtered.length,
    allCount: all.length,
  };
}

function mapIntlKeyword(dataList, { limit, inStockOnly }) {
  const all = [];
  const seen = new Set();
  for (const it of dataList || []) {
    const p = normalizeIntl(it, { detail: false });
    if (!p.productCode || seen.has(p.productCode)) continue;
    seen.add(p.productCode);
    all.push(p);
  }
  const filtered = inStockOnly ? all.filter((p) => p.stock > 0) : all;
  const sorted = [...filtered].sort((a, b) => (b.stock > 0 ? 1 : 0) - (a.stock > 0 ? 1 : 0));
  return {
    parts: sorted.slice(0, limit).map(toSearchItem),
    filteredOutOfStock: all.length - filtered.length,
  };
}

/* ------------------------------------------------------------------ */
/* 2) 详情                                                              */
/* ------------------------------------------------------------------ */

/**
 * 查询单个 LCSC 料号详情（含阶梯价、关键参数）。
 * @param {object} opts
 * @param {string} opts.productCode 如 "C8734"（也接受 "8734" / 小写）
 * @returns {Promise<object>} 成功 {ok:true, source, currency:'CNY', estimatedCny, part, warnings}；
 *   查无此料 {ok:false, error:{code:'NOT_FOUND', message}}；网络失败 {ok:false, error:{code,message}}。
 */
export async function partDetail(options = {}) {
  const { productCode } = options || {};
  const rawInput = String(productCode ?? '').trim();
  if (!rawInput) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'productCode 不能为空' } };
  }
  const code = normalizeCode(rawInput);
  if (!isLcscCode(code)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: `productCode 应为 LCSC 料号（如 C8734），收到: ${rawInput}`,
      },
    };
  }
  const r = await lookupPart(code);
  const warnings = r.warnings || [];
  if (!r.ok) {
    if (r.notFound) {
      return { ok: false, error: { code: 'NOT_FOUND', message: `未找到料号 ${code}` }, warnings };
    }
    return { ok: false, error: r.error, warnings };
  }
  return {
    ok: true,
    source: r.source,
    currency: 'CNY',
    estimatedCny: r.source === 'lcsc-intl',
    ...(r.source === 'lcsc-intl' ? { exchangeRate: usdCnyRate() } : {}),
    part: r.part,
    warnings,
  };
}

/* ------------------------------------------------------------------ */
/* 3) BOM 报价                                                          */
/* ------------------------------------------------------------------ */

/** 按数量选阶梯价：取满足 minQty 的最高档；低于首档时用首档。 */
function selectTier(tiers, qty) {
  const list = (Array.isArray(tiers) ? tiers : [])
    .filter((t) => t && t.minQty != null && Number.isFinite(Number(t.priceCny)))
    .sort((a, b) => a.minQty - b.minQty);
  if (!list.length) return null;
  let chosen = null;
  for (const t of list) {
    if (qty >= t.minQty) chosen = t;
    else break;
  }
  return chosen || list[0];
}

/**
 * BOM 报价：按数量匹配阶梯价（minBuyNumber/首档起订量计入 effectiveQty 并备注）。
 *
 * @param {object} opts
 * @param {Array<{productCode:string, quantity:number}>} [opts.items] 无 LCSC 料号的行请调用方自行过滤/单列
 * @returns {Promise<object>} 成功 {ok:true, source, currency:'CNY', estimatedCny, lines, totals, warnings}；
 *   items 非数组 → {ok:false, error:{code:'INVALID_INPUT'}}；
 *   所有有效料号都因上游不可用而失败 → {ok:false, error:{code:'UPSTREAM_UNAVAILABLE'}, lines, totals, warnings}；
 *   缺料/查无此料不会失败，表现为 found:false 行 + totals.missing。
 */
export async function bomCost(options = {}) {
  const { items } = options || {};
  if (items !== undefined && !Array.isArray(items)) {
    return {
      ok: false,
      error: { code: 'INVALID_INPUT', message: 'items 必须为 [{productCode, quantity}] 数组' },
    };
  }
  const rawItems = Array.isArray(items) ? items : [];
  const warnings = [];
  if (rawItems.length === 0) warnings.push('items 为空，未生成任何报价行');

  // ---- 归一化 + 合并重复料号 ----
  const merged = new Map();
  const order = [];
  rawItems.forEach((it, idx) => {
    const src = it && typeof it === 'object' ? it : {};
    let rawCode = String(src.productCode ?? src.code ?? '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
    if (/^\d{2,}$/.test(rawCode)) rawCode = `C${rawCode}`;
    const validCode = /^C\d{1,}$/.test(rawCode);
    const qtyRaw = Number(src.quantity ?? src.qty ?? src.count ?? 0);
    const validQty = Number.isFinite(qtyRaw) && qtyRaw > 0;
    const key = validCode ? rawCode : `__invalid_${idx}`;
    let e = merged.get(key);
    if (!e) {
      e = {
        key,
        productCode: validCode ? rawCode : rawCode || '(空)',
        validCode,
        quantity: 0,
        occurrences: 0,
        invalidQty: false,
      };
      merged.set(key, e);
      order.push(e);
    }
    e.occurrences += 1;
    if (validQty) e.quantity += qtyRaw;
    else e.invalidQty = true;
  });

  const validEntries = order.filter((e) => e.validCode && e.quantity > 0);
  const codes = [...new Set(validEntries.map((e) => e.productCode))];

  // ---- 批量查询（并发 3；国内失败时对失败项降级国际站） ----
  let source = pickSource();
  if (source === 'lcsc-intl' && !forceIntl()) warnings.push(alreadyDegradedWarning());
  const results = codes.length
    ? await mapPool(codes, (code) => lookupBySource(code, source), 3)
    : [];
  const resultByCode = new Map(codes.map((c, i) => [c, results[i]]));

  if (source === 'szlcsc' && results.length) {
    const bad = results
      .map((r, i) => ({ r, code: codes[i] }))
      .filter((x) => x.r.status === 'rate_limited' || x.r.status === 'error');
    if (bad.length) {
      const rl = bad.find((x) => x.r.status === 'rate_limited');
      if (rl) markDomesticBlocked(rl.r.error);
      else markDomesticSoftBlocked(bad[0].r.error);
      if (fallbackEnabled()) {
        warnings.push(fallbackWarning(rl ? 'rate_limited' : 'error'));
        const retry = await mapPool(
          bad.map((x) => x.code),
          (code) => lookupBySource(code, 'lcsc-intl'),
          3,
        );
        retry.forEach((r, j) => resultByCode.set(bad[j].code, r));
      }
    }
  }

  // ---- 逐行计价 ----
  const lines = [];
  const missing = [];
  const rate = usdCnyRate();

  for (const e of order) {
    const base = {
      productCode: e.productCode,
      model: null,
      brand: null,
      package: null,
      grade: null,
      quantity: e.quantity,
      effectiveQty: null,
      unitPrice: null,
      extended: 0,
      stockOk: false,
      found: false,
      note: '',
      stock: null,
      minBuy: null,
      occurrences: e.occurrences,
      source: null,
      currency: 'CNY',
      estimatedCny: false,
    };

    const notes = [];
    if (e.occurrences > 1 && e.validCode) notes.push(`已合并重复料号 ${e.occurrences} 行`);

    if (!e.validCode) {
      base.note = '缺少合法 LCSC 料号（应为 Cxxxxx 形式）';
      lines.push(base);
      missing.push(e.productCode);
      warnings.push(`无效料号 ${e.productCode}：缺少合法 LCSC 料号（应为 Cxxxxx）`);
      continue;
    }
    if (e.quantity <= 0) {
      base.quantity = 0;
      base.note = '数量无效（需大于 0）';
      lines.push(base);
      missing.push(e.productCode);
      warnings.push(`料号 ${e.productCode} 数量无效（需大于 0），未计入报价`);
      continue;
    }

    const r = resultByCode.get(e.productCode);
    if (!r) {
      base.note = '内部错误：未获取查询结果';
      lines.push(base);
      missing.push(e.productCode);
      warnings.push(`料号 ${e.productCode} 未获取到查询结果`);
      continue;
    }
    base.source = r.source || null;
    base.estimatedCny = r.source === 'lcsc-intl';

    if (r.status === 'not_found') {
      base.note = '未查到该料号';
      lines.push(base);
      missing.push(e.productCode);
      warnings.push(`未找到料号 ${e.productCode}，未计入总价`);
      continue;
    }
    if (r.status !== 'ok' || !r.part) {
      const errCode = r.error?.code || (r.status === 'rate_limited' ? 'RATE_LIMITED' : 'ERROR');
      base.note = `查询失败（${errCode}）`;
      lines.push(base);
      missing.push(e.productCode);
      warnings.push(`料号 ${e.productCode} 查询失败：${r.error?.message || errCode}`);
      continue;
    }

    const part = r.part;
    const minBuy = Number.isFinite(part.minBuy) && part.minBuy > 0 ? part.minBuy : 1;
    const beforeTier = Math.max(e.quantity, minBuy);
    const tier = selectTier(part.priceTiers, beforeTier);
    if (!tier) {
      base.model = part.model;
      base.brand = part.brand;
      base.package = part.package;
      base.grade = part.grade;
      base.stock = part.stock;
      base.minBuy = part.minBuy;
      base.note = '未获取到有效阶梯价';
      lines.push(base);
      missing.push(e.productCode);
      warnings.push(`料号 ${e.productCode} 未获取到有效阶梯价，未计入总价`);
      continue;
    }

    let effectiveQty = beforeTier;
    if (minBuy > e.quantity) notes.push(`起订量 minBuy=${minBuy}，按 ${effectiveQty} 计价`);
    if (tier.minQty > effectiveQty) {
      notes.push(`首档起订量 ${tier.minQty}，按 ${tier.minQty} 计价`);
      effectiveQty = tier.minQty;
    }
    if (e.invalidQty) notes.push('已忽略该料号的无效数量行');

    const unitPrice = tier.priceCny;
    const unitPriceUsd = tier.priceUsd ?? null;
    const extended = round(unitPrice * effectiveQty, 2);
    const extendedUsd = unitPriceUsd != null ? round(unitPriceUsd * effectiveQty, 2) : null;
    const stock = Number.isFinite(part.stock) ? part.stock : 0;
    const stockOk = stock >= effectiveQty;
    if (!stockOk) notes.push(`库存不足：库存 ${stock} < 需求 ${effectiveQty}`);

    lines.push({
      ...base,
      model: part.model,
      brand: part.brand,
      package: part.package,
      grade: part.grade,
      effectiveQty,
      unitPrice,
      extended,
      stockOk,
      found: true,
      note: notes.join('；'),
      stock: part.stock,
      minBuy: part.minBuy,
      priceTierMinQty: tier.minQty,
      priceTierMaxQty: tier.maxQty ?? null,
      priceUsd: unitPriceUsd,
      extendedUsd,
      source: r.source || null,
      estimatedCny: r.source === 'lcsc-intl',
    });
  }

  // ---- 汇总 ----
  const foundLines = lines.filter((l) => l.found);
  const badStock = foundLines.filter((l) => !l.stockOk);
  const sum = (arr, pick) =>
    round(
      arr.reduce((s, l) => s + (Number(pick(l)) || 0), 0),
      2,
    );
  const totalCny = sum(foundLines, (l) => l.extended);
  const basicCny = sum(
    foundLines.filter((l) => l.grade === '基础'),
    (l) => l.extended,
  );
  const extendedCny = sum(
    foundLines.filter((l) => l.grade === '扩展'),
    (l) => l.extended,
  );
  const otherGradeCny = round(totalCny - basicCny - extendedCny, 2);
  const hasUsd = foundLines.some((l) => l.estimatedCny);
  const totalUsd = hasUsd ? sum(foundLines.filter((l) => l.estimatedCny), (l) => l.extendedUsd) : null;
  const srcs = [...new Set(foundLines.map((l) => l.source).filter(Boolean))];
  const effectiveSource = srcs.length === 0 ? source : srcs.length === 1 ? srcs[0] : 'mixed';
  const estimatedCny = foundLines.some((l) => l.estimatedCny);

  const totals = {
    totalCny,
    basicCny,
    extendedCny,
    otherGradeCny,
    lineCount: lines.length,
    foundCount: foundLines.length,
    shortageCount: badStock.length,
    missing,
    missingCount: missing.length,
    totalRequestedQty: order.reduce((s, e) => s + (e.validCode ? e.quantity : 0), 0),
    totalEffectiveQty: foundLines.reduce((s, l) => s + (Number(l.effectiveQty) || 0), 0),
    ...(hasUsd ? { totalUsd } : {}),
  };

  const validResults = validEntries.map((e) => resultByCode.get(e.productCode));
  const allUpstreamFailed =
    validEntries.length > 0 &&
    validResults.every((r) => r && (r.status === 'error' || r.status === 'rate_limited')) &&
    foundLines.length === 0;

  const uniqueWarnings = [...new Set(warnings)];

  if (allUpstreamFailed) {
    return {
      ok: false,
      error: {
        code: 'UPSTREAM_UNAVAILABLE',
        message: '立创商城接口不可用（国内 411/网络失败且国际站亦失败），未能获取任何料号报价',
      },
      source: effectiveSource,
      currency: 'CNY',
      estimatedCny: false,
      lines,
      totals,
      warnings: uniqueWarnings,
    };
  }

  return {
    ok: true,
    source: effectiveSource,
    currency: 'CNY',
    estimatedCny,
    ...(estimatedCny ? { exchangeRate: rate } : {}),
    lines,
    totals,
    warnings: uniqueWarnings,
  };
}

/* ------------------------------------------------------------------ */
/* 4) 替代料                                                            */
/* ------------------------------------------------------------------ */

async function intlAlternativeCandidates(code, keyword) {
  const out = [];
  const seen = new Set([code]);
  const raw = await intlRawDetail(code);
  if (raw.status === 'ok') {
    for (const a of raw.result?.alternatePartList || []) {
      const p = normalizeIntl(a, { detail: false });
      if (!p.productCode || seen.has(p.productCode)) continue;
      seen.add(p.productCode);
      out.push({ part: p, source: 'lcsc-intl', origin: 'alternatePartList' });
    }
  }
  const s = await intlRawSearch(keyword, { page: 1, pageSize: 20 });
  if (s.status === 'ok') {
    for (const it of s.dataList || []) {
      const p = normalizeIntl(it, { detail: false });
      if (!p.productCode || seen.has(p.productCode)) continue;
      seen.add(p.productCode);
      out.push({ part: p, source: 'lcsc-intl', origin: 'keyword' });
    }
  }
  return out;
}

/**
 * 查找替代料：以原料的型号搜索同型号/同封装候选（优先同型号、同封装、有库存），排除自身。
 * @param {object} opts
 * @param {string} opts.productCode 原料号，如 "C8734"
 * @param {number} [opts.limit=5]   返回条数（1~20）
 * @returns {Promise<object>} {ok:true, productCode, source, currency:'CNY', estimatedCny, base, alternatives, warnings}
 */
export async function searchAlternatives(options = {}) {
  const { productCode, limit: rawLimit = 5 } = options || {};
  const rawInput = String(productCode ?? '').trim();
  if (!rawInput) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'productCode 不能为空' } };
  }
  const code = normalizeCode(rawInput);
  if (!isLcscCode(code)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: `productCode 应为 LCSC 料号（如 C8734），收到: ${rawInput}`,
      },
    };
  }
  const limit = clampInt(rawLimit, 1, 20, 5);
  const warnings = [];

  const baseR = await lookupPart(code);
  warnings.push(...(baseR.warnings || []));
  if (!baseR.ok) {
    if (baseR.notFound) {
      return { ok: false, error: { code: 'NOT_FOUND', message: `未找到料号 ${code}` }, warnings };
    }
    return { ok: false, error: baseR.error, warnings };
  }
  const base = baseR.part;
  const keyword = base.model || code;
  let altSource = baseR.source;
  let candidates = [];

  if (baseR.source === 'szlcsc') {
    const raw = await domesticRawSearch(keyword, { page: 1, pageSize: 20 });
    if (raw.status === 'ok') {
      candidates = (raw.records || []).map((rec) => ({
        part: normalizeDomestic(rec, { detail: false }),
        source: 'szlcsc',
        origin: 'keyword',
      }));
    } else {
      if (raw.status === 'rate_limited') markDomesticBlocked(raw.error);
      else markDomesticSoftBlocked(raw.error);
      if (!fallbackEnabled()) return { ok: false, error: raw.error, warnings };
      warnings.push(fallbackWarning(raw.status));
      altSource = 'lcsc-intl';
      candidates = await intlAlternativeCandidates(code, keyword);
    }
  } else {
    candidates = await intlAlternativeCandidates(code, keyword);
    // 若国际站候选为空（例如 detail alternate 列表为空且关键词无结果），补一次型号根关键词搜索。
    if (!candidates.length) {
      const root = keyword.split(/[-\s/]/)[0];
      if (root && root !== keyword) {
        candidates = await intlAlternativeCandidates(code, root);
      }
    }
  }

  const basePkg = String(base.package || '')
    .trim()
    .toUpperCase();
  const ranked = candidates
    .filter((c) => c.part && c.part.productCode && c.part.productCode !== code)
    .filter((c) => c.part.stock > 0)
    .filter((c) => {
      const pkg = String(c.part.package || '').trim();
      return pkg !== '' && pkg !== '-' && !/开发板|模块|模组/i.test(c.part.description || '');
    })
    .map((c) => ({
      ...c,
      sameModel: isSameModel(c.part.model, base.model),
      samePackage:
        !!basePkg &&
        String(c.part.package || '')
          .trim()
          .toUpperCase() === basePkg,
    }))
    .sort(
      (a, b) =>
        Number(b.sameModel) - Number(a.sameModel) ||
        Number(b.samePackage) - Number(a.samePackage) ||
        b.part.stock - a.part.stock,
    );

  // 去重（同一料号只保留排序最前的一条）
  const seen = new Set([code]);
  const alternatives = [];
  for (const c of ranked) {
    if (seen.has(c.part.productCode)) continue;
    seen.add(c.part.productCode);
    if (alternatives.length >= limit) break;
    alternatives.push({
      ...toSearchItem(c.part),
      sameModel: c.sameModel,
      samePackage: c.samePackage,
      source: c.source,
    });
  }

  if (!alternatives.length) warnings.push(`未找到 ${code}（${base.model}）的可替代有库存料号`);

  const estimatedCny = alternatives.some((a) => a.priceCnyEstimated) || altSource === 'lcsc-intl';
  return {
    ok: true,
    productCode: code,
    source: altSource,
    currency: 'CNY',
    estimatedCny,
    ...(estimatedCny ? { exchangeRate: usdCnyRate() } : {}),
    base: { ...toSearchItem(base), source: baseR.source },
    alternatives,
    warnings: [...new Set(warnings)],
  };
}

/* ------------------------------------------------------------------ */
/* 诊断 / 测试辅助                                                      */
/* ------------------------------------------------------------------ */

/** 查看当前数据源状态（国内是否处于 411 冷却期、当前汇率、缓存条目数等）。 */
export function getSourceStatus() {
  return {
    domesticAvailable: domesticAllowed(),
    domesticBlocked: Date.now() < state.domesticBlockedUntil,
    domesticBlockedUntil: state.domesticBlockedUntil
      ? new Date(state.domesticBlockedUntil).toISOString()
      : null,
    domesticLastError: state.domesticLastError,
    domesticCooldownMs: domesticCooldownMs(),
    forceIntl: forceIntl(),
    fallbackEnabled: fallbackEnabled(),
    usdCnyRate: usdCnyRate(),
    cachedEntries: state.cache.size,
  };
}

/** 仅测试用：清空缓存与 411 熔断状态。 */
export function _resetForTests() {
  state.domesticBlockedUntil = 0;
  state.domesticLastError = null;
  state.cache.clear();
}

export default { searchParts, partDetail, bomCost, searchAlternatives, getSourceStatus };
