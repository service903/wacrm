import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Lazy, shared service-role client for server-only maintenance work
// (account deletion, the operator's /platform page). Bypasses RLS — only
// call it after an explicit role / platform-admin check.
let _client: SupabaseClient | null = null;

export function supabaseServiceRole(): SupabaseClient {
  if (!_client) {
    _client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  }
  return _client;
}
