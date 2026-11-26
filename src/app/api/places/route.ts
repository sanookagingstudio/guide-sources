import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { serverEnv } from '@/lib/serverEnv';
import { TOURISM_SCHEMA } from '@/lib/supabase';
import { buildProductionRow, buildStagingFields, isUuid, resolveRole, roleAllows } from '@/lib/placeRules';

// The only write path to the tourism_gs tables. anon/authenticated hold no grant on
// them, so every access goes through the service role here, behind these checks:
// - POST {action:'submit'} is public and can only create a 'pending' staging row;
// - everything else needs a bearer token with a public.user_roles role
//   (viewer may read the lists, editor/admin may open one record and write).

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const supabaseUrl = serverEnv.SUPABASE_URL;
const anonKey = serverEnv.SUPABASE_ANON_KEY;
const serviceRoleKey = serverEnv.SUPABASE_SERVICE_ROLE_KEY;

const STAGING = 'staging_places';
const PRODUCTION = 'production_places';
const MEDIA = 'place_media';
const AUDIT = 'gs_admin_audit_logs';

const json = (status: number, body: unknown) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

const authOptions = { persistSession: false, autoRefreshToken: false };

const tourismClient = () =>
  createClient(supabaseUrl, serviceRoleKey, { db: { schema: TOURISM_SCHEMA }, auth: authOptions });

type Gate = { error: NextResponse } | { error?: undefined; userId: string };

async function requireRole(request: NextRequest, required: 'viewer' | 'editor'): Promise<Gate> {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return { error: json(401, { error: 'Missing bearer token' }) };

  const userClient = createClient(supabaseUrl, anonKey, { auth: authOptions });
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return { error: json(401, { error: 'Invalid session' }) };

  // Roles live in public, so this lookup must not use the tourism_gs client.
  const service = createClient(supabaseUrl, serviceRoleKey, { auth: authOptions });
  const { data: roleRows, error: roleError } = await service
    .from('user_roles')
    .select('role')
    .eq('user_id', userData.user.id);
  if (roleError) return { error: json(500, { error: 'Role lookup failed' }) };

  if (!roleAllows(resolveRole(roleRows), required)) {
    return { error: json(403, { error: required === 'editor' ? 'Editor or admin role required' : 'Admin panel role required' }) };
  }
  return { userId: userData.user.id };
}

const dbError = (stage: string, error: { code?: string; message: string }) =>
  json(500, { error: `${stage} failed: ${error.message}`, code: error.code });

export async function GET(request: NextRequest) {
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return json(500, { error: 'Supabase server env missing' });

  try {
    const gate = await requireRole(request, 'viewer');
    if (gate.error) return gate.error;

    const db = tourismClient();
    const params = request.nextUrl.searchParams;
    const list = params.get('list');

    if (list === 'pending' || list === 'rejected') {
      const { data, error } = await db.from(STAGING).select('*').eq('status', list).order('updated_at', { ascending: false });
      if (error) return dbError('List staging places', error);
      return json(200, { data: data || [] });
    }

    if (list === 'audit') {
      const { data, error } = await db.from(AUDIT).select('*').order('created_at', { ascending: false }).limit(50);
      if (error) return dbError('List audit logs', error);
      return json(200, { data: data || [] });
    }

    const mediaFor = params.get('media');
    if (mediaFor !== null) {
      // The id is interpolated into a PostgREST filter, so only a uuid may pass.
      if (!isUuid(mediaFor)) return json(400, { error: 'Invalid place id' });
      const { data, error } = await db.from(MEDIA).select('*').or(`place_id.eq.${mediaFor},staging_place_id.eq.${mediaFor}`).order('created_at');
      if (error) return dbError('List media', error);
      return json(200, { data: data || [] });
    }

    const id = params.get('id');
    const table = params.get('table');
    // A viewer may only list; opening a single record needs a higher role.
    const readGate = await requireRole(request, 'editor');
    if (readGate.error) return readGate.error;
    if (!isUuid(id) || (table !== 'staging' && table !== 'production')) return json(400, { error: 'Invalid request' });
    const { data, error } = await db.from(table === 'staging' ? STAGING : PRODUCTION).select('*').eq('id', id).maybeSingle();
    if (error) return dbError('Read place', error);
    if (!data) return json(404, { error: 'Place not found' });
    return json(200, { data });
  } catch {
    return json(500, { error: 'Places request failed' });
  }
}

