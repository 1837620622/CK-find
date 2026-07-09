// ============================================================
// 全球基金实时估值 — Cloudflare Worker（适配 50 子请求限制）
// 策略：榜单少请求入库 + 分片估值写入 KV + 读缓存极快
// ============================================================

import seedOverseas from './data/seed-funds.json'
import { getSessionMeta } from './engine/session.js'
import {
  holdingsWeightedChange,
  estimateNav,
  bestValuation,
  parseLimitFromMark,
  formatLimit,
} from './engine/formula.js'
import {
  fetchFundRank,
  batchFundGz,
  fetchFundBasic,
  fetchHoldings,
  fetchQuotesBySecIds,
  fetchMarketIndices,
  guessSecIds,
  classifyFund,
} from './engine/eastmoney.js'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

// 单次 invocation 尽量 < 45 外部请求
const GZ_BATCH = 35
const RANK_PAGE = 100

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors })
    try {
      if (url.pathname === '/' || url.pathname === '/index.html' || /\.(js|css|png|svg|ico|webmanifest)$/.test(url.pathname)) {
        if (env.ASSETS) return env.ASSETS.fetch(request)
        if (url.pathname === '/' || url.pathname === '/index.html') return htmlFallback()
      }

      if (url.pathname === '/api/health') return json({ ok: true, service: 'ck-find', name: 'CK-find', time: new Date().toISOString() })
      if (url.pathname === '/api/session') return json(getSessionMeta())
      if (url.pathname === '/api/indices') return handleIndices(env, ctx)
      if (url.pathname === '/api/funds') return handleFunds(env, url, ctx)
      if (url.pathname === '/api/limits') return handleLimits(env, url)
      if (url.pathname === '/api/refresh') return handleRefresh(env, url, ctx)
      const m = url.pathname.match(/^\/api\/funds\/([0-9A-Za-z]+)$/)
      if (m) return handleDetail(env, m[1])

      if (env.ASSETS) return env.ASSETS.fetch(request)
      return json({ error: 'not found' }, 404)
    } catch (e) {
      return json({ error: e.message || String(e) }, 500)
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runRefreshSlice(env, { rebuildList: true, valueBatch: true }))
  },
}

// ------------------------------------------------------------
// Indices
// ------------------------------------------------------------
async function handleIndices(env, ctx) {
  const hit = await kvGet(env, 'indices')
  if (hit && Date.now() - hit.ts < 25_000) return json({ ...hit.data, cached: true })
  try {
    const indices = await fetchMarketIndices()
    const data = { indices, session: getSessionMeta(), updatedAt: new Date().toISOString() }
    await kvPut(env, 'indices', { ts: Date.now(), data })
    return json(data)
  } catch (e) {
    if (hit) return json({ ...hit.data, cached: true, stale: true, error: e.message })
    // 后台再试
    ctx.waitUntil(
      (async () => {
        try {
          const indices = await fetchMarketIndices()
          await kvPut(env, 'indices', {
            ts: Date.now(),
            data: { indices, session: getSessionMeta(), updatedAt: new Date().toISOString() },
          })
        } catch (_) {}
      })(),
    )
    return json({ indices: [], error: e.message, session: getSessionMeta() })
  }
}

