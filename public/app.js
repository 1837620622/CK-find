// FundX — X 信息流 + 股市终端
const state = {
  cat: 'all',
  mode: 'realtime',
  q: '',
  page: 1,
  pageSize: 40,
  total: 0,
  totalPages: 1,
  funds: [],
  stats: {},
}

const TITLES = {
  all: '全部基金',
  overseas: '海外基金',
  hot: '热门基金',
  cn: '中国基金',
}
const SUBS = {
  all: '全球实时估值信息流',
  overseas: 'QDII · 美股 · 港股 · 全球配置',
  hot: '近一年热度 / 涨幅关注',
  cn: 'A 股场外开放式基金',
}

const $ = (id) => document.getElementById(id)

const ICO = {
  chart: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M3.5 18.49l6-6.01 4 4L22 6.92l-1.41-1.41-7.09 7.97-4-4L2 16.99z"/></svg>`,
  share: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 2.92-2.92-1.31-2.92-2.92-2.92z"/></svg>`,
  detail: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/></svg>`,
  empty: `<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z"/></svg>`,
}

init()

async function init() {
  bind()
  showSkeleton()
  await Promise.all([loadSession(), loadIndices(), loadFunds()])
  // 免费档：90s 一轮；每 2 轮才写一次 KV 分片
  let tick = 0
  setInterval(() => {
    tick += 1
    loadIndices()
    loadFunds({ silent: true })
    loadSession()
    if (tick % 2 === 0) fetch('/api/refresh').catch(() => {})
  }, 90_000)
  ;[2000, 12000].forEach((ms) => setTimeout(() => fetch('/api/refresh').catch(() => {}), ms))
}

function bind() {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'))
      btn.classList.add('active')
      state.cat = btn.dataset.cat
      state.page = 1
      $('pageTitle').textContent = TITLES[state.cat] || '基金'
      $('pageSub').textContent = SUBS[state.cat] || ''
      loadFunds()
    })
  })
  document.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.chip').forEach((b) => b.classList.remove('active'))
      btn.classList.add('active')
      state.mode = btn.dataset.mode
      renderFunds()
      renderTrends()
    })
  })
  let t
  $('search').addEventListener('input', (e) => {
    clearTimeout(t)
    t = setTimeout(() => {
      state.q = e.target.value.trim()
      state.page = 1
      loadFunds()
    }, 280)
  })
  const refresh = async (full = false) => {
    const btns = [$('btnRefresh'), $('btnRefreshTop')].filter(Boolean)
    btns.forEach((b) => (b.disabled = true))
    try {
      if (full) await fetch('/api/refresh?full=1').catch(() => {})
      else await fetch('/api/refresh').catch(() => {})
      await loadFunds({ refresh: full })
      await loadIndices()
      toast(full ? '全量清单已重建' : '估值已刷新')
    } finally {
      btns.forEach((b) => (b.disabled = false))
    }
  }
  $('btnRefresh')?.addEventListener('click', () => refresh(true))
  $('btnRefreshTop')?.addEventListener('click', () => refresh(false))
  $('btnPrev').addEventListener('click', () => {
    if (state.page > 1) {
      state.page--
      loadFunds()
      scrollTop()
    }
  })
  $('btnNext').addEventListener('click', () => {
    if (state.page < state.totalPages) {
      state.page++
      loadFunds()
      scrollTop()
    }
  })
  $('drawerMask').addEventListener('click', closeDrawer)
  $('dClose').addEventListener('click', closeDrawer)
  $('limitsMask').addEventListener('click', closeLimits)
  $('limitsClose').addEventListener('click', closeLimits)
  $('btnLimits').addEventListener('click', openLimits)
  $('btnAbout')?.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openAbout()
  })
  $('btnAboutTop')?.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openAbout()
  })
  $('aboutMask')?.addEventListener('click', closeAbout)
  $('aboutClose')?.addEventListener('click', closeAbout)
  $('aboutOk')?.addEventListener('click', closeAbout)
  // 弹窗内点击不冒泡到 mask
  $('aboutModal')?.addEventListener('click', (e) => e.stopPropagation())
  // Esc 关闭
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAbout()
      closeDrawer()
      closeLimits()
    }
  })
}

