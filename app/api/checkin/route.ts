import { type NextRequest, NextResponse } from "next/server"
import { requireFid } from "@/lib/server/auth"
import { errorResponse } from "@/lib/server/http"
import { checkIn } from "@/lib/server/store"

export const dynamic = "force-dynamic"

/** Record today's check-in. `date` is the user's local calendar day (YYYY-MM-DD). */
export async function POST(request: NextRequest) {
  try {
    const fid = await requireFid(request)
    const body = await request.json().catch(() => ({}))
    return NextResponse.json({ user: await checkIn(fid, body.date) })
  } catch (error) {
    return errorResponse(error)
  }
}