// ------------------------------------------------------------
// Funds list (read cache; background slice refresh)
// ------------------------------------------------------------
async function handleFunds(env, url, ctx) {
  const cat = (url.searchParams.get('cat') || 'all').toLowerCase()
  const q = (url.searchParams.get('q') || '').trim()
  const page = Math.max(1, Number(url.searchParams.get('page') || 1))
  const pageSize = Math.min(100, Math.max(10, Number(url.searchParams.get('pageSize') || 50)))
  const force = url.searchParams.get('refresh') === '1'

  // 关键请求绝不阻塞在重型建库上，否则 CF 会返回 HTML 错误页
  let uni = await kvGet(env, 'universe')
  let building = false
  if (!uni) {
    uni = { ts: Date.now(), data: seedUniverse() }
    building = true
    ctx.waitUntil(
      (async () => {
        try {
          const data = await buildFundListOnly()
          await kvPut(env, 'universe', { ts: Date.now(), data })
          await runRefreshSlice(env, { rebuildList: false, valueBatch: true })
        } catch (e) {
          console.error('bg build failed', e.message)
        }
      })(),
    )
  } else if (force) {
    building = true
    ctx.waitUntil(
      (async () => {
        try {
          const data = await buildFundListOnly()
          await kvPut(env, 'universe', { ts: Date.now(), data })
          await runRefreshSlice(env, { rebuildList: false, valueBatch: true })
        } catch (e) {
          console.error('bg force rebuild failed', e.message)
        }
      })(),
    )
  } else if (Date.now() - uni.ts > 90_000) {
    ctx.waitUntil(runRefreshSlice(env, { rebuildList: true, valueBatch: true }))
  } else {
    ctx.waitUntil(runRefreshSlice(env, { rebuildList: false, valueBatch: true }))
  }

  // 合并估值缓存
  const val = (await kvGet(env, 'valuations')) || { data: { map: {}, cursor: 0 } }
  const vmap = val.data?.map || {}
  let funds = (uni.data.funds || []).map((f) => mergeValuation(f, vmap[f.code]))

  funds = filterByCat(funds, cat)
  if (q) {
    const qq = q.toLowerCase()
    funds = funds.filter((f) => f.code.includes(q) || (f.name || '').toLowerCase().includes(qq))
  }
  funds.sort((a, b) => (b.realtimeChange ?? b.closeChange ?? -9999) - (a.realtimeChange ?? a.closeChange ?? -9999))

  const total = funds.length
  const start = (page - 1) * pageSize
  const pageList = funds.slice(start, start + pageSize)
  const withEstimate = Object.keys(vmap).length

  return json({
    cat,
    q,
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize) || 1,
    funds: pageList,
    stats: {
      ...(uni.data.stats || {}),
      withEstimate,
      valuationCursor: val.data?.cursor || 0,
      valuationTotal: (uni.data.funds || []).length,
    },
    session: getSessionMeta(),
    updatedAt: uni.data.updatedAt,
    valuationUpdatedAt: val.data?.updatedAt || null,
    cached: !building,
    building,
    note: building
      ? '正在后台拉取完整榜单，先展示种子/缓存数据…'
      : '清单来自东方财富排行；实时估值分片写入。详情页做持仓加权精确计算。',
  })
}

async function handleRefresh(env, url, ctx) {
  const full = url.searchParams.get('full') === '1'
  if (full) {
    // 后台全量重建，立刻返回，避免 30s+ 超时变成 HTML 错误页
    ctx.waitUntil(
      (async () => {
        try {
          const data = await buildFundListOnly()
          await kvPut(env, 'universe', { ts: Date.now(), data })
          await kvPut(env, 'valuations', {
            ts: Date.now(),
            data: { map: {}, cursor: 0, updatedAt: new Date().toISOString() },
          })
          await runRefreshSlice(env, { rebuildList: false, valueBatch: true })
        } catch (e) {
          console.error('full refresh failed', e.message)
        }
      })(),
    )
    return json({ ok: true, queued: true, mode: 'full' })
  }
  const result = await runRefreshSlice(env, { rebuildList: false, valueBatch: true })
  return json({ ok: true, ...result })
}

