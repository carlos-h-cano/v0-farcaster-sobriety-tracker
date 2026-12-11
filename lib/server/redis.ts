import { Redis } from "@upstash/redis"

let client: Redis | null = null

/**
 * Upstash Redis client. Works with the variable names that the Vercel
 * Marketplace integration creates (KV_REST_API_*) and with Upstash's own
 * names (UPSTASH_REDIS_REST_*).
 */
export function getRedis(): Redis {
  if (client) return client

  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN

  if (!url || !token) {
    throw new Error(
      "Database is not configured. Add an Upstash Redis database to the Vercel project " +
        "(Storage → Marketplace → Upstash Redis) so KV_REST_API_URL and KV_REST_API_TOKEN are set.",
    )
  }

  client = new Redis({ url, token })
  return client
}