function scrollTop() {
  document.querySelector('.timeline')?.scrollTo?.({ top: 0, behavior: 'smooth' })
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

async function loadSession() {
  try {
    const s = await api('/api/session')
    const pill = $('sessionPill')
    const text = pill.querySelector('.session-text') || pill
    if (text.classList?.contains('session-text')) {
      text.textContent = `${s.cn?.label || 'A股'} · ${s.us?.label || '美股'}`
    } else {
      pill.innerHTML = `<span class="live-dot"></span><span class="session-text">${esc(s.cn?.label || '')} · ${esc(s.us?.label || '')}</span>`
    }
    pill.classList.toggle('live', !!s.active)
  } catch (_) {}
}

async function loadIndices() {
  try {
    const data = await api('/api/indices')
    const list = data.indices || []
    state.indices = list
    if (!list.length) {
      $('indices').innerHTML = indexSkeleton()
      return
    }
    $('indices').innerHTML = list
      .map((i) => {
        const cls = pctClass(i.changePercent)
        const mkt = i.market || 'cn'
        return `<div class="idx ${cls}" title="${esc(i.label)}">
          <div class="idx-top">
            <div class="name">${esc(i.label)}</div>
            <span class="mkt ${esc(mkt)}">${esc(String(mkt).toUpperCase())}</span>
          </div>
          <div class="price">${fmtNum(i.price, 2)}</div>
          <div class="chg ${cls}">${fmtPct(i.changePercent)}</div>
        </div>`
      })
      .join('')
    renderTicker(list)
  } catch {
    $('indices').innerHTML = indexSkeleton()
  }
}

function renderTicker(list) {
  const track = $('tickerTrack')
  if (!track || !list?.length) return
  const items = list
    .map((i) => {
      const cls = pctClass(i.changePercent)
      return `<span class="ticker-item">
        <span class="t-name">${esc(i.label)}</span>
        <span class="t-px">${fmtNum(i.price, 2)}</span>
        <span class="${cls}">${fmtPct(i.changePercent)}</span>
      </span>`
    })
    .join('')
  // 复制两份保证无缝滚动
  track.innerHTML = items + items
}

function indexSkeleton() {
  return Array.from({ length: 6 }, () => `<div class="idx"><div class="sk line w60"></div><div class="sk line w40" style="margin-top:8px"></div></div>`).join('')
}

function showSkeleton() {
  $('fundList').innerHTML = Array.from({ length: 6 }, () => `
    <div class="skeleton-post">
      <div class="sk av"></div>
      <div style="flex:1">
        <div class="sk line w60"></div>
        <div class="sk line w40"></div>
        <div class="sk line w80"></div>
      </div>
    </div>`).join('')
}

async function loadFunds({ refresh = false, silent = false } = {}) {
  if (!silent) showSkeleton()
  try {
    const params = new URLSearchParams({
      cat: state.cat,
      page: String(state.page),
      pageSize: String(state.pageSize),
    })
    if (state.q) params.set('q', state.q)
    if (refresh) params.set('refresh', '1')
    const data = await api(`/api/funds?${params}`)
    state.funds = data.funds || []
    state.total = data.total || 0
    state.totalPages = data.totalPages || 1
    state.stats = data.stats || {}
    const banner = $('buildBanner')
    if (banner) {
      const show = !!(data.building || data.note?.includes('后台'))
      banner.hidden = !show
      if (show && $('buildText')) {
        $('buildText').textContent = data.note || '后台同步榜单与估值中…'
      }
    }
    renderFunds()
    renderMeta(data)
    renderTrends()
  } catch (e) {
    $('fundList').innerHTML = emptyState('加载失败', e.message)
  }
}

function renderMeta(data) {
  const st = state.stats
  setText('statCurrent', String(state.total))
  setText('statAll', String(st.all ?? '—'))
  setText('statOverseas', String(st.overseas ?? '—'))
  setText('statHot', String(st.hot ?? '—'))
  setText('statValued', String(st.withEstimate ?? 0))
  setText('statUpdate', data.updatedAt ? fmtTime(data.updatedAt) : '—')
  setText('pageInfo', `${state.page} / ${state.totalPages}`)
  $('btnPrev').disabled = state.page <= 1
  $('btnNext').disabled = state.page >= state.totalPages
}

function setText(id, v) {
  const el = $(id)
  if (el) el.textContent = v
}

function pickChange(f) {
  if (state.mode === 'close') return f.closeChange
  if (state.mode === 'today') return f.todayChange ?? f.realtimeChange
  return f.realtimeChange ?? f.closeChange
}

function barWidth(cp) {
  if (cp == null || Number.isNaN(Number(cp))) return 0
  return Math.min(100, Math.abs(Number(cp)) * 8)
}

function renderFunds() {
  const list = state.funds
  if (!list.length) {
    $('fundList').innerHTML = emptyState('暂无结果', '换个分类、口径或关键词试试')
    return
  }
  $('fundList').innerHTML = list
    .map((f, idx) => {
      const cp = pickChange(f)
      const cls = pctClass(cp)
      const av = (f.name || f.code || '?').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').slice(0, 1) || 'F'
      const limit = f.dailyLimitDisplay || f.purchaseStatus
      const delay = Math.min(idx * 0.02, 0.24)
      return `<article class="post" data-code="${esc(f.code)}" style="animation-delay:${delay}s">
        <div class="avatar mono-av" aria-hidden="true">${fundAvatarSvg(f.code, f.name)}</div>
        <div class="post-body">
          <div class="post-hd">
            <div class="post-id">
              <div class="post-name">${esc(f.name)}</div>
              <div class="post-code">$${esc(f.code)} · ${esc(shortSource(f.source))}</div>
            </div>
            <div class="post-side">
              <div class="post-nav-col">
                <div class="post-nav-label">净值</div>
                <div class="post-nav-val">${fmtNum(f.nav)}</div>
              </div>
              <div class="post-chg-col">
                <div class="post-session">${esc(modeLabel())}</div>
                <div class="post-pct ${cls}">${fmtPct(cp)}</div>
              </div>
            </div>
          </div>
          <div class="bar-wrap" aria-hidden="true"><div class="bar ${cls}" style="width:${barWidth(cp)}%"></div></div>
          <div class="tags">${(f.tags || []).slice(0, 5).map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}</div>
          <div class="post-meta">
            <span class="meta-item">估 <b>${fmtNum(f.estimateNav)}</b></span>
            ${f.yearChange != null ? `<span class="meta-item">近1年 <b class="${pctClass(f.yearChange)}">${fmtPct(f.yearChange)}</b></span>` : ''}
            ${limit ? `<span class="badge ${limitBadgeClass(f)}">${esc(String(limit))}</span>` : ''}
            ${f.isOverseas ? '<span class="badge blue">海外</span>' : ''}
            ${f.isHot ? '<span class="badge warn">热门</span>' : ''}
          </div>
          <div class="post-actions">
            <button class="act" type="button" data-act="detail" data-code="${esc(f.code)}">${ICO.detail} 详情</button>
            <button class="act" type="button" data-act="copy" data-code="${esc(f.code)}">${ICO.share} 代码</button>
            <button class="act" type="button" data-act="chart">${ICO.chart} ${esc(f.realtimeSession || '行情')}</button>
          </div>
        </div>
      </article>`
    })
    .join('')

  document.querySelectorAll('.post').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-act]')) return
      openDetail(el.dataset.code)
    })
  })
  document.querySelectorAll('[data-act="detail"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      openDetail(btn.dataset.code)
    })
  })
  document.querySelectorAll('[data-act="copy"]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation()
      try {
        await navigator.clipboard.writeText(btn.dataset.code)
        toast(`已复制 ${btn.dataset.code}`)
      } catch {
        toast(btn.dataset.code)
      }
    })
  })
}