async function handleLimits(env, url) {
  const cat = (url.searchParams.get('cat') || 'overseas').toLowerCase()
  const uni = await kvGet(env, 'universe')
  const val = await kvGet(env, 'valuations')
  const vmap = val?.data?.map || {}
  let funds = (uni?.data?.funds || []).map((f) => mergeValuation(f, vmap[f.code]))
  funds = filterByCat(funds, cat === 'all' ? 'overseas' : cat)
  // 从 valuations 里带的限购很少；引导详情
  const items = funds
    .filter((f) => f.purchaseStatus)
    .map((f) => ({
      code: f.code,
      name: f.name,
      purchaseStatus: f.purchaseStatus,
      dailyLimitDisplay: f.dailyLimitDisplay,
      dailyLimitAmount: f.dailyLimitAmount,
      minPurchaseAmount: f.minPurchaseAmount,
    }))
  return json({ items, count: items.length, note: '完整限购请点开基金详情' })
}

async function handleDetail(env, code) {
  const key = `detail:${code}`
  const hit = await kvGet(env, key)
  if (hit && Date.now() - hit.ts < 40_000) return json({ ...hit.data, cached: true })
  const data = await buildDetail(code)
  await kvPut(env, key, { ts: Date.now(), data })
  // 回写单票估值
  const val = (await kvGet(env, 'valuations')) || { data: { map: {}, cursor: 0 } }
  val.data.map = val.data.map || {}
  val.data.map[code] = {
    estimateChange: data.realtimeEstimate?.changePercent,
    estimateNav: data.realtimeEstimate?.nav,
    nav: data.nav,
    navDate: data.navDate,
    estimateTime: data.eastmoneyGz?.estimateTime,
    source: data.realtimeEstimate?.source,
    purchaseStatus: data.purchaseLimit?.purchaseStatus,
    dailyLimitAmount: data.purchaseLimit?.dailyLimitAmount,
    dailyLimitDisplay: data.purchaseLimit?.dailyLimitDisplay,
    minPurchaseAmount: data.purchaseLimit?.minPurchaseAmount,
    ts: Date.now(),
  }
  val.data.updatedAt = new Date().toISOString()
  await kvPut(env, 'valuations', { ts: Date.now(), data: val.data })
  return json(data)
}

// ------------------------------------------------------------
// Build list (few subrequests)
// ------------------------------------------------------------
function seedUniverse() {
  const funds = seedOverseas.map((s) => {
    const cls = classifyFund({ name: s.name, category: 'qdii' })
    return {
      code: s.code,
      name: s.name,
      tags: unique([...(s.tags || []), ...cls.tags, '海外']),
      isOverseas: true,
      isHot: !!(s.tags || []).includes('热门'),
      closeChange: null,
      nav: null,
      navDate: null,
      yearChange: null,
      weekChange: null,
      monthChange: null,
    }
  })
  return {
    funds,
    stats: {
      all: funds.length,
      overseas: funds.length,
      hot: funds.filter((f) => f.isHot).length,
      china: 0,
      eastmoneyAllTotal: 0,
      eastmoneyQdiiTotal: 0,
      seed: true,
    },
    updatedAt: new Date().toISOString(),
    session: getSessionMeta(),
  }
}

