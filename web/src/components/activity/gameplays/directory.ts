import type { ActivityDirectoryItemDto as Entry } from '@/stores/activity-center'

const year = 365 * 86400000
const timeZone = 'Asia/Shanghai'
const date = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', timeZone })
const fullDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone })
const dateYear = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', timeZone })
const month = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', timeZone })

function valid(time: number | null): time is number {
  return !!time && time > 0 && Number.isFinite(new Date(time).getTime())
}

function isNewbie(entry: Entry) {
  return entry.activityIds.some(id => id === '2026092200' || id === '2026092201')
}

export function activityGroup(entry: Entry, now: number) {
  const { startTime, endTime, gameplayKey } = entry
  if (valid(endTime) && now >= endTime)
    return 'past'
  if (valid(startTime) && now < startTime)
    return 'upcoming'
  if (gameplayKey)
    return 'available'
  if (isNewbie(entry) || (valid(startTime) && valid(endTime) && endTime - startTime > year))
    return 'standing'
  return 'game'
}

export function directoryAction(entry: Entry, now: number) {
  if (activityGroup(entry, now) === 'available')
    return 'open'
  return entry.rules?.paragraphs.length ? 'rules' : 'none'
}

export function activityPeriod(entry: Entry, now: number) {
  const { startTime, endTime } = entry
  if (activityGroup(entry, now) === 'standing')
    return isNewbie(entry) ? '新手签到、开园特权与引导奖励' : '长期开放'
  // 结束时刻不含在活动期内。午夜结束的活动显示最后可参与的日期。
  const lastDay = valid(endTime) ? endTime - 1 : null
  const format = valid(startTime) && valid(lastDay) && dateYear.format(startTime) === dateYear.format(lastDay)
    ? date
    : fullDate
  if (valid(startTime) && now < startTime)
    return `${format.format(startTime)} 开始`
  if (valid(endTime) && now < endTime && endTime - now <= 86400000) {
    const minutes = Math.ceil((endTime - now) / 60000)
    return minutes < 60 ? `还剩 ${minutes} 分钟` : `还剩 ${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
  }
  if (valid(startTime) && valid(lastDay))
    return `${format.format(startTime)} – ${format.format(lastDay)}`
  if (valid(lastDay))
    return `${fullDate.format(lastDay)} 结束`
  return valid(startTime) ? `${fullDate.format(startTime)} 起` : '活动时间待定'
}

const titles = { available: '进行中', upcoming: '即将开始', game: '游戏内活动', standing: '常驻福利' } as const
const order = Object.keys(titles) as Array<keyof typeof titles>

export function groupActivities(activities: Entry[], now: number, search = '') {
  const query = search.trim().toLowerCase()
  const groups: Record<keyof typeof titles, Entry[]> = { available: [], upcoming: [], game: [], standing: [] }
  const editions = new Map<string, Set<string>>()
  const history = new Map<string, Entry>()
  // 同名复刻各自拥有操作 ID。只在已结束的时间表中合并同名、同期开启和结束的子活动。
  for (const row of activities) {
    const entry = row.gameplayKey === 'pet' ? { ...row, name: '萌宠日记' } : row
    const group = activityGroup(entry, now)
    const period = `${entry.startTime}|${entry.endTime}`
    const dates = editions.get(entry.name) || new Set<string>()
    dates.add(period)
    editions.set(entry.name, dates)
    if (group === 'past') {
      const key = `${entry.name}|${period}`
      const previous = history.get(key)
      const ids = new Set([...(previous?.activityIds || []), ...entry.activityIds, entry.id])
      history.set(key, { ...(previous?.rules && !entry.rules ? previous : entry), activityIds: [...ids] })
    }
    else {
      groups[group].push(entry)
    }
  }
  function matches(entry: Entry) {
    return !query || entry.name.toLowerCase().includes(query) || entry.id.includes(query) || entry.activityIds.some(id => id.includes(query))
  }
  const sections = order.map(key => ({
    key,
    title: titles[key],
    rows: groups[key].filter(matches).sort((a, b) => key === 'upcoming'
      ? Number(a.startTime) - Number(b.startTime)
      : (a.endTime || Infinity) - (b.endTime || Infinity)),
  })).filter(section => section.rows.length > 0)
  const past = [...history.values()].filter(matches).sort((a, b) => Number(b.endTime) - Number(a.endTime))
  const months = new Map<string, Entry[]>()
  for (const row of past) {
    const label = month.format(row.endTime!)
    const rows = months.get(label) || []
    rows.push(row)
    months.set(label, rows)
  }
  return { sections, months, pastCount: past.length, editions }
}
