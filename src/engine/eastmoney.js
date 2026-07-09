// ============================================================
// 东方财富 / 天天基金 — 全球基金列表 + 估值 + 持仓 + 限购
// ============================================================

const H = {
  mobile: {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X)',
    Referer: 'https://mpservice.com/',
    Accept: 'application/json',
  },
  web: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    Referer: 'https://fund.eastmoney.com/',
  },
  quote: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    Referer: 'https://quote.eastmoney.com/',
  },
}

async function fetchText(url, headers = H.web, timeoutMs = 20000) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort('timeout'), timeoutMs)
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal, cf: { cacheTtl: 30, cacheEverything: false } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.text()
  } finally {
    clearTimeout(t)
  }
}

async function fetchJson(url, headers = H.web, timeoutMs = 15000) {
  return JSON.parse(await fetchText(url, headers, timeoutMs))
}

function num(v) {
  if (v == null || v === '' || v === '--' || v === '---') return null
  const n = Number(String(v).replace(/%/g, ''))
  return Number.isFinite(n) ? n : null
}

/** 解析 rankhandler 返回行 */
function parseRankRow(row) {
  const c = String(row).split(',')
  return {
    code: c[0],
    name: c[1],
    pinyin: c[2] || '',
    navDate: c[3] || null,
    nav: num(c[4]),
    accNav: num(c[5]),
    dayChange: num(c[6]),
    weekChange: num(c[7]),
    monthChange: num(c[8]),
    month3Change: num(c[9]),
    month6Change: num(c[10]),
    yearChange: num(c[11]),
    year2Change: num(c[12]),
    year3Change: num(c[13]),
    ytdChange: num(c[14]),
    sinceChange: num(c[15]),
  }
}

/**
 * 基金排行（开放式）
 * @param {'all'|'gp'|'hh'|'zq'|'zs'|'qdii'|'fof'} ft 基金类型
 * @param {string} sc 排序字段 rzdf日涨跌 6yzf近6月 jzzzl 等
 */
export async function fetchFundRank({
  ft = 'all',
  page = 1,
  pageSize = 100,
  sc = 'rzdf',
  st = 'desc',
} = {}) {
  const url =
    `https://fund.eastmoney.com/data/rankhandler.aspx?op=ph&dt=kf&ft=${ft}` +
    `&rs=&gs=0&sc=${sc}&st=${st}&sd=&ed=&qdii=&tabSubtype=,,,,,&pi=${page}&pn=${pageSize}&dx=1&v=${Date.now()}`
  const text = await fetchText(url, H.web)
  const m = text.match(/datas:\s*\[(.*?)\]/s)
  const allRecords = text.match(/allRecords:(\d+)/)
  const total = allRecords ? Number(allRecords[1]) : 0
  if (!m) return { total, list: [] }
  const rows = JSON.parse(`[${m[1]}]`)
  return { total, list: rows.map(parseRankRow) }
}

/** 多页拉取，受 max 限制（Worker 时间友好） */
export async function fetchFundRankMany({
  ft = 'all',
  pageSize = 100,
  max = 500,
  sc = 'rzdf',
  st = 'desc',
} = {}) {
  const first = await fetchFundRank({ ft, page: 1, pageSize, sc, st })
  const list = [...first.list]
  const total = first.total || list.length
  const need = Math.min(max, total)
  const pages = Math.ceil(need / pageSize)
  for (let p = 2; p <= pages; p++) {
    const r = await fetchFundRank({ ft, page: p, pageSize, sc, st })
    list.push(...r.list)
    if (list.length >= need) break
  }
  // 去重
  const map = new Map()
  for (const f of list) {
    if (f.code && !map.has(f.code)) map.set(f.code, f)
  }
  return { total, list: [...map.values()].slice(0, need) }
}

export async function fetchFundGz(code) {
  const url = `https://fundgz.1234567.com.cn/js/${code}.js?rt=${Date.now()}`
  const text = await fetchText(url, H.web, 8000)
  const m = text.match(/jsonpgz\((.*)\)/)
  if (!m?.[1]) return null
  const d = JSON.parse(m[1])
  return {
    code: d.fundcode,
    name: d.name,
    navDate: d.jzrq,
    nav: num(d.dwjz),
    estimateNav: num(d.gsz),
    estimateChange: num(d.gszzl),
    estimateTime: d.gztime,
  }
}

/** 并发批量估值，限制并发 */
export async function batchFundGz(codes, concurrency = 10) {
  const out = new Map()
  let i = 0
  async function worker() {
    while (i < codes.length) {
      const idx = i++
      const code = codes[idx]
      try {
        const g = await fetchFundGz(code)
        if (g) out.set(code, g)
      } catch (_) {}
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, codes.length) }, () => worker()))
  return out
}