async function buildFundListOnly() {
  const map = new Map()

  for (const s of seedOverseas) {
    const cls = classifyFund({ name: s.name, category: 'qdii' })
    map.set(s.code, {
      code: s.code,
      name: s.name,
      tags: unique([...(s.tags || []), ...cls.tags, '海外']),
      isOverseas: true,
      isHot: false,
      closeChange: null,
      nav: null,
      navDate: null,
      yearChange: null,
      weekChange: null,
      monthChange: null,
    })
  }

  // 控制子请求数量，避免 Worker CPU/时间打满变成 CF HTML 错误页
  // 约 2+2+2+2+1+1 = 10 次排行请求
  const jobs = [
    { ft: 'all', sc: 'rzdf', flag: 'all', pages: 2 },
    { ft: 'qdii', sc: 'rzdf', flag: 'qdii', pages: 2 },
    { ft: 'all', sc: '1nzf', flag: 'hot', pages: 2 },
    { ft: 'gp', sc: 'rzdf', flag: 'gp', pages: 2 },
    { ft: 'hh', sc: 'rzdf', flag: 'hh', pages: 1 },
    { ft: 'zs', sc: 'rzdf', flag: 'zs', pages: 1 },
  ]

  const hotSet = new Set()
  for (const job of jobs) {
    for (let p = 1; p <= job.pages; p++) {
      try {
        const { total, list } = await fetchFundRank({ ft: job.ft, page: p, pageSize: RANK_PAGE, sc: job.sc, st: 'desc' })
        if (p === 1 && job.flag === 'all') map._allTotal = total
        if (p === 1 && job.flag === 'qdii') map._qdiiTotal = total
        for (const r of list) {
          if (job.flag === 'hot') hotSet.add(r.code)
          const prev = map.get(r.code)
          const cls = classifyFund({
            name: r.name,
            category: job.flag === 'qdii' ? 'qdii' : undefined,
          })
          const isOverseas = job.flag === 'qdii' || cls.isOverseas || prev?.isOverseas
          const tags = new Set([...(prev?.tags || []), ...cls.tags])
          if (isOverseas) tags.add('海外')
          else tags.add('中国')
          if (hotSet.has(r.code) || job.flag === 'hot') tags.add('热门')
          map.set(r.code, {
            code: r.code,
            name: r.name || prev?.name,
            tags: [...tags],
            isOverseas: !!isOverseas,
            isHot: tags.has('热门'),
            closeChange: r.dayChange ?? prev?.closeChange,
            nav: r.nav ?? prev?.nav,
            navDate: r.navDate || prev?.navDate,
            yearChange: r.yearChange ?? prev?.yearChange,
            weekChange: r.weekChange ?? prev?.weekChange,
            monthChange: r.monthChange ?? prev?.monthChange,
          })
        }
      } catch (e) {
        console.error('rank fail', job.flag, p, e.message)
        break
      }
    }
  }

  const funds = [...map.values()].filter((f) => f && f.code)
  // 热门标记
  for (const f of funds) {
    if (hotSet.has(f.code)) {
      f.isHot = true
      if (!f.tags.includes('热门')) f.tags.push('热门')
    }
  }

  const stats = {
    all: funds.length,
    overseas: funds.filter((f) => f.isOverseas).length,
    hot: funds.filter((f) => f.isHot).length,
    china: funds.filter((f) => !f.isOverseas).length,
    eastmoneyAllTotal: map._allTotal || 0,
    eastmoneyQdiiTotal: map._qdiiTotal || 0,
  }

  return { funds, stats, updatedAt: new Date().toISOString(), session: getSessionMeta() }
}

/**
 * 估值分片：每次只估值 GZ_BATCH 只，写入 KV 累加
 */
async function runRefreshSlice(env, { rebuildList = false, valueBatch = true } = {}) {
  let uni = await kvGet(env, 'universe')
  if (rebuildList || !uni) {
    const data = await buildFundListOnly()
    uni = { ts: Date.now(), data }
    await kvPut(env, 'universe', uni)
  }

  if (!valueBatch) return { valued: 0 }

  const funds = uni.data.funds || []
  if (!funds.length) return { valued: 0 }

  let val = (await kvGet(env, 'valuations')) || { data: { map: {}, cursor: 0 } }
  let cursor = val.data.cursor || 0
  if (cursor >= funds.length) cursor = 0

  const slice = funds.slice(cursor, cursor + GZ_BATCH)
  const codes = slice.map((f) => f.code)
  const gzMap = await batchFundGz(codes, 8)

  val.data.map = val.data.map || {}
  let valued = 0
  for (const code of codes) {
    const g = gzMap.get(code)
    if (!g) continue
    valued++
    val.data.map[code] = {
      estimateChange: g.estimateChange,
      estimateNav: g.estimateNav,
      nav: g.nav,
      navDate: g.navDate,
      estimateTime: g.estimateTime,
      source: 'eastmoney_fundgz',
      ts: Date.now(),
    }
  }
  val.data.cursor = cursor + slice.length
  if (val.data.cursor >= funds.length) val.data.cursor = 0
  val.data.updatedAt = new Date().toISOString()
  val.data.cycleSize = funds.length
  await kvPut(env, 'valuations', { ts: Date.now(), data: val.data })

  // 轻触 universe 时间
  uni.ts = Date.now()
  await kvPut(env, 'universe', uni)

  return {
    valued,
    cursor: val.data.cursor,
    cycleSize: funds.length,
    batch: slice.length,
  }
}

