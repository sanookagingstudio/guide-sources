import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import { TOURISM_SCHEMA } from '@/lib/tourismSchema';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const hash = (value: string) => value ? crypto.createHash('sha256').update(value).digest('hex').slice(0, 16) : 'EMPTY';

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return NextResponse.json({ error: 'Supabase server env missing' }, { status: 500 });
  }

  if (!token) {
    return NextResponse.json({ error: 'Missing bearer token' }, { status: 401 });
  }

  // SECURITY GATE (added — this route previously ran with NO auth check at all:
  // any caller with any valid Supabase session token, admin or not, got back the
  // full user list, every user_roles row, and sha256 prefixes of the anon/service
  // keys. Require an admin role before returning anything, same as the sibling
  // /api/admin/me and /api/admin/users routes.)
  const anonForAuth = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: callerData, error: callerError } = await anonForAuth.auth.getUser(token);
  if (callerError || !callerData.user) {
    return NextResponse.json({ error: callerError?.message || 'Invalid session' }, { status: 401 });
  }

  const serviceForAuth = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const tourism = serviceForAuth.schema(TOURISM_SCHEMA);
  const { data: callerRoleRows, error: callerRoleError } = await tourism
    .from('user_roles')
    .select('role')
    .eq('user_id', callerData.user.id);

  if (callerRoleError) {
    return NextResponse.json({ error: callerRoleError.message }, { status: 500 });
  }

  const callerRoles = (callerRoleRows || []).map((row) => row.role);
  if (!callerRoles.includes('admin')) {
    return NextResponse.json({ error: 'Admin role required' }, { status: 403 });
  }

  type DiagCheck = {
    ok: boolean;
    error?: string;
    user_id?: string;
    email?: string | null;
    users?: Array<{ id: string; email?: string | null }>;
    rows?: unknown;
  };
  type DiagResult = {
    runtime_env: { url: string; anon_length: number; anon_hash: string; service_length: number; service_hash: string };
    token: { provided: boolean; length: number };
    checks: {
      anon_get_user?: DiagCheck;
      service_list_users?: DiagCheck;
      service_user_roles?: DiagCheck;
      exact_role_for_token_user?: DiagCheck;
    };
    fatal?: { message: string; stack: string | null };
  };
  const result: DiagResult = {
    runtime_env: {
      url: supabaseUrl,
      anon_length: anonKey.length,
      anon_hash: hash(anonKey),
      service_length: serviceRoleKey.length,
      service_hash: hash(serviceRoleKey),
    },
    token: {
      provided: Boolean(token),
      length: token.length,
    },
    checks: {},
  };

  try {
    const anon = anonForAuth;

    const { data, error } = await anon.auth.getUser(token);
    result.checks.anon_get_user = error
      ? { ok: false, error: error.message }
      : { ok: true, user_id: data.user?.id, email: data.user?.email };

    const service = serviceForAuth;

    const list = await service.auth.admin.listUsers({ page: 1, perPage: 1000 });
    result.checks.service_list_users = list.error
      ? { ok: false, error: list.error.message }
      : { ok: true, users: list.data.users.map((u) => ({ id: u.id, email: u.email })) };

    const roles = await tourism.from('user_roles').select('user_id, role').order('user_id');
    result.checks.service_user_roles = roles.error
      ? { ok: false, error: roles.error.message }
      : { ok: true, rows: roles.data };

    if (result.checks.anon_get_user?.ok) {
      const exact = await tourism
        .from('user_roles')
        .select('user_id, role')
        .eq('user_id', result.checks.anon_get_user.user_id);

      result.checks.exact_role_for_token_user = exact.error
        ? { ok: false, error: exact.error.message }
        : { ok: true, rows: exact.data };
    }

    return NextResponse.json(result);
  } catch (e) {
    result.fatal = {
      message: String(e),
      stack: e instanceof Error ? (e.stack ?? null) : null,
    };
    return NextResponse.json(result, { status: 500 });
  }
}