export async function fetchFundBasic(code) {
  const url = `https://fundmobapi.eastmoney.com/FundMNewApi/FundMNBasicInformation?FCODE=${code}&deviceid=Wap&plat=Wap&product=EFund&version=2.0.0&_=${Date.now()}`
  const data = await fetchJson(url, H.mobile)
  const d = data?.Datas
  if (!d) return null
  const marks = Array.isArray(d.TRADEMARKLIST) ? d.TRADEMARKLIST.join('；') : ''
  return {
    code: d.FCODE,
    name: d.SHORTNAME,
    type: d.FTYPE,
    company: d.JJGS,
    manager: d.JJJL,
    nav: num(d.DWJZ),
    navDate: d.FSRQ,
    dayChange: num(d.RZDF),
    purchaseStatus: d.SGZT || '--',
    redeemStatus: d.SHZT || '--',
    purchaseStatusMark: d.SGZTMARK || marks || d.SGZT || '',
    minPurchase: num(d.MINSG ?? d.MINDT),
    maxPurchase: num(d.MAXSG ?? d.MINDT),
    tradeMarks: Array.isArray(d.TRADEMARKLIST) ? d.TRADEMARKLIST : [],
    indexCode: d.INDEXCODE || null,
    indexName: d.INDEXNAME || null,
    scale: d.ENDNAV ? (Number(d.ENDNAV) / 1e8).toFixed(2) + '亿' : null,
  }
}

export async function fetchHoldings(code) {
  const url = `https://fundmobapi.eastmoney.com/FundMNewApi/FundMNInverstPosition?FCODE=${code}&deviceid=Wap&plat=Wap&product=EFund&version=2.0.0&_=${Date.now()}`
  const data = await fetchJson(url, H.mobile)
  const stocks = data?.Datas?.fundStocks || []
  return {
    asOf: data?.Expansion || '',
    etfCode: data?.Datas?.ETFCODE || null,
    etfName: data?.Datas?.ETFSHORTNAME || null,
    stocks: stocks.map((s) => ({
      code: s.GPDM,
      name: s.GPJC,
      weight: num(s.JZBL) || 0,
      industry: s.INDEXNAME || '',
    })),
  }
}

export async function fetchQuotesBySecIds(secids = []) {
  if (!secids.length) return {}
  const url = `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=${secids.join(',')}&fields=f2,f3,f4,f12,f14,f15,f16,f17,f18&_=${Date.now()}`
  const data = await fetchJson(url, H.quote)
  const map = {}
  for (const row of data?.data?.diff || []) {
    map[row.f12] = {
      symbol: row.f12,
      name: row.f14,
      price: num(row.f2),
      changePercent: num(row.f3),
      change: num(row.f4),
      previousClose: num(row.f18),
    }
  }
  return map
}

/** A股 + 美股核心指数 */
export async function fetchMarketIndices() {
  // 上证 深证 创业 科创 | 纳指 纳指100 标普 道指 恒生
  const secids =
    '1.000001,0.399001,0.399006,1.000688,100.NDX,100.NDX100,100.SPX,100.DJIA,100.HSI'
  const url = `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=${secids}&fields=f2,f3,f4,f12,f14,f15,f16,f17,f18&_=${Date.now()}`
  const data = await fetchJson(url, H.quote)
  const labelMap = {
    '000001': '上证指数',
    '399001': '深证成指',
    '399006': '创业板指',
    '000688': '科创50',
    NDX: '纳斯达克',
    NDX100: '纳斯达克100',
    SPX: '标普500',
    DJIA: '道琼斯',
    HSI: '恒生指数',
  }
  return (data?.data?.diff || []).map((row) => ({
    symbol: row.f12,
    label: labelMap[row.f12] || row.f14,
    price: num(row.f2),
    changePercent: num(row.f3),
    change: num(row.f4),
    previousClose: num(row.f18),
    market: ['NDX', 'NDX100', 'SPX', 'DJIA'].includes(row.f12)
      ? 'us'
      : row.f12 === 'HSI'
        ? 'hk'
        : 'cn',
    source: 'eastmoney_quote',
  }))
}

export function guessSecIds(stockCode) {
  const code = String(stockCode || '').toUpperCase().replace(/\.(US|N|O|A)$/i, '')
  if (!code) return []
  if (/^\d{6}$/.test(code)) return code.startsWith('6') || code.startsWith('9') ? [`1.${code}`] : [`0.${code}`]
  if (/^\d{5}$/.test(code)) return [`116.${code}`]
  if (/^[A-Z][A-Z0-9.-]*$/.test(code)) return [`106.${code}`, `105.${code}`]
  return []
}

/** 分类：中国 / 海外 / 热门标签 */
export function classifyFund(fund) {
  const name = fund.name || ''
  const type = fund.type || ''
  const tags = []
  const isOverseas =
    /QDII|海外|美国|纳斯达克|纳指|标普|道琼斯|全球|亚太|日本|印度|德国|法国|欧洲|港股通|恒生|中概|美元|人民币\(QDII\)|美股/i.test(
      name + type,
    ) || fund.category === 'qdii'
  if (isOverseas) tags.push('海外')
  else tags.push('中国')

  if (/纳斯达克|纳指/.test(name)) tags.push('纳指')
  if (/标普|500/.test(name)) tags.push('标普')
  if (/科技|互联|半导体|芯片|人工智能|新能源|医药|消费|白酒|证券|军工/.test(name)) tags.push('主题')
  if (/指数|ETF联接|联接/.test(name)) tags.push('指数')
  if (/债|货币|短债|纯债/.test(name + type)) tags.push('固收')
  return { isOverseas, tags }
}
