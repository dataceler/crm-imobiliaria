import { createBrowserClient } from '@supabase/ssr'
import type { SupabaseClient } from '@supabase/supabase-js'
import { secureSession, supabaseCookieOptions, supabaseUrl } from './url'

// Singleton instance — one client shared across the whole browser session.
// Creating multiple clients causes auth-lock contention ("Lock was released
// because another request stole it") and intermittent fetch failures.
let browserClient: SupabaseClient | undefined

export function createClient() {
  if (browserClient) return browserClient

  browserClient = createBrowserClient(
    supabaseUrl(),
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: supabaseCookieOptions(
        typeof window !== 'undefined' && secureSession(window.location.protocol, window.location.host)
      ),
      // Client names, phones and conversations must not stay in the browser's disk cache.
      global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
    }
  )

  return browserClient
}