export async function POST(request: NextRequest) {
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return json(500, { error: 'Supabase server env missing' });

  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return json(400, { error: 'Invalid JSON body' });
    const action = String(body.action || '');
    const now = new Date().toISOString();

    if (action === 'submit') {
      const place = buildStagingFields(body.place);
      if (!place.ok) return json(400, { error: place.error });
      const id = randomUUID();
      const { error } = await tourismClient()
        .from(STAGING)
        .insert({ ...place.fields, id, status: 'pending', created_at: now, updated_at: now });
      if (error) {
        // Anonymous callers get no database detail.
        console.error('PLACES_SUBMIT_FAILED', { code: error.code });
        return json(500, { error: 'Could not save the submission' });
      }
      return json(200, { id, ignored_fields: place.ignoredFields });
    }

    const gate = await requireRole(request, 'editor');
    if (gate.error) return gate.error;
    const db = tourismClient();

    if (action === 'duplicate') {
      const name = String(body.name || '').trim();
      if (!name) return json(200, { data: null });
      let query = db.from(STAGING).select('id,name,status').ilike('name', name.replace(/[\\%_]/g, '\\$&'));
      if (isUuid(body.excludeId)) query = query.neq('id', body.excludeId);
      const { data, error } = await query.limit(1);
      if (error) return dbError('Duplicate check', error);
      return json(200, { data: data?.[0] || null });
    }

    if (action === 'audit') {
      const auditAction = String(body.audit_action || '').trim();
      const entityType = String(body.entity_type || '').trim();
      if (!auditAction || !entityType) return json(400, { error: 'Invalid audit entry' });
      const { error } = await db.from(AUDIT).insert({ id: randomUUID(), created_at: now,
        admin_user_id: gate.userId,
        action: auditAction,
        entity_type: entityType,
        entity_id: isUuid(body.entity_id) ? body.entity_id : null,
        details: body.details && typeof body.details === 'object' ? body.details : {},
      });
      if (error) return dbError('Write audit log', error);
      return json(200, { ok: true });
    }

    if (action === 'media') {
      const row = body.row || {};
      const placeId = isUuid(row.place_id) ? row.place_id : null;
      const stagingId = isUuid(row.staging_place_id) ? row.staging_place_id : null;
      const mediaType = String(row.media_type || '');
      const storagePath = String(row.storage_path || '').trim();
      if ((!placeId && !stagingId) || !['image', 'video'].includes(mediaType) || !storagePath) {
        return json(400, { error: 'Invalid media record' });
      }
      const { data, error } = await db
        .from(MEDIA)
        .insert({ id: randomUUID(), created_at: new Date().toISOString(),
          place_id: placeId,
          staging_place_id: stagingId,
          media_type: mediaType,
          storage_bucket: 'place-media',
          storage_path: storagePath,
          public_url: row.public_url ? String(row.public_url) : null,
          caption: row.caption ? String(row.caption) : null,
          created_by: gate.userId,
        })
        .select()
        .single();
      if (error) return dbError('Save media', error);
      return json(200, { data });
    }

    if (!['approve', 'reject', 'delete', 'update'].includes(action)) return json(400, { error: 'Unknown action' });
    const id = body.id;
    if (!isUuid(id)) return json(400, { error: 'Invalid place id' });

    if (action === 'delete') {
      if (body.table !== STAGING && body.table !== PRODUCTION) return json(400, { error: 'Invalid table' });
      const { data, error } = await db.from(body.table).delete().eq('id', id).select('id');
      if (error) return dbError('Delete place', error);
      if (!data?.length) return json(404, { error: 'Place not found' });
      return json(200, { ok: true });
    }

    if (action === 'reject') {
      const { data, error } = await db
        .from(STAGING)
        .update({ status: 'rejected', rejection_reason: String(body.reason || ''), updated_at: now })
        .eq('id', id)
        .select('id');
      if (error) return dbError('Reject place', error);
      if (!data?.length) return json(404, { error: 'Staging record not found' });
      return json(200, { ok: true });
    }

    if (action === 'update') {
      const place = buildStagingFields(body.place);
      if (!place.ok) return json(400, { error: place.error });
      const { data, error } = await db
        .from(STAGING)
        .update({ ...place.fields, status: 'pending', updated_at: now })
        .eq('id', id)
        .select()
        .maybeSingle();
      if (error) return dbError('Update place', error);
      if (!data) return json(404, { error: 'Staging record not found' });
      return json(200, { data, ignored_fields: place.ignoredFields });
    }

    // approve: publish what is stored in staging, not what the browser sends.
    const staging = await db.from(STAGING).select('*').eq('id', id).maybeSingle();
    if (staging.error) return dbError('Approve staging read', staging.error);
    if (!staging.data) return json(404, { error: 'Staging record not found' });

    // A retry after a half-finished approval must not publish the place twice.
    const existing = await db.from(PRODUCTION).select('*').eq('source_staging_id', id).limit(1);
    if (existing.error) return dbError('Approve production read', existing.error);

    let published = existing.data?.[0];
    if (!published) {
      const inserted = await db.from(PRODUCTION).insert(buildProductionRow(staging.data, randomUUID(), now)).select().single();
      if (inserted.error) return dbError('Approve production insert', inserted.error);
      published = inserted.data;
    }

    const marked = await db.from(STAGING).update({ status: 'approved', updated_at: now }).eq('id', id);
    if (marked.error) return dbError('Approve staging update', marked.error);
    return json(200, { data: published });
  } catch {
    return json(500, { error: 'Places request failed' });
  }
}
