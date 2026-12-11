import { createClient, Errors } from "@farcaster/quick-auth"
import type { NextRequest } from "next/server"

const quickAuth = createClient()

export class AuthError extends Error {}

/** The domain the mini app is served from; Quick Auth tokens are bound to it. */
function getDomain(request: NextRequest): string {
  if (process.env.APP_DOMAIN) return process.env.APP_DOMAIN
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host")
  if (!host) throw new AuthError("Missing host header")
  return host
}

/**
 * Verifies the Quick Auth token sent by the mini app and returns the
 * signed-in user's Farcaster ID (FID). The FID comes from a token signed by
 * Farcaster, so nobody can write data for someone else's account.
 */
export async function requireFid(request: NextRequest): Promise<number> {
  const authorization = request.headers.get("authorization")
  if (!authorization?.startsWith("Bearer ")) {
    throw new AuthError("Missing token")
  }

  try {
    const payload = await quickAuth.verifyJwt({
      token: authorization.slice("Bearer ".length),
      domain: getDomain(request),
    })
    return payload.sub
  } catch (error) {
    // Expired/wrong-domain tokens raise InvalidTokenError; malformed or
    // badly-signed tokens raise JWT library errors (codes like ERR_JWS_INVALID).
    const code = (error as { code?: unknown })?.code
    if (error instanceof Errors.InvalidTokenError || (typeof code === "string" && code.startsWith("ERR_J"))) {
      throw new AuthError("Invalid token")
    }
    throw error
  }
}
