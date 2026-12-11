import { createClient, type SupabaseClient } from "@supabase/supabase-js"

let client: SupabaseClient | null = null

/**
 * Server-only Supabase client using the secret (service role) key, which can
 * bypass row-level security. Never import this from client components.
 */
export function getSupabase(): SupabaseClient {
  if (client) return client

  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !key) {
    throw new Error("Database is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_KEY in Vercel.")
  }

  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  return client
}