function mergeValuation(f, v) {
  if (!v) {
    return {
      ...f,
      realtimeChange: f.closeChange,
      todayChange: f.closeChange,
      estimateNav: null,
      source: f.closeChange != null ? 'rank_day_change' : null,
      realtimeSession: getSessionMeta().primary.label,
    }
  }
  return {
    ...f,
    nav: v.nav ?? f.nav,
    navDate: v.navDate || f.navDate,
    estimateNav: v.estimateNav,
    realtimeChange: v.estimateChange,
    todayChange: v.estimateChange,
    estimateTime: v.estimateTime,
    source: v.source,
    purchaseStatus: v.purchaseStatus,
    dailyLimitAmount: v.dailyLimitAmount,
    dailyLimitDisplay: v.dailyLimitDisplay,
    minPurchaseAmount: v.minPurchaseAmount,
    realtimeSession: getSessionMeta().primary.label,
  }
}

function filterByCat(funds, cat) {
  switch (cat) {
    case 'overseas':
    case 'qdii':
      return funds.filter((f) => f.isOverseas)
    case 'hot':
      return funds.filter((f) => f.isHot)
    case 'cn':
    case 'china':
      return funds.filter((f) => !f.isOverseas)
    default:
      return funds
  }
}

// ------------------------------------------------------------
// Detail precision path
// ------------------------------------------------------------
async function buildDetail(code) {
  const session = getSessionMeta()
  const [basic, holdingsPack, indices, gzMap] = await Promise.all([
    safe(() => fetchFundBasic(code), null),
    safe(() => fetchHoldings(code), { stocks: [], asOf: '' }),
    safe(() => fetchMarketIndices(), []),
    batchFundGz([code], 1).catch(() => new Map()),
  ])
  const gz = gzMap.get(code) || null
  const name = basic?.name || gz?.name || code
  const nav = basic?.nav ?? gz?.nav
  const navDate = basic?.navDate || gz?.navDate
  const dayChange = basic?.dayChange
  const cls = classifyFund({ name, type: basic?.type })

  const holdings = holdingsPack.stocks || []
  const secids = []
  for (const s of holdings) {
    const g = guessSecIds(s.code)
    if (g[0]) secids.push(g[0])
  }
  const quotes = secids.length ? await safe(() => fetchQuotesBySecIds([...new Set(secids)].slice(0, 40)), {}) : {}
  const holdingsWithQuotes = holdings.map((s) => {
    const sym = String(s.code || '').toUpperCase()
    const q = quotes[sym] || quotes[s.code] || null
    return {
      stockCode: s.code,
      stockName: s.name,
      weight: s.weight,
      industry: s.industry,
      price: q?.price ?? null,
      changePercent: q?.changePercent ?? null,
      quoteStatus: q ? 'ok' : 'missing',
    }
  })

  const fillIdx = cls.isOverseas
    ? indices.find((i) => i.symbol === 'NDX100' || i.symbol === 'NDX')?.changePercent
    : indices.find((i) => i.symbol === '000001')?.changePercent

  const weighted = holdingsWeightedChange(holdingsWithQuotes, {
    fillUncoveredWith: holdingsWithQuotes.length ? fillIdx : null,
  })
  // 最佳融合：持仓加权 + fundgz + 指数（对齐基估宝多源 + 蓝猫公式）
  const best = bestValuation({
    holdingsCp: weighted.changePercent,
    holdingsCoverage: weighted.coverageWeight,
    fundgzCp: gz?.estimateChange,
    indexCp: fillIdx,
    officialDayCp: dayChange,
  })
  const realtimeCp = best.changePercent ?? gz?.estimateChange ?? dayChange
  const realtimeNav = estimateNav(nav, realtimeCp)
  const fused = { sources: best.sources, confidence: best.confidence }
  const dailyLimit =
    basic?.maxPurchase ??
    parseLimitFromMark(basic?.purchaseStatusMark || '') ??
    parseLimitFromMark((basic?.tradeMarks || []).join(''))

  return {
    code,
    name,
    fundType: basic?.type,
    managerCompany: basic?.company,
    manager: basic?.manager,
    scale: basic?.scale,
    isOverseas: cls.isOverseas,
    tags: cls.tags,
    nav,
    navDate,
    dayChange,
    session,
    previousTradingDayEstimate: {
      label: '收盘',
      date: navDate,
      changePercent: dayChange,
      nav,
      source: dayChange != null ? 'official_nav' : 'unavailable',
      isPublish: dayChange != null ? 1 : 0,
    },
    todayEstimate: {
      label: '当日',
      date: session.asOf.slice(0, 10),
      changePercent: realtimeCp,
      nav: realtimeNav,
      source: fused.sources.join('+') || 'unavailable',
      coverageWeight: weighted.coverageWeight,
    },
    realtimeEstimate: {
      label: session.primary.label,
      session: session.primary.session,
      market: session.primary.market,
      date: session.asOf.slice(0, 10),
      changePercent: realtimeCp,
      nav: realtimeNav,
      source: fused.sources.join('+') || 'unavailable',
      coverageWeight: weighted.coverageWeight,
      sampleCount: weighted.sampleCount,
      calculatedAt: new Date().toISOString(),
    },
    eastmoneyGz: gz,
    holdingsAsOf: holdingsPack.asOf,
    etfLink: holdingsPack.etfCode ? { code: holdingsPack.etfCode, name: holdingsPack.etfName } : null,
    holdings: holdingsWithQuotes,
    purchaseLimit: {
      purchaseStatus: basic?.purchaseStatus || '--',
      redeemStatus: basic?.redeemStatus || '--',
      minPurchaseAmount: basic?.minPurchase,
      dailyLimitAmount: dailyLimit,
      dailyLimitDisplay: formatLimit(dailyLimit, basic?.purchaseStatus),
      mark: basic?.purchaseStatusMark || '',
      tradeMarks: basic?.tradeMarks || [],
      source: 'eastmoney_purchase_status',
    },
    formula: {
      primary: 'best = fuse(holdings_weighted, fundgz, index_proxy)',
      holdings: 'Σ(weight × stockChange) / 100',
      fused: fused.sources,
      confidence: fused.confidence,
      coverageWeight: weighted.coverageWeight,
      indexFill: fillIdx,
      ref: 'hzm0321/real-time-fund multi-source + enwali holdings',
    },
    updatedAt: new Date().toISOString(),
  }
}

// ------------------------------------------------------------
function unique(arr) {
  return [...new Set(arr.filter(Boolean))]
}
async function safe(fn, fb) {
  try {
    return await fn()
  } catch {
    return fb
  }
}
async function kvGet(env, key) {
  if (!env?.KV) return null
  try {
    return await env.KV.get(key, 'json')
  } catch {
    return null
  }
}
async function kvPut(env, key, value) {
  if (!env?.KV) return
  try {
    await env.KV.put(key, JSON.stringify(value), { expirationTtl: 86400 })
  } catch (_) {}
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
  })
}
function htmlFallback() {
  return new Response('<!doctype html><meta charset=utf-8><title>CK-find 基金估值</title><p>API ready</p>', {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}