function modeLabel() {
  return { realtime: '实时', today: '当日', close: '收盘' }[state.mode] || '实时'
}

function shortSource(s) {
  if (!s) return 'rank'
  if (s.includes('fundgz')) return 'fundgz'
  if (s.includes('holding')) return 'holdings'
  if (s.includes('index')) return 'index'
  if (s.includes('rank')) return 'rank'
  return String(s).slice(0, 12)
}

function renderTrends() {
  const box = $('trendList')
  if (!box) return
  const top = [...state.funds]
    .filter((f) => pickChange(f) != null)
    .sort((a, b) => Math.abs(pickChange(b) || 0) - Math.abs(pickChange(a) || 0))
    .slice(0, 8)
  if (!top.length) {
    box.innerHTML = '<li class="muted">暂无波动数据</li>'
    return
  }
  box.innerHTML = top
    .map((f) => {
      const cp = pickChange(f)
      return `<li>
        <span class="t-name" title="${esc(f.name)}">${esc((f.name || '').slice(0, 12))}</span>
        <span class="t-pct ${pctClass(cp)}">${fmtPct(cp)}</span>
      </li>`
    })
    .join('')
}

function emptyState(title, desc) {
  return `<div class="empty">
    <div class="empty-ico">${ICO.empty}</div>
    <h3>${esc(title)}</h3>
    <p>${esc(desc || '')}</p>
  </div>`
}

