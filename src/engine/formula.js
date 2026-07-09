// ============================================================
// 最佳估值融合（基估宝多源思想 + 蓝猫持仓加权 + fundgz）
// ============================================================

export function holdingsWeightedChange(holdings = [], opts = {}) {
  const { fillUncoveredWith = null, fxChangePercent = null } = opts
  let weightedSum = 0
  let coverage = 0
  let sampleCount = 0
  for (const h of holdings) {
    const w = Number(h.weight)
    const cp = h.changePercent
    if (!Number.isFinite(w) || w <= 0) continue
    if (cp == null || !Number.isFinite(Number(cp))) continue
    weightedSum += w * Number(cp)
    coverage += w
    sampleCount += 1
  }
  if (sampleCount === 0 && fillUncoveredWith == null) {
    return { changePercent: null, coverageWeight: 0, sampleCount: 0, formula: 'unavailable' }
  }
  let change = weightedSum / 100
  if (fillUncoveredWith != null && Number.isFinite(fillUncoveredWith) && coverage < 100) {
    change += (Math.max(0, 100 - coverage) * Number(fillUncoveredWith)) / 100
  }
  if (fxChangePercent != null && Number.isFinite(fxChangePercent)) change += Number(fxChangePercent)
  return {
    changePercent: round4(change),
    coverageWeight: round2(coverage),
    sampleCount,
    formula: fillUncoveredWith != null ? 'holdings_weighted+index_fill' : 'holdings_weighted',
  }
}

export function estimateNav(baseNav, changePercent) {
  const nav = Number(baseNav)
  const cp = Number(changePercent)
  if (!Number.isFinite(nav) || !Number.isFinite(cp)) return null
  return round4(nav * (1 + cp / 100))
}

/**
 * 最佳融合估值
 * @param {{holdingsCp?:number|null, holdingsCoverage?:number, fundgzCp?:number|null, indexCp?:number|null, officialDayCp?:number|null}} p
 */
export function bestValuation(p = {}) {
  const { holdingsCp = null, holdingsCoverage = 0, fundgzCp = null, indexCp = null, officialDayCp = null } = p
  const parts = []
  const cov = Number(holdingsCoverage) || 0

  // 覆盖率越高，持仓模型越可信
  if (holdingsCp != null && Number.isFinite(holdingsCp) && cov > 0) {
    const w = cov >= 60 ? 0.72 : cov >= 35 ? 0.55 : 0.35
    parts.push({ value: holdingsCp, weight: w, source: 'holdings_weighted' })
  }
  if (fundgzCp != null && Number.isFinite(fundgzCp)) {
    // fundgz 始终保留一定权重（行业默认源）
    const w = cov >= 60 ? 0.22 : 0.4
    parts.push({ value: fundgzCp, weight: w, source: 'eastmoney_fundgz' })
  }
  if (indexCp != null && Number.isFinite(indexCp) && cov < 50) {
    parts.push({ value: indexCp, weight: 0.12, source: 'index_proxy' })
  }

  const fused = fuseEstimates(parts)
  // 若完全没有数据，回退官方日涨跌
  if (fused.changePercent == null && officialDayCp != null) {
    return {
      changePercent: round4(officialDayCp),
      sources: ['official_day_change'],
      confidence: 'low',
      parts,
    }
  }

  // 置信度
  let confidence = 'low'
  if (parts.some((x) => x.source === 'holdings_weighted') && cov >= 50 && fundgzCp != null) confidence = 'high'
  else if (fundgzCp != null || (holdingsCp != null && cov >= 30)) confidence = 'medium'

  return {
    changePercent: fused.changePercent,
    sources: fused.sources,
    confidence,
    parts,
  }
}

export function fuseEstimates(parts = []) {
  let num = 0
  let den = 0
  const used = []
  for (const p of parts) {
    if (p?.value == null || !Number.isFinite(Number(p.value))) continue
    const w = Number(p.weight) || 0
    if (w <= 0) continue
    num += Number(p.value) * w
    den += w
    used.push(p.source || 'unknown')
  }
  if (den <= 0) return { changePercent: null, sources: [] }
  return { changePercent: round4(num / den), sources: used }
}

export function round4(n) {
  return Math.round(Number(n) * 10000) / 10000
}
export function round2(n) {
  return Math.round(Number(n) * 100) / 100
}

export function parseLimitFromMark(text = '') {
  if (!text) return null
  const m = String(text).match(/(\d+(?:\.\d+)?)\s*万/)
  if (m) return Number(m[1]) * 10000
  const m2 = String(text).match(/(\d+(?:\.\d+)?)\s*元/)
  if (m2) return Number(m2[1])
  if (/暂停申购|停止申购/.test(text)) return 0
  return null
}

export function formatLimit(amount, status) {
  if (status && /暂停/.test(status)) return '暂停申购'
  if (amount == null) return '--'
  if (amount >= 1e10) return '基本不限'
  if (amount >= 10000) return `${round4(amount / 10000)}万元`
  return `${amount}元`
}
