import { type NextRequest, NextResponse } from "next/server"
import { requireFid } from "@/lib/server/auth"
import { errorResponse } from "@/lib/server/http"
import { getUser, upsertUser } from "@/lib/server/store"

export const dynamic = "force-dynamic"

/** The signed-in user's saved record, or null if they haven't set up yet. */
export async function GET(request: NextRequest) {
  try {
    const fid = await requireFid(request)
    return NextResponse.json({ user: await getUser(fid) })
  } catch (error) {
    return errorResponse(error)
  }
}

/** Create or update the signed-in user's start date, profile and leaderboard visibility. */
export async function POST(request: NextRequest) {
  try {
    const fid = await requireFid(request)
    const body = await request.json().catch(() => ({}))
    const user = await upsertUser(fid, {
      sobrietyStartDate: body.sobrietyStartDate,
      showOnLeaderboard: body.showOnLeaderboard,
      profile: body.profile,
      importLocal: body.importLocal,
    })
    return NextResponse.json({ user })
  } catch (error) {
    return errorResponse(error)
  }
}