async function openDetail(code) {
  openDrawer()
  $('dTitle').textContent = '计算中…'
  $('dSub').textContent = code
  $('dAvatar').textContent = (code || 'F').slice(0, 1)
  $('dBody').innerHTML = `<div class="empty"><div class="sk line w60" style="margin:0 auto 8px"></div><div class="sk line w40" style="margin:0 auto"></div></div>`
  try {
    const d = await api(`/api/funds/${code}`)
    $('dTitle').textContent = d.name || code
    $('dSub').textContent = `${d.code} · ${d.fundType || '—'} · ${d.managerCompany || '—'}`
    if ($('dAvatar')) $('dAvatar').innerHTML = fundAvatarSvg(d.code, d.name)
    const pe = d.previousTradingDayEstimate || {}
    const te = d.todayEstimate || {}
    const re = d.realtimeEstimate || {}
    const lim = d.purchaseLimit || {}
    const holds = d.holdings || []
    const conf = d.formula?.confidence || '—'

    $('dBody').innerHTML = `
      <div class="kv">
        <div class="cell"><div class="label">收盘</div><div class="value ${pctClass(pe.changePercent)}">${fmtPct(pe.changePercent)}</div></div>
        <div class="cell"><div class="label">当日</div><div class="value ${pctClass(te.changePercent)}">${fmtPct(te.changePercent)}</div></div>
        <div class="cell"><div class="label">${esc(re.label || '实时')}</div><div class="value ${pctClass(re.changePercent)}">${fmtPct(re.changePercent)}</div></div>
        <div class="cell"><div class="label">置信度</div><div class="value" style="font-size:1rem">${esc(conf)}</div></div>
      </div>
      <div class="section-title">限购状态</div>
      <div class="limit-box">
        <div><b>${esc(lim.purchaseStatus || '—')}</b> · 赎回 ${esc(lim.redeemStatus || '—')}</div>
        <div class="muted">单日限额 <b>${esc(lim.dailyLimitDisplay || '—')}</b> · 起购 ${lim.minPurchaseAmount ?? '—'} 元</div>
        <div class="muted">${esc(lim.mark || '')}</div>
      </div>
      <div class="section-title">净值信息</div>
      <div class="muted">单位净值 <b>${fmtNum(d.nav)}</b>（${esc(d.navDate || '—')}）· 估算净值 <b>${fmtNum(re.nav)}</b> · 规模 ${esc(d.scale || '—')}</div>
      <div class="section-title">估值公式</div>
      <div class="muted formula-box">
        ${esc(d.formula?.primary || '')}<br/>
        持仓：${esc(d.formula?.holdings || '')}<br/>
        融合：${esc((d.formula?.fused || []).join(' + ') || '—')} · 覆盖 ${re.coverageWeight ?? '—'}% · 指数补全 ${fmtPct(d.formula?.indexFill)}
      </div>
      <div class="section-title">重仓明细 ${holds.length}</div>
      ${
        holds.length
          ? `<div class="table-wrap"><table class="hold-table"><thead><tr><th>名称</th><th class="num">权重</th><th class="num">涨跌</th></tr></thead><tbody>
          ${holds
            .slice(0, 30)
            .map(
              (h) => `<tr>
              <td><span class="hold-name">${esc(h.stockName)}</span> <span class="muted mono">${esc(h.stockCode || '')}</span></td>
              <td class="num">${fmtNum(h.weight)}%</td>
              <td class="num ${pctClass(h.changePercent)}">${fmtPct(h.changePercent)}</td>
            </tr>`,
            )
            .join('')}
        </tbody></table></div>`
          : `<div class="muted">暂无持仓明细（指数联接可能只披露 ETF）</div>`
      }
      <p class="muted footer-note">更新 ${fmtTime(d.updatedAt)} · 仅供参考，不构成投资建议</p>
    `
  } catch (e) {
    $('dBody').innerHTML = emptyState('详情失败', e.message)
  }
}

