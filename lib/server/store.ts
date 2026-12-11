import { getRedis } from "./redis"
import { dayNumber, isDateKey, utcTodayKey } from "../sobriety"

// Redis layout
//   sober:user:<fid>     JSON record for one Farcaster user
//   sober:leaderboard    sorted set of FIDs; score = start date as a day number,
//                        so the lowest score has been sober the longest. Because
//                        the score is a date, rankings stay correct every day
//                        without any recalculation.
const userKey = (fid: number) => `sober:user:${fid}`
const LEADERBOARD = "sober:leaderboard"

export const POINTS_PER_CHECKIN = 10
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
  createdAt: string
  updatedAt: string
}

export interface LeaderboardEntry extends Profile {
  rank: number
  fid: number
  sobrietyStartDate: string
  totalCheckins: number
}

export class ValidationError extends Error {}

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
  return (await getRedis().get<SoberUser>(userKey(fid))) ?? null
}

async function saveUser(user: SoberUser) {
  const redis = getRedis()
  const tx = redis.multi()
  tx.set(userKey(user.fid), user)
  if (user.showOnLeaderboard) {
    tx.zadd(LEADERBOARD, { score: dayNumber(user.sobrietyStartDate), member: String(user.fid) })
  } else {
    tx.zrem(LEADERBOARD, String(user.fid))
  }
  await tx.exec()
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
  const now = new Date().toISOString()

  let startDate = existing?.sobrietyStartDate ?? null
  if (input.sobrietyStartDate !== undefined) {
    if (!isDateKey(input.sobrietyStartDate)) throw new ValidationError("Invalid start date")
    assertNotFuture(input.sobrietyStartDate)
    startDate = input.sobrietyStartDate
  }
  if (!startDate) throw new ValidationError("A sobriety start date is required")

  const profile = input.profile !== undefined ? cleanProfile(input.profile) : null

  const user: SoberUser = existing ?? {
    fid,
    username: null,
    displayName: null,
    pfpUrl: null,
    sobrietyStartDate: startDate,
    checkinDates: [],
    lastCheckin: null,
    totalCheckins: 0,
    totalPoints: 0,
    showOnLeaderboard: true,
    createdAt: now,
    updatedAt: now,
  }

  user.sobrietyStartDate = startDate
  user.updatedAt = now
  if (profile) Object.assign(user, profile)
  if (typeof input.showOnLeaderboard === "boolean") user.showOnLeaderboard = input.showOnLeaderboard

  // One-time import of a returning user's on-device history.
  if (!existing && input.importLocal && typeof input.importLocal === "object") {
    const local = input.importLocal as Record<string, unknown>
    const dates = Array.isArray(local.checkinDates)
      ? [...new Set(local.checkinDates.filter(isDateKey))].sort().slice(-MAX_CHECKIN_DATES)
      : []
    user.checkinDates = dates
    user.lastCheckin = dates.at(-1) ?? null
    user.totalCheckins = dates.length
    const points = Number(local.totalPoints)
    user.totalPoints = Number.isFinite(points) ? Math.max(0, Math.min(Math.floor(points), 100_000)) : 0
  }

  await saveUser(user)
  return user
}

export async function checkIn(fid: number, date: unknown): Promise<SoberUser> {
  if (!isDateKey(date)) throw new ValidationError("Invalid date")
  assertNotFuture(date)
  if (dayNumber(date) < dayNumber(utcTodayKey()) - 1) {
    throw new ValidationError("You can only check in for today")
  }

  const user = await getUser(fid)
  if (!user) throw new ValidationError("Set your start date first")

  if (!user.checkinDates.includes(date)) {
    user.checkinDates = [...user.checkinDates, date].sort().slice(-MAX_CHECKIN_DATES)
    user.lastCheckin = user.checkinDates.at(-1) ?? date
    user.totalCheckins += 1
    user.totalPoints += POINTS_PER_CHECKIN
    user.updatedAt = new Date().toISOString()
    await saveUser(user)
  }
  return user
}

export async function getLeaderboard(limit: number, viewerFid: number | null) {
  const redis = getRedis()
  const [fids, totalMembers, viewerRank] = await Promise.all([
    redis.zrange<string[]>(LEADERBOARD, 0, limit - 1),
    redis.zcard(LEADERBOARD),
    viewerFid ? redis.zrank(LEADERBOARD, String(viewerFid)) : Promise.resolve(null),
  ])

  const users = fids.length ? await redis.mget<(SoberUser | null)[]>(...fids.map((f) => userKey(Number(f)))) : []

  const entries: LeaderboardEntry[] = users
    .filter((u): u is SoberUser => !!u)
    .map((u, i) => ({
      rank: i + 1,
      fid: u.fid,
      username: u.username,
      displayName: u.displayName,
      pfpUrl: u.pfpUrl,
      sobrietyStartDate: u.sobrietyStartDate,
      totalCheckins: u.totalCheckins,
    }))

  return {
    entries,
    totalMembers,
    viewerRank: viewerRank === null || viewerRank === undefined ? null : viewerRank + 1,
  }
}
