"use client"

import { useState, useEffect, useCallback } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Trophy, Star, Users, Home, Medal, Crown, CalendarDays, MapPin, BookOpen, ExternalLink, Cloud, Smartphone } from 'lucide-react'
import { sdk, type Context } from "@farcaster/miniapp-sdk"
import { daysSober, todayKey } from "@/lib/sobriety"

const STORAGE_KEY = "sobriety-tracker-data"

interface CheckinData {
  lastCheckin: string | null
  currentStreak: number // kept for older saved data; days are computed from sobrietyStartDate
  totalPoints: number
  totalCheckins: number
  checkinDates: string[]
  sobrietyStartDate: string | null
  isSetupComplete: boolean
  showOnLeaderboard: boolean
}

interface ServerUser {
  fid: number
  sobrietyStartDate: string
  checkinDates: string[]
  lastCheckin: string | null
  totalCheckins: number
  totalPoints: number
  showOnLeaderboard: boolean
  username: string | null
  displayName: string | null
  pfpUrl: string | null
}

interface LeaderboardEntry {
  rank: number
  fid: number
  username: string | null
  displayName: string | null
  pfpUrl: string | null
  sobrietyStartDate: string
  totalCheckins: number
}

interface LeaderboardData {
  entries: LeaderboardEntry[]
  totalMembers: number
  viewerRank: number | null
}

type View = "tracker" | "leaderboard"
// loading: working out who the user is · synced: saved to their Farcaster account · local: this device only
type SyncMode = "loading" | "synced" | "local"

const EMPTY_DATA: CheckinData = {
  lastCheckin: null,
  currentStreak: 0,
  totalPoints: 0,
  totalCheckins: 0,
  checkinDates: [],
  sobrietyStartDate: null,
  isSetupComplete: false,
  showOnLeaderboard: true,
}

function readLocalData(): CheckinData | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return saved ? { ...EMPTY_DATA, ...JSON.parse(saved) } : null
  } catch {
    return null
  }
}

function fromServer(user: ServerUser): CheckinData {
  return {
    lastCheckin: user.lastCheckin,
    currentStreak: daysSober(user.sobrietyStartDate),
    totalPoints: user.totalPoints,
    totalCheckins: user.totalCheckins,
    checkinDates: user.checkinDates,
    sobrietyStartDate: user.sobrietyStartDate,
    isSetupComplete: true,
    showOnLeaderboard: user.showOnLeaderboard,
  }
}

function profileOf(context: Context.MiniAppContext | null) {
  const u = context?.user
  return u ? { username: u.username ?? null, displayName: u.displayName ?? null, pfpUrl: u.pfpUrl ?? null } : null
}

