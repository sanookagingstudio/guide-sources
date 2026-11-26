import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// Admin-only diagnostics, fail-closed (security fix 2026-11-26: the previous version answered anonymous
// requests with every user's id + email via the service role, plus key hashes).
// - no bearer token          -> 401, nothing else
// - invalid session          -> 401
// - signed in but not admin  -> 403
// - admin                    -> configuration booleans and the caller's own id/role only.
// It never lists other users and never returns key material, key lengths or key hashes.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

export const dynamic = 'force-dynamic';

const json = (status: number, body: Record<string, unknown>) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) return json(401, { error: 'Missing bearer token' });
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return json(500, { error: 'Server configuration incomplete' });

  try {
    const anon = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: userData, error: userError } = await anon.auth.getUser(token);
    if (userError || !userData.user) return json(401, { error: 'Invalid session' });

    const service = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: roles, error: rolesError } = await service
      .from('user_roles')
      .select('role')
      .eq('user_id', userData.user.id);
    if (rolesError) return json(500, { error: 'Role lookup failed' });
    if (!(roles ?? []).some((r: { role: string }) => r.role === 'admin')) return json(403, { error: 'Admin only' });

    return json(200, {
      ok: true,
      runtime_env: {
        url_configured: supabaseUrl.length > 0,
        anon_configured: anonKey.length > 0,
        service_configured: serviceRoleKey.length > 0,
      },
      caller: { id: userData.user.id, role: 'admin' },
      checks: { session_valid: true, user_roles_readable: true },
    });
  } catch {
    return json(500, { error: 'Diagnostics failed' });
  }
}