async function openLimits() {
  $('limitsMask').hidden = false
  $('limitsDrawer').classList.add('open')
  $('limitsBody').innerHTML = emptyState('加载中', '正在读取限购缓存…')
  try {
    const data = await api(`/api/limits?cat=${state.cat === 'all' ? 'overseas' : state.cat}`)
    $('limitsSummary').textContent = `共 ${data.count || 0} 条 · 点卡片可拉最新`
    const items = data.items || []
    if (!items.length) {
      $('limitsBody').innerHTML = emptyState('暂无缓存', '打开基金详情后会写入限购数据')
      return
    }
    $('limitsBody').innerHTML = items
      .map(
        (it) => `<div class="limit-row">
        <div>
          <div class="post-name">${esc(it.name)}</div>
          <div class="post-code">$${esc(it.code)} · ${esc(it.purchaseStatus || '')}</div>
        </div>
        <div class="post-pct flat" style="font-size:1rem">${esc(it.dailyLimitDisplay || '—')}</div>
      </div>`,
      )
      .join('')
  } catch (e) {
    $('limitsBody').innerHTML = emptyState('失败', e.message)
  }
}

function openDrawer() {
  $('drawerMask').hidden = false
  $('drawer').classList.add('open')
  document.body.style.overflow = 'hidden'
}
function closeDrawer() {
  $('drawerMask').hidden = true
  $('drawer').classList.remove('open')
  document.body.style.overflow = ''
}
function closeLimits() {
  $('limitsMask').hidden = true
  $('limitsDrawer').classList.remove('open')
  document.body.style.overflow = ''
}

function openAbout() {
  const mask = $('aboutMask')
  const modal = $('aboutModal')
  if (!mask || !modal) return
  mask.hidden = false
  modal.hidden = false
  mask.setAttribute('aria-hidden', 'false')
  modal.setAttribute('aria-hidden', 'false')
  document.body.style.overflow = 'hidden'
  // 焦点落到关闭按钮，避免焦点锁死
  queueMicrotask(() => $('aboutClose')?.focus?.())
}
function closeAbout(e) {
  if (e) {
    e.preventDefault?.()
    e.stopPropagation?.()
  }
  const mask = $('aboutMask')
  const modal = $('aboutModal')
  if (mask) {
    mask.hidden = true
    mask.setAttribute('aria-hidden', 'true')
  }
  if (modal) {
    modal.hidden = true
    modal.setAttribute('aria-hidden', 'true')
  }
  document.body.style.overflow = ''
}

function toast(msg) {
  const el = $('toast')
  if (!el) return
  el.hidden = false
  el.textContent = msg
  clearTimeout(toast._t)
  toast._t = setTimeout(() => {
    el.hidden = true
  }, 2200)
}