/** Calls our API with the user's Farcaster Quick Auth token attached. */
async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await sdk.quickAuth.fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`)
  return data as T
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong"
}

export default function SobrietyTracker() {
  const [currentView, setCurrentView] = useState<View>("tracker")
  const [checkinData, setCheckinData] = useState<CheckinData>(EMPTY_DATA)
  const [hydrated, setHydrated] = useState(false)
  const [syncMode, setSyncMode] = useState<SyncMode>("loading")
  const [actionError, setActionError] = useState<string | null>(null)
  const [showCelebration, setShowCelebration] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [setupMode, setSetupMode] = useState<"choose" | "start-today" | "custom-date">("choose")
  const [editingStart, setEditingStart] = useState(false)
  const [shareOnLeaderboard, setShareOnLeaderboard] = useState(true)
  const [customStartDate, setCustomStartDate] = useState("")
  const [celebrationParticles, setCelebrationParticles] = useState<Array<{ id: number; delay: number }>>([])
  const [userContext, setUserContext] = useState<Context.MiniAppContext | null>(null)
  const [leaderboard, setLeaderboard] = useState<LeaderboardData | null>(null)
  const [leaderboardLoading, setLeaderboardLoading] = useState(false)
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null)

  const days = daysSober(checkinData.sobrietyStartDate)
  const isSynced = syncMode === "synced"

  // Load what's saved on this device, then (inside Farcaster) load or create the
  // user's record on the server, uploading any on-device history the first time.
  useEffect(() => {
    const local = readLocalData()
    if (local) setCheckinData(local)
    setHydrated(true)

    const init = async () => {
      try {
        if (!(await sdk.isInMiniApp())) {
          setSyncMode("local")
          return
        }
        const context = await sdk.context
        setUserContext(context)
        const profile = profileOf(context)

        const { user } = await api<{ user: ServerUser | null }>("/api/me")
        if (user) {
          setCheckinData(fromServer(user))
          // Keep name and picture current on the leaderboard.
          if (
            profile &&
            (profile.username !== user.username ||
              profile.displayName !== user.displayName ||
              profile.pfpUrl !== user.pfpUrl)
          ) {
            api("/api/me", { profile }).catch(() => {})
          }
        } else if (local?.isSetupComplete && local.sobrietyStartDate) {
          const { user: created } = await api<{ user: ServerUser }>("/api/me", {
            sobrietyStartDate: local.sobrietyStartDate,
            showOnLeaderboard: local.showOnLeaderboard,
            profile,
            importLocal: local,
          })
          setCheckinData(fromServer(created))
        }
        setSyncMode("synced")
      } catch (error) {
        console.error("Could not sync with the server:", error)
        setSyncMode("local")
      } finally {
        sdk.actions.ready().catch(() => {})
      }
    }

    // Never leave people stuck on the splash screen if the network is slow.
    const fallback = setTimeout(() => {
      setSyncMode((mode) => (mode === "loading" ? "local" : mode))
      sdk.actions.ready().catch(() => {})
    }, 8000)

    init().finally(() => clearTimeout(fallback))
  }, [])

  useEffect(() => {
    if (hydrated) localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...checkinData, currentStreak: days }))
  }, [checkinData, hydrated, days])

  const loadLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true)
    setLeaderboardError(null)
    try {
      const fid = userContext?.user?.fid
      const res = await fetch(`/api/leaderboard${fid ? `?fid=${fid}` : ""}`, { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Could not load the leaderboard")
      setLeaderboard(data)
    } catch (error) {
      setLeaderboardError(errorMessage(error))
    } finally {
      setLeaderboardLoading(false)
    }
  }, [userContext])

  useEffect(() => {
    if (currentView === "leaderboard") loadLeaderboard()
  }, [currentView, loadLeaderboard])

  const canCheckinToday = () => checkinData.lastCheckin !== todayKey()

  const saveStartDate = async (startDate: string) => {
    setIsLoading(true)
    setActionError(null)
    try {
      if (isSynced) {
        const { user } = await api<{ user: ServerUser }>("/api/me", {
          sobrietyStartDate: startDate,
          showOnLeaderboard: editingStart ? checkinData.showOnLeaderboard : shareOnLeaderboard,
          profile: profileOf(userContext),
        })
        setCheckinData(fromServer(user))
      } else {
        setCheckinData((prev) => ({ ...prev, sobrietyStartDate: startDate, isSetupComplete: true }))
      }
      setEditingStart(false)
      setSetupMode("choose")
      setCustomStartDate("")
    } catch (error) {
      setActionError(errorMessage(error))
    } finally {
      setIsLoading(false)
    }
  }

  const handleStartToday = () => saveStartDate(todayKey())

  const handleCustomStartDate = () => {
    if (!customStartDate) return
    if (customStartDate > todayKey()) {
      setActionError("Start date cannot be in the future")
      return
    }
    saveStartDate(customStartDate)
  }

  const handleToggleLeaderboard = async () => {
    const next = !checkinData.showOnLeaderboard
    setActionError(null)
    try {
      const { user } = await api<{ user: ServerUser }>("/api/me", { showOnLeaderboard: next })
      setCheckinData(fromServer(user))
      loadLeaderboard()
    } catch (error) {
      setActionError(errorMessage(error))
    }
  }

  const handleCheckin = async () => {
    if (!canCheckinToday()) return
    const today = todayKey()
    setIsLoading(true)
    setActionError(null)

    try {
      if (isSynced) {
        const { user } = await api<{ user: ServerUser }>("/api/checkin", { date: today })
        setCheckinData(fromServer(user))
      } else {
        setCheckinData((prev) => ({
          ...prev,
          lastCheckin: today,
          totalPoints: prev.totalPoints + 10,
          totalCheckins: prev.totalCheckins + 1,
          checkinDates: [...prev.checkinDates, today],
        }))
      }
    } catch (error) {
      setActionError(errorMessage(error))
      setIsLoading(false)
      return
    }

    setIsLoading(false)
    setShowCelebration(true)

    const particles = Array.from({ length: 8 }, (_, i) => ({
      id: i,
      delay: Math.random() * 1000,
    }))
    setCelebrationParticles(particles)

    setTimeout(() => {
      setShowCelebration(false)
      setCelebrationParticles([])
    }, 3000)
  }

  const getMotivationalMessage = () => {
    const messages = [
      "Every day is a victory! Keep going strong.",
      "You're building something amazing, one day at a time.",
      "Your strength inspires others. Well done!",
      "Progress, not perfection. You're doing great!",
      "Each day sober is a day closer to your goals.",
      "You're proving to yourself that you can do this!",
      "Consistency is key, and you're nailing it!",
      "Your future self will thank you for today's choice.",
    ]

    if (days === 0) {
      return "Welcome! Today is the first day of your journey."
    }

    return messages[days % messages.length]
  }

  const getStreakBadge = () => {
    if (days >= 1825) return { text: "5+ Year Legend", variant: "default" as const }
    if (days >= 1460) return { text: "4 Year Master", variant: "default" as const }
    if (days >= 1095) return { text: "3 Year Warrior", variant: "default" as const }
    if (days >= 730) return { text: "2 Year Champion", variant: "default" as const }
    if (days >= 365) return { text: "1 Year Champion", variant: "default" as const }
    if (days >= 180) return { text: "6 Months Strong", variant: "default" as const }
    if (days >= 90) return { text: "90 Days Strong", variant: "default" as const }
    if (days >= 60) return { text: "2 Months", variant: "secondary" as const }
    if (days >= 30) return { text: "One Month", variant: "secondary" as const }
    if (days >= 15) return { text: "Two Weeks", variant: "secondary" as const }
    if (days >= 7) return { text: "One Week", variant: "secondary" as const }
    if (days >= 3) return { text: "3 Days Strong", variant: "outline" as const }
    if (days >= 1) return { text: "Getting Started", variant: "outline" as const }
    return null
  }

  const formatLastCheckin = () => {
    if (!checkinData.lastCheckin) return "Never"
    const [y, m, d] = checkinData.lastCheckin.split("-").map(Number)
    return new Date(y, m - 1, d).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    })
  }

  const getRankIcon = (rank: number) => {
    if (rank === 1) return <Crown className="h-5 w-5 text-yellow-500" />
    if (rank === 2) return <Medal className="h-5 w-5 text-gray-400" />
    if (rank === 3) return <Medal className="h-5 w-5 text-amber-600" />
    return <span className="text-muted-foreground font-semibold">#{rank}</span>
  }

  const getAllAchievements = () => {
    const achievements = []

    // Streak-based achievements
    const streakBadge = getStreakBadge()
    if (streakBadge) achievements.push(streakBadge)

    // Milestone achievements
    if (days >= 100) achievements.push({ text: "Century Club", variant: "default" as const })
    if (days >= 500) achievements.push({ text: "500 Day Hero", variant: "default" as const })
    if (days >= 1000) achievements.push({ text: "1000 Day Legend", variant: "default" as const })
    if (days >= 1500) achievements.push({ text: "1500 Day Master", variant: "default" as const })

    // Consistency achievements
    if (checkinData.totalCheckins >= 10) achievements.push({ text: "Consistent", variant: "secondary" as const })
    if (checkinData.totalCheckins >= 50) achievements.push({ text: "Dedicated", variant: "secondary" as const })
    if (checkinData.totalCheckins >= 100) achievements.push({ text: "Committed", variant: "secondary" as const })

    // Special achievements
    if (days >= 365 && checkinData.totalCheckins >= 300) {
      achievements.push({ text: "Sobriety Champion", variant: "default" as const })
    }

    return achievements
  }

  const getLevel = () => {
    if (days >= 1825) return { level: 10, title: "Sobriety Master", nextLevel: null, daysToNext: 0 }
    if (days >= 1460) return { level: 9, title: "Legendary", nextLevel: 10, daysToNext: 1825 - days }
    if (days >= 1095) return { level: 8, title: "Champion", nextLevel: 9, daysToNext: 1460 - days }
    if (days >= 730) return { level: 7, title: "Warrior", nextLevel: 8, daysToNext: 1095 - days }
    if (days >= 365) return { level: 6, title: "Hero", nextLevel: 7, daysToNext: 730 - days }
    if (days >= 180) return { level: 5, title: "Strong", nextLevel: 6, daysToNext: 365 - days }
    if (days >= 90) return { level: 4, title: "Committed", nextLevel: 5, daysToNext: 180 - days }
    if (days >= 60) return { level: 3, title: "Steady", nextLevel: 4, daysToNext: 90 - days }
    if (days >= 30) return { level: 2, title: "Rising", nextLevel: 3, daysToNext: 60 - days }
    if (days >= 7) return { level: 1, title: "Starter", nextLevel: 2, daysToNext: 30 - days }
    return { level: 0, title: "Beginning", nextLevel: 1, daysToNext: 7 - days }
  }

  const errorBanner = actionError && (
    <div className="rounded-lg border-2 border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive text-center">
      {actionError}
    </div>
  )

  if (!hydrated || syncMode === "loading") {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center space-y-4">
        <img src="/images/sober-logo.png" alt="Sober" className="h-24 w-auto object-contain" />
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    )
  }

  if (!checkinData.isSetupComplete || editingStart) {
    if (setupMode === "choose") {
      return (
        <div className="min-h-screen bg-background p-4">
          <div className="max-w-md mx-auto space-y-6">
            <div className="text-center space-y-4">
              <div className="flex justify-center">
                <img src="/images/sober-logo.png" alt="Sober" className="h-24 w-auto object-contain" />
              </div>
              <div className="space-y-2">
                <h1 className="text-3xl font-bold text-foreground retro-text-shadow">Welcome!</h1>
                <p className="text-muted-foreground text-lg">
                  {editingStart ? "Update your sobriety start date" : "Let's set up your sobriety tracking"}
                </p>
              </div>
            </div>

            <div className="retro-card rounded-xl p-1">
              <Card className="border-0 bg-transparent">
                <CardHeader>
                  <CardTitle className="flex items-center space-x-2 text-xl">
                    <CalendarDays className="h-6 w-6 text-accent" />
                    <span>When did you start?</span>
                  </CardTitle>
                  <CardDescription className="text-base">Choose how you'd like to begin tracking</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <button
                    className="retro-button w-full h-16 rounded-lg text-primary-foreground font-semibold text-lg transition-all duration-200 hover:scale-105 hover:retro-glow"
                    onClick={() => setSetupMode("start-today")}
                  >
                    <div className="text-center relative z-10">
                      <div className="font-bold">Start Today</div>
                      <div className="text-sm opacity-90">Begin your journey now</div>
                    </div>
                  </button>

                  <button
                    className="w-full h-16 rounded-lg border-2 border-accent bg-secondary/50 text-secondary-foreground font-semibold text-lg transition-all duration-200 hover:scale-105 hover:bg-secondary/70 hover:border-accent/80"
                    onClick={() => setSetupMode("custom-date")}
                  >
                    <div className="text-center">
                      <div className="font-bold">I Already Started</div>
                      <div className="text-sm opacity-70">Enter my actual start date</div>
                    </div>
                  </button>

                  {isSynced && !editingStart && (
                    <label className="flex items-start space-x-3 rounded-lg border-2 border-border p-3 text-left cursor-pointer">
                      <input
                        type="checkbox"
                        checked={shareOnLeaderboard}
                        onChange={(e) => setShareOnLeaderboard(e.target.checked)}
                        className="mt-1 h-4 w-4 accent-current"
                      />
                      <span className="text-sm text-muted-foreground">
                        Show my Farcaster name and days sober on the community leaderboard. You can change this
                        anytime.
                      </span>
                    </label>
                  )}
                </CardContent>
              </Card>
            </div>

            {editingStart && (
              <Button variant="outline" onClick={() => setEditingStart(false)} className="w-full">
                Cancel
              </Button>
            )}
          </div>
        </div>
      )
    }

    if (setupMode === "start-today") {
      return (
        <div className="min-h-screen bg-background p-4">
          <div className="max-w-md mx-auto space-y-6">
            <div className="text-center space-y-4">
              <div className="flex justify-center">
                <img src="/images/sober-logo.png" alt="Sober" className="h-24 w-auto object-contain" />
              </div>
              <div className="space-y-2">
                <h1 className="text-3xl font-bold text-foreground retro-text-shadow">Starting Today</h1>
                <p className="text-muted-foreground text-lg">Your journey begins now!</p>
              </div>
            </div>

            <div className="retro-card rounded-xl p-1 retro-glow">
              <Card className="border-0 bg-gradient-to-br from-accent/10 to-primary/10">
                <CardContent className="pt-6 text-center space-y-4">
                  <Trophy className="h-16 w-16 text-primary mx-auto drop-shadow-lg" />
                  <div>
                    <div className="text-2xl font-bold text-primary retro-text-shadow">Day 0</div>
                    <div className="text-base text-muted-foreground">Ready to start your sobriety journey</div>
                  </div>
                  {errorBanner}
                  <button
                    className="retro-button w-full h-12 rounded-lg text-primary-foreground font-bold text-lg transition-all duration-200 hover:scale-105 disabled:opacity-50"
                    onClick={handleStartToday}
                    disabled={isLoading}
                  >
                    <span className="relative z-10">{isLoading ? "Saving..." : "Begin My Journey"}</span>
                  </button>
                </CardContent>
              </Card>
            </div>

            <Button variant="outline" onClick={() => { setSetupMode("choose"); setActionError(null) }} className="w-full">
              Back to Options
            </Button>
          </div>
        </div>
      )
    }

    if (setupMode === "custom-date") {
      return (
        <div className="min-h-screen bg-background p-4">
          <div className="max-w-md mx-auto space-y-6">
            <div className="text-center space-y-4">
              <div className="flex justify-center">
                <img src="/images/sober-logo.png" alt="Sober" className="h-24 w-auto object-contain" />
              </div>
              <div className="space-y-2">
                <h1 className="text-3xl font-bold text-foreground retro-text-shadow">Your Start Date</h1>
                <p className="text-muted-foreground text-lg">When did you begin your sobriety journey?</p>
              </div>
            </div>

            <div className="retro-card rounded-xl p-1">
              <Card className="border-0 bg-transparent">
                <CardHeader>
                  <CardTitle className="text-xl">Enter Your Sobriety Start Date</CardTitle>
                  <CardDescription className="text-base">
                    We'll calculate your current streak from this date
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="start-date" className="text-base font-semibold">
                      Start Date
                    </Label>
                    <Input
                      id="start-date"
                      type="date"
                      value={customStartDate}
                      onChange={(e) => setCustomStartDate(e.target.value)}
                      max={todayKey()}
                      className="h-12 text-base border-2 border-border focus:border-accent"
                    />
                  </div>

                  {customStartDate && (
                    <div className="retro-card rounded-lg p-1 retro-glow">
                      <Card className="border-0 bg-gradient-to-br from-accent/10 to-primary/10">
                        <CardContent className="pt-4">
                          <div className="text-center">
                            <div className="text-3xl font-bold text-primary retro-text-shadow">
                              {daysSober(customStartDate)}
                            </div>
                            <div className="text-sm text-muted-foreground">Days since you started</div>
                          </div>
                        </CardContent>
                      </Card>
                    </div>
                  )}

                  {errorBanner}
                  <button
                    className="retro-button w-full h-12 rounded-lg text-primary-foreground font-bold text-lg transition-all duration-200 hover:scale-105 disabled:opacity-50 disabled:cursor-not-allowed"
                    onClick={handleCustomStartDate}
                    disabled={!customStartDate || isLoading}
                  >
                    <span className="relative z-10">{isLoading ? "Saving..." : "Continue with This Date"}</span>
                  </button>
                </CardContent>
              </Card>
            </div>

            <Button variant="outline" onClick={() => { setSetupMode("choose"); setActionError(null) }} className="w-full">
              Back to Options
            </Button>
          </div>
        </div>
      )
    }
  }

  if (currentView === "leaderboard") {
    const myFid = userContext?.user?.fid
    const entries = leaderboard?.entries ?? []
    const avgDays = entries.length
      ? Math.round(entries.reduce((sum, e) => sum + daysSober(e.sobrietyStartDate), 0) / entries.length)
      : 0

    return (
      <div className="min-h-screen bg-background p-4">
        <div className="max-w-md mx-auto space-y-6">
          <div className="text-center space-y-4">
            <div className="flex justify-center">
              <img src="/images/sober-logo.png" alt="Sober" className="h-20 w-auto object-contain" />
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-bold text-foreground retro-text-shadow flex items-center justify-center space-x-2">
                <Trophy className="h-8 w-8 text-primary drop-shadow-lg" />
                <span>Leaderboard</span>
              </h1>
              <p className="text-muted-foreground text-lg">Community champions</p>
            </div>
          </div>

          {errorBanner}

          <div className="retro-card rounded-xl p-1 retro-glow">
            <Card className="border-0 bg-gradient-to-br from-accent/10 to-primary/10">
              <CardContent className="pt-6 space-y-4">
                {!isSynced ? (
                  <div className="text-center text-muted-foreground">
                    Open Sober inside Farcaster to join the leaderboard. Your progress is saved on this device for
                    now.
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-3">
                        {userContext?.user?.pfpUrl && (
                          <img
                            src={userContext.user.pfpUrl}
                            alt=""
                            className="w-10 h-10 rounded-full border-2 border-accent object-cover"
                          />
                        )}
                        <div>
                          <div className="font-bold text-lg text-accent-foreground">
                            {checkinData.showOnLeaderboard ? "Your Rank" : "You're hidden"}
                          </div>
                          <div className="text-sm text-muted-foreground">
                            {days} days • {checkinData.totalCheckins} check-ins
                          </div>
                        </div>
                      </div>
                      {checkinData.showOnLeaderboard && leaderboard?.viewerRank && (
                        <Badge variant="secondary" className="text-lg px-3 py-1">
                          #{leaderboard.viewerRank}
                        </Badge>
                      )}
                    </div>
                    <label className="flex items-center justify-between text-sm text-muted-foreground cursor-pointer">
                      <span>Show me on the leaderboard</span>
                      <input
                        type="checkbox"
                        checked={checkinData.showOnLeaderboard}
                        onChange={handleToggleLeaderboard}
                        className="h-4 w-4"
                      />
                    </label>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="retro-card rounded-xl p-1">
            <Card className="border-0 bg-transparent">
              <CardHeader>
                <CardTitle className="text-xl">Community Stats</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-4 text-center">
                  <div>
                    <div className="text-3xl font-bold text-primary retro-text-shadow">
                      {leaderboard?.totalMembers ?? "–"}
                    </div>
                    <div className="text-sm text-muted-foreground">Members</div>
                  </div>
                  <div>
                    <div className="text-3xl font-bold text-accent retro-text-shadow">{leaderboard ? avgDays : "–"}</div>
                    <div className="text-sm text-muted-foreground">Avg Days Sober</div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="retro-card rounded-xl p-1">
            <Card className="border-0 bg-transparent">
              <CardHeader>
                <CardTitle className="text-xl">Top Performers</CardTitle>
                <CardDescription className="text-base">Ranked by days sober</CardDescription>
              </CardHeader>
              <CardContent>
                {leaderboardLoading && !leaderboard ? (
                  <div className="flex justify-center py-6">
                    <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary"></div>
                  </div>
                ) : leaderboardError ? (
                  <div className="text-center space-y-3 py-2">
                    <div className="text-sm text-muted-foreground">{leaderboardError}</div>
                    <Button variant="outline" onClick={loadLeaderboard}>
                      Try again
                    </Button>
                  </div>
                ) : entries.length === 0 ? (
                  <div className="text-center text-muted-foreground py-4">
                    No one is on the leaderboard yet. Check in to be the first!
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {entries.map((entry) => {
                      const isMe = entry.fid === myFid
                      const name = entry.displayName || entry.username || `FID ${entry.fid}`
                      return (
                        <li key={entry.fid}>
                          <button
                            onClick={() => sdk.actions.viewProfile({ fid: entry.fid }).catch(() => {})}
                            className={`w-full flex items-center justify-between rounded-lg px-3 py-2 text-left transition-colors ${
                              isMe ? "border-2 border-accent bg-accent/10" : "hover:bg-secondary/50"
                            }`}
                          >
                            <div className="flex items-center space-x-3 min-w-0">
                              <div className="w-8 flex justify-center shrink-0">{getRankIcon(entry.rank)}</div>
                              {entry.pfpUrl ? (
                                <img
                                  src={entry.pfpUrl}
                                  alt=""
                                  className="w-9 h-9 rounded-full object-cover shrink-0"
                                  loading="lazy"
                                />
                              ) : (
                                <div className="w-9 h-9 rounded-full bg-secondary shrink-0" />
                              )}
                              <div className="min-w-0">
                                <div className="font-semibold truncate">
                                  {name}
                                  {isMe && <span className="text-muted-foreground font-normal"> (you)</span>}
                                </div>
                                {entry.username && (
                                  <div className="text-xs text-muted-foreground truncate">@{entry.username}</div>
                                )}
                              </div>
                            </div>
                            <div className="text-right shrink-0 pl-2">
                              <div className="font-bold text-primary">{daysSober(entry.sobrietyStartDate)}</div>
                              <div className="text-xs text-muted-foreground">days</div>
                            </div>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="flex justify-center space-x-4 pt-4">
            <button
              onClick={() => setCurrentView("tracker")}
              className="retro-button px-6 py-3 rounded-lg text-primary-foreground font-semibold transition-all duration-200 hover:scale-105 flex items-center space-x-2"
            >
              <Home className="h-4 w-4" />
              <span className="relative z-10">Back to Tracker</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-background p-4">
      <div className="max-w-md mx-auto space-y-6">
        <div className="text-center space-y-4">
          <div className="flex justify-center">
            <img src="/images/sober-logo.png" alt="Sober" className="h-24 w-auto object-contain" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-bold text-foreground retro-text-shadow">Sobriety Tracker</h1>
            <p className="text-muted-foreground text-lg">One day at a time</p>
          </div>
        </div>

        {showCelebration && (
          <>
            <div className="retro-card rounded-xl p-1 retro-glow animate-bounce">
              <Card className="border-0 bg-gradient-to-r from-accent to-primary text-accent-foreground">
                <CardContent className="pt-6 text-center">
                  <div className="flex items-center justify-center space-x-2">
                    <Star className="h-6 w-6 animate-spin text-yellow-300" />
                    <span className="font-bold text-lg retro-text-shadow animate-pulse">
                      🎉 Congratulations! Day {days} complete! 🎉
                    </span>
                    <Star className="h-6 w-6 animate-spin text-yellow-300" />
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="fixed inset-0 pointer-events-none z-50 overflow-hidden">
              {celebrationParticles.map((particle) => (
                <div
                  key={particle.id}
                  className="absolute animate-ping"
                  style={{
                    left: `${20 + particle.id * 10}%`,
                    top: `${30 + (particle.id % 3) * 20}%`,
                    animationDelay: `${particle.delay}ms`,
                    animationDuration: "2s",
                  }}
                >
                  <div className="text-2xl">
                    {particle.id % 4 === 0 ? "🌟" : particle.id % 4 === 1 ? "✨" : particle.id % 4 === 2 ? "🎊" : "💫"}
                  </div>
                </div>
              ))}
            </div>

            <div className="fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 pointer-events-none z-40">
              <div className="animate-bounce text-4xl font-bold text-primary retro-text-shadow">+10 Points!</div>
            </div>
          </>
        )}

        <div className="retro-card rounded-xl p-1 retro-glow">
          <Card className="border-0 bg-transparent text-center">
            <CardHeader>
              <CardTitle className="text-7xl text-primary retro-text-shadow flex items-center justify-center space-x-3">
                <Trophy className="h-16 w-16 drop-shadow-lg" />
                <span>{days}</span>
              </CardTitle>
              <CardDescription className="text-xl font-semibold">Days Sober</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="mb-6">
                <div className="flex items-center justify-center space-x-3 mb-1">
                  <Star className="h-5 w-5 text-accent" />
                  <span className="text-2xl font-bold text-accent retro-text-shadow">Level {getLevel().level}</span>
                  <Star className="h-5 w-5 text-accent" />
                </div>
                <div className="text-base font-semibold text-muted-foreground mb-1">{getLevel().title}</div>
                {getLevel().nextLevel && (
                  <div className="text-xs text-muted-foreground">
                    {getLevel().daysToNext} days to Level {getLevel().nextLevel}
                  </div>
                )}
              </div>
              <div className="flex justify-center items-center">
                <div className="text-center">
                  <div className="text-2xl font-bold text-accent retro-text-shadow">{checkinData.totalCheckins}</div>
                  <div className="text-sm text-muted-foreground">Check-ins</div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="retro-card rounded-xl p-1">
          <Card className="border-0 bg-gradient-to-br from-accent/10 to-primary/10">
            <CardContent className="pt-6">
              <blockquote className="text-center italic text-foreground text-lg font-medium retro-text-shadow">
                "{getMotivationalMessage()}"
              </blockquote>
            </CardContent>
          </Card>
        </div>

        <div className="retro-card rounded-xl p-1 retro-glow">
          <Card className="border-0 bg-transparent">
            <CardContent className="pt-6 text-center">
              {canCheckinToday() ? (
                <button
                  onClick={handleCheckin}
                  disabled={isLoading}
                  className="retro-button w-full h-16 rounded-lg text-primary-foreground font-bold text-xl transition-all duration-200 hover:scale-105 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="relative z-10 flex items-center justify-center space-x-2">
                    {isLoading ? (
                      <>
                        <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-white"></div>
                        <span>Checking In...</span>
                      </>
                    ) : (
                      <>
                        <Trophy className="h-6 w-6" />
                        <span>Check In Today!</span>
                      </>
                    )}
                  </span>
                </button>
              ) : (
                <div className="w-full h-16 rounded-lg bg-black text-white font-bold text-xl flex items-center justify-center space-x-2 border-2 border-accent">
                  <Trophy className="h-6 w-6" />
                  <span>Checked In Today!</span>
                </div>
              )}
              <div className="mt-3 text-sm text-muted-foreground">Last check-in: {formatLastCheckin()}</div>
              {actionError && <div className="mt-3">{errorBanner}</div>}
              <div className="mt-2 flex items-center justify-center space-x-1 text-xs text-muted-foreground">
                {isSynced ? <Cloud className="h-3 w-3" /> : <Smartphone className="h-3 w-3" />}
                <span>{isSynced ? "Saved to your Farcaster account" : "Saved on this device only"}</span>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="retro-card rounded-xl p-1">
          <Card className="border-0 bg-transparent">
            <CardHeader>
              <CardTitle className="text-xl">Achievements</CardTitle>
              <CardDescription className="text-base">{getAllAchievements().length} achievements earned</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-3">
                {getAllAchievements().map((achievement, index) => (
                  <Badge key={index} variant={achievement.variant} className="text-sm px-3 py-1 font-semibold">
                    {achievement.text}
                  </Badge>
                ))}
                {days < 15 && (
                  <Badge variant="outline" className="text-sm px-3 py-1 font-semibold opacity-50">
                    Two Weeks (Coming Soon)
                  </Badge>
                )}
                {days >= 15 && days < 30 && (
                  <Badge variant="outline" className="text-sm px-3 py-1 font-semibold opacity-50">
                    One Month (Coming Soon)
                  </Badge>
                )}
                {days >= 30 && days < 60 && (
                  <Badge variant="outline" className="text-sm px-3 py-1 font-semibold opacity-50">
                    Two Months (Coming Soon)
                  </Badge>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col items-center space-y-4 pt-4">
          <button
            onClick={() => setCurrentView("leaderboard")}
            className="px-4 py-2 rounded-lg border-2 border-accent bg-secondary/50 text-secondary-foreground font-semibold transition-all duration-200 hover:scale-105 flex items-center space-x-2"
          >
            <Users className="h-4 w-4" />
            <span>Leaderboard</span>
          </button>

          <button
            onClick={() => {
              setActionError(null)
              setSetupMode("choose")
              setEditingStart(true)
            }}
            className="text-sm text-muted-foreground underline underline-offset-4"
          >
            Change my start date
          </button>

          <div className="flex flex-col space-y-3 w-full max-w-sm">
            <button
              onClick={() => window.open("https://na.org/meetingsearch/", "_blank")}
              className="w-full px-6 py-3 rounded-lg border-2 border-accent bg-secondary/50 text-secondary-foreground font-semibold transition-all duration-200 hover:scale-105 hover:bg-secondary/70 flex items-center justify-center space-x-2"
            >
              <MapPin className="h-4 w-4" />
              <span>Find a Support Group Near You</span>
              <ExternalLink className="h-3 w-3 opacity-60" />
            </button>
            <button
              onClick={() => window.open("https://paragraph.com/@yoshiromare/is-addiction-really-a-disease", "_blank")}
              className="w-full px-6 py-3 rounded-lg border-2 border-accent bg-secondary/50 text-secondary-foreground font-semibold transition-all duration-200 hover:scale-105 hover:bg-secondary/70 flex items-center justify-center space-x-2"
            >
              <BookOpen className="h-4 w-4" />
              <span>Is Addiction Really a Disease?</span>
              <ExternalLink className="h-3 w-3 opacity-60" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
