import { getSupabase } from "./supabase"
import { dayNumber, isDateKey, utcTodayKey } from "../sobriety"

// Data lives in the Supabase table `sober_users` (see supabase/migrations).
// The leaderboard is ordered by sobriety start date, so rankings stay correct
// every day without any recalculation.
const TABLE = "sober_users"
const MAX_CHECKIN_DATES = 2000

export interface Profile {
  username: string | null
  displayName: string | null
  pfpUrl: string | null
}

export interface SoberUser extends Profile {
  fid: number
  sobrietyStartDate: string
  checkinDates: string[]
  lastCheckin: string | null
  totalCheckins: number
  totalPoints: number
  showOnLeaderboard: boolean
}

export interface LeaderboardEntry extends Profile {
  rank: number
  fid: number
  sobrietyStartDate: string
  totalCheckins: number
}

interface Row {
  fid: number
  username: string | null
  display_name: string | null
  pfp_url: string | null
  sobriety_start_date: string
  checkin_dates: string[] | null
  last_checkin: string | null
  total_checkins: number
  total_points: number
  show_on_leaderboard: boolean
}

export class ValidationError extends Error {}

function toUser(row: Row): SoberUser {
  return {
    fid: Number(row.fid),
    username: row.username,
    displayName: row.display_name,
    pfpUrl: row.pfp_url,
    sobrietyStartDate: row.sobriety_start_date,
    checkinDates: [...(row.checkin_dates ?? [])].sort(),
    lastCheckin: row.last_checkin,
    totalCheckins: row.total_checkins,
    totalPoints: row.total_points,
    showOnLeaderboard: row.show_on_leaderboard,
  }
}

function fail(error: { message: string }): never {
  throw new Error(`Database error: ${error.message}`)
}

/** A client date may be at most one day ahead of UTC (time zones east of UTC). */
export function assertNotFuture(dateKey: string) {
  if (dayNumber(dateKey) > dayNumber(utcTodayKey()) + 1) {
    throw new ValidationError("Date cannot be in the future")
  }
}

function cleanString(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim().slice(0, max)
  return trimmed || null
}

export function cleanProfile(input: unknown): Profile {
  const p = (input ?? {}) as Record<string, unknown>
  const pfpUrl = cleanString(p.pfpUrl, 500)
  return {
    username: cleanString(p.username, 64),
    displayName: cleanString(p.displayName, 64),
    pfpUrl: pfpUrl && pfpUrl.startsWith("https://") ? pfpUrl : null,
  }
}

export async function getUser(fid: number): Promise<SoberUser | null> {
  const { data, error } = await getSupabase().from(TABLE).select("*").eq("fid", fid).maybeSingle<Row>()
  if (error) fail(error)
  return data ? toUser(data) : null
}

export interface UpsertInput {
  sobrietyStartDate?: unknown
  showOnLeaderboard?: unknown
  profile?: unknown
  /** Data saved on the device by the old version of the app, uploaded once. */
  importLocal?: unknown
}

export async function upsertUser(fid: number, input: UpsertInput): Promise<SoberUser> {
  const existing = await getUser(fid)

  const changes: Partial<Row> & { updated_at: string } = { updated_at: new Date().toISOString() }

  if (input.sobrietyStartDate !== undefined) {
    if (!isDateKey(input.sobrietyStartDate)) throw new ValidationError("Invalid start date")
    assertNotFuture(input.sobrietyStartDate)
    changes.sobriety_start_date = input.sobrietyStartDate
  }
  if (!existing && !changes.sobriety_start_date) {
    throw new ValidationError("A sobriety start date is required")
  }

  if (input.profile !== undefined) {
    const profile = cleanProfile(input.profile)
    changes.username = profile.username
    changes.display_name = profile.displayName
    changes.pfp_url = profile.pfpUrl
  }

  if (typeof input.showOnLeaderboard === "boolean") changes.show_on_leaderboard = input.showOnLeaderboard

  // One-time import of a returning user's on-device history.
  if (!existing && input.importLocal && typeof input.importLocal === "object") {
    const local = input.importLocal as Record<string, unknown>
    const dates = Array.isArray(local.checkinDates)
      ? [...new Set(local.checkinDates.filter(isDateKey))].sort().slice(-MAX_CHECKIN_DATES)
      : []
    const points = Number(local.totalPoints)
    changes.checkin_dates = dates
    changes.last_checkin = dates.at(-1) ?? null
    changes.total_checkins = dates.length
    changes.total_points = Number.isFinite(points) ? Math.max(0, Math.min(Math.floor(points), 100_000)) : 0
  }

  const db = getSupabase().from(TABLE)
  const { data, error } = existing
    ? await db.update(changes).eq("fid", fid).select("*").single<Row>()
    : await db.insert({ fid, ...changes }).select("*").single<Row>()
  if (error) fail(error)
  return toUser(data)
}

export async function checkIn(fid: number, date: unknown): Promise<SoberUser> {
  if (!isDateKey(date)) throw new ValidationError("Invalid date")
  assertNotFuture(date)
  if (dayNumber(date) < dayNumber(utcTodayKey()) - 1) {
    throw new ValidationError("You can only check in for today")
  }

  const existing = await getUser(fid)
  if (!existing) throw new ValidationError("Set your start date first")
  if (existing.checkinDates.includes(date)) return existing

  // Atomic in the database: returns no row if this date was already counted.
  const { error } = await getSupabase().rpc("sober_checkin", { p_fid: fid, p_date: date })
  if (error) fail(error)
  return (await getUser(fid)) ?? existing
}

export async function getLeaderboard(limit: number, viewerFid: number | null) {
  const supabase = getSupabase()

  const [list, count, viewer] = await Promise.all([
    supabase
      .from(TABLE)
      .select("fid, username, display_name, pfp_url, sobriety_start_date, total_checkins")
      .eq("show_on_leaderboard", true)
      .order("sobriety_start_date", { ascending: true })
      .order("total_checkins", { ascending: false })
      .order("fid", { ascending: true })
      .limit(limit),
    supabase.from(TABLE).select("fid", { count: "exact", head: true }).eq("show_on_leaderboard", true),
    viewerFid ? getUser(viewerFid) : Promise.resolve(null),
  ])
  if (list.error) fail(list.error)
  if (count.error) fail(count.error)

  // Same start date = same days sober = same rank.
  const rows = (list.data ?? []) as Row[]
  const entries: LeaderboardEntry[] = []
  rows.forEach((row, i) => {
    const prev = entries[i - 1]
    entries.push({
      rank: prev && prev.sobrietyStartDate === row.sobriety_start_date ? prev.rank : i + 1,
      fid: Number(row.fid),
      username: row.username,
      displayName: row.display_name,
      pfpUrl: row.pfp_url,
      sobrietyStartDate: row.sobriety_start_date,
      totalCheckins: row.total_checkins,
    })
  })

  let viewerRank: number | null = null
  if (viewer?.showOnLeaderboard) {
    const ahead = await supabase
      .from(TABLE)
      .select("fid", { count: "exact", head: true })
      .eq("show_on_leaderboard", true)
      .lt("sobriety_start_date", viewer.sobrietyStartDate)
    if (ahead.error) fail(ahead.error)
    viewerRank = (ahead.count ?? 0) + 1
  }

  return { entries, totalMembers: count.count ?? 0, viewerRank }
}
