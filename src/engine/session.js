// ============================================================
// 交易时段：中国 A 股 + 美股
// ============================================================

const NY = 'America/New_York'
const SH = 'Asia/Shanghai'

const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

function partsInTz(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const weekday = parts.find((p) => p.type === 'weekday')?.value
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0)
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0)
  return { weekday: weekday ? WEEKDAY[weekday] : 0, minutes: hour * 60 + minute }
}

/** 美股会话 */
export function getUsSession(date = new Date()) {
  const { weekday, minutes } = partsInTz(date, NY)
  const isWeekday = weekday >= 1 && weekday <= 5
  if (isWeekday && minutes >= 240 && minutes < 570) return 'preMarket'
  if (isWeekday && minutes >= 570 && minutes < 960) return 'regular'
  if (isWeekday && minutes >= 960 && minutes < 1200) return 'postMarket'
  if (
    (weekday >= 1 && weekday <= 4 && minutes >= 1200) ||
    (weekday >= 2 && weekday <= 5 && minutes < 240) ||
    (weekday === 0 && minutes >= 1200) ||
    (weekday === 1 && minutes < 240)
  )
    return 'overnight'
  return 'closed'
}

/** A股会话（简化，不含节假日库） */
export function getCnSession(date = new Date()) {
  const { weekday, minutes } = partsInTz(date, SH)
  if (weekday === 0 || weekday === 6) return 'closed'
  // 盘前集合 9:15-9:30 视作盘前；9:30-11:30 13:00-15:00 盘中
  if (minutes >= 555 && minutes < 570) return 'preMarket'
  if ((minutes >= 570 && minutes < 690) || (minutes >= 780 && minutes < 900)) return 'regular'
  if (minutes >= 900 && minutes < 960) return 'postMarket'
  return 'closed'
}

const US_LABEL = {
  preMarket: '美股盘前',
  regular: '美股盘中',
  postMarket: '美股盘后',
  overnight: '美股夜盘',
  closed: '美股休市',
}
const CN_LABEL = {
  preMarket: 'A股盘前',
  regular: 'A股盘中',
  postMarket: 'A股盘后',
  overnight: 'A股休市',
  closed: 'A股休市',
}

export function getSessionLabel(session, market = 'us') {
  return (market === 'cn' ? CN_LABEL : US_LABEL)[session] || '休市'
}

export function getSessionMeta(date = new Date()) {
  const us = getUsSession(date)
  const cn = getCnSession(date)
  const active = cn === 'regular' || us === 'regular' || us === 'preMarket' || us === 'postMarket' || us === 'overnight'
  return {
    us: { session: us, label: getSessionLabel(us, 'us') },
    cn: { session: cn, label: getSessionLabel(cn, 'cn') },
    // 列表「实时」文案优先：A股交易中显示 A股盘中，否则美股会话
    primary: cn === 'regular' ? { market: 'cn', session: cn, label: getSessionLabel(cn, 'cn') } : { market: 'us', session: us, label: getSessionLabel(us, 'us') },
    active,
    asOf: date.toISOString(),
    suggestedRefreshSec: active ? 30 : 180,
  }
}