// 供 HTML onclick 兜底（避免绑定失败时关不掉）
window.__closeAbout = closeAbout
window.__openAbout = openAbout

async function api(path) {
  let res
  try {
    res = await fetch(path, { headers: { Accept: 'application/json' } })
  } catch (e) {
    throw new Error('网络异常，请检查连接后重试')
  }
  const text = await res.text()
  // CF / Vercel 超时或网关错误常返回 HTML，避免直接把 DOCTYPE 甩给用户
  const trimmed = (text || '').trim()
  if (!trimmed) throw new Error(`空响应 HTTP ${res.status}`)
  if (trimmed.startsWith('<!') || trimmed.startsWith('<html') || trimmed.includes('ie6 oldie')) {
    throw new Error(
      res.status >= 500 || res.status === 524 || res.status === 504
        ? '服务繁忙或超时，请稍后点「刷新」重试'
        : '接口返回了错误页（可能域名未指向 Workers）。请使用 workers.dev 或检查 DNS',
    )
  }
  let data
  try {
    data = JSON.parse(trimmed)
  } catch {
    throw new Error(`响应不是 JSON（HTTP ${res.status}）：${trimmed.slice(0, 80)}`)
  }
  if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`)
  return data
}

function pctClass(v) {
  if (v == null || Number.isNaN(Number(v))) return 'flat'
  if (Number(v) > 0) return 'up'
  if (Number(v) < 0) return 'down'
  return 'flat'
}
function fmtPct(v) {
  if (v == null || Number.isNaN(Number(v))) return '--'
  const n = Number(v)
  return (n > 0 ? '+' : '') + n.toFixed(2) + '%'
}
function fmtNum(v, digits = 4) {
  if (v == null || Number.isNaN(Number(v))) return '--'
  return Number(v).toLocaleString('zh-CN', { maximumFractionDigits: digits })
}
function fmtTime(iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  } catch {
    return iso
  }
}
function limitBadgeClass(f) {
  const s = String(f.purchaseStatus || f.dailyLimitDisplay || '')
  if (/暂停/.test(s)) return 'danger'
  if (/限大额|限制/.test(s)) return 'warn'
  if (/开放/.test(s)) return 'ok'
  return ''
}
function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function avatarHue(code) {
  let h = 0
  const s = String(code || '0')
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360
  return h
}

/** 精致 monogram 头像：圆角标 + 渐变 + 微型走势 + 首字 */
function fundAvatarSvg(code, name) {
  const letter = String(name || code || 'F')
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '')
    .slice(0, 1) || 'F'
  const hue = avatarHue(code)
  const h2 = (hue + 38) % 360
  const id = `g${String(code || 'x').replace(/\W/g, '')}${hue}`
  // 轻微不同的折线，避免所有头像一模一样
  const y1 = 40 + (hue % 5)
  const y2 = 34 - (hue % 4)
  const y3 = 36 + ((hue * 3) % 5)
  const y4 = 24 - (hue % 6)
  const y5 = 18 + (hue % 3)
  return `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" role="img">
    <defs>
      <linearGradient id="${id}" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
        <stop stop-color="hsl(${hue},72%,46%)"/>
        <stop offset="1" stop-color="hsl(${h2},68%,36%)"/>
      </linearGradient>
    </defs>
    <rect x="1" y="1" width="62" height="62" rx="16" fill="url(#${id})"/>
    <path d="M12 ${y1} L22 ${y2} L30 ${y3} L40 ${y4} L52 ${y5}" fill="none" stroke="#fff" stroke-opacity="0.28" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="52" cy="${y5}" r="2.4" fill="#fff" fill-opacity="0.45"/>
    <text x="32" y="38" text-anchor="middle" font-size="24" font-weight="800"
      font-family="system-ui,-apple-system,PingFang SC,sans-serif"
      fill="#fff" fill-opacity="0.96">${esc(letter)}</text>
  </svg>`
}
