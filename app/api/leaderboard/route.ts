import { type NextRequest, NextResponse } from "next/server"
import { errorResponse } from "@/lib/server/http"
import { getLeaderboard } from "@/lib/server/store"

export const dynamic = "force-dynamic"

/** Public leaderboard: members ranked by longest time sober. `?fid=` adds that member's rank. */
export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams
    const limit = Math.min(Math.max(Number(params.get("limit")) || 100, 1), 200)
    const fid = Number(params.get("fid"))
    const data = await getLeaderboard(limit, Number.isInteger(fid) && fid > 0 ? fid : null)
    return NextResponse.json(data)
  } catch (error) {
    return errorResponse(error)
  }
}
