// Date helpers shared by the client and the server.
// Dates are stored as calendar days ("YYYY-MM-DD") so that time zones
// never shift someone's count by a day.

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

export function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY.test(value)) return false
  const [y, m, d] = value.split("-").map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

/** Days since 1970-01-01 for a "YYYY-MM-DD" key. */
export function dayNumber(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000)
}

/** Today's date in the viewer's own time zone. */
export function todayKey(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

/** Today's date in UTC (used on the server). */
export function utcTodayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

/** Whole days sober from the start date up to `today` (never negative). */
export function daysSober(startDate: string | null | undefined, today: string = todayKey()): number {
  if (!startDate || !isDateKey(startDate)) return 0
  return Math.max(0, dayNumber(today) - dayNumber(startDate))
}
