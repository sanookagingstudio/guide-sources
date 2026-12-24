import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { serverEnv, maskServerKey } from '@/lib/serverEnv';
import { TOURISM_SCHEMA } from '@/lib/tourismSchema';

const supabaseUrl = serverEnv.SUPABASE_URL;
const anonKey = serverEnv.SUPABASE_ANON_KEY;
const serviceRoleKey = serverEnv.SUPABASE_SERVICE_ROLE_KEY;

function json(status: number, body: unknown) {
  return NextResponse.json(body, { status });
}

export async function GET(request: NextRequest) {
  console.log('SERVER_ROUTE_ENV_ME', { service: maskServerKey(serviceRoleKey), anon: maskServerKey(anonKey), urlConfigured: supabaseUrl.length > 0 });
  try {
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json(500, { error: 'Supabase server env missing' });
  }

  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();

  if (!token) return json(401, { error: 'Missing bearer token', role: null });

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await userClient.auth.getUser(token);

  if (userError || !userData.user) {
    return json(401, { error: userError?.message || 'Invalid session', role: null });
  }

  const service = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: roleRows, error: roleError } = await service.schema(TOURISM_SCHEMA)
    .from('user_roles')
    .select('user_id, role')
    .eq('user_id', userData.user.id);

  if (roleError) return json(500, { error: roleError.message, role: null });

  const roles = (roleRows || []).map((row) => row.role);
  const role = roles.includes('admin')
    ? 'admin'
    : roles.includes('editor')
      ? 'editor'
      : roles.includes('viewer')
        ? 'viewer'
        : null;

  console.log('ADMIN_ME_DEBUG', { roleRows, roles, userId: userData.user.id });

    return json(200, {
    user_id: userData.user.id,
    email: userData.user.email || '',
    role,
    roles,
    debug: {
      requested_user_id: userData.user.id,
      requested_email: userData.user.email || '',
      role_rows: roleRows || [],
      role_count: (roleRows || []).length
    },
  });
  } catch (e) {
    console.error('ADMIN_ME_FATAL', e);
    return json(500,{error:String(e)});
  }
}

