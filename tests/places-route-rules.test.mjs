import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildStagingFields,
  buildProductionRow,
  isUuid,
  resolveRole,
  roleAllows,
} from '../src/lib/placeRules.ts';

const valid = { name: ' Cafe ', province: 'เชียงใหม่', category: 'คาเฟ่', rating: 4, amenities: ['a'], alerts: [] };

test('submission keeps only table columns and ignores client-controlled state', () => {
  const result = buildStagingFields({
    ...valid,
    id: 'client-id',
    status: 'approved',
    rejection_reason: 'x',
    submitted_by: 'someone',
    source_staging_id: 'y',
    created_at: '2000-01-01',
    local_media: [{}],
    source_channel: 'line_or_public_link',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.fields).sort(), [
    'alerts', 'amenities', 'category', 'google_maps_url', 'name', 'other_category',
    'phone', 'province', 'rating', 'recommender', 'sub_category', 'suggestion',
  ]);
  assert.equal(result.fields.name, 'Cafe');
  assert.deepEqual(result.ignoredFields, []);
});

test('filled-in form fields that have no column are reported, never silently dropped', () => {
  const result = buildStagingFields({ ...valid, contributor_name: 'Nok', email: 'a@b.c', media_url: '', line_display_name: null });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ignoredFields, ['contributor_name', 'email']);
  assert.equal('email' in result.fields, false);
});

test('submission requires name, province and category', () => {
  for (const key of ['name', 'province', 'category']) {
    assert.equal(buildStagingFields({ ...valid, [key]: '  ' }).ok, false, key);
  }
  for (const bad of [null, 'text', [], undefined]) assert.equal(buildStagingFields(bad).ok, false);
});

test('rating and list values are normalised and oversized input is refused', () => {
  assert.equal(buildStagingFields({ ...valid, rating: '3' }).fields.rating, 3);
  assert.equal(buildStagingFields({ ...valid, rating: 99 }).fields.rating, 5);
  assert.equal(buildStagingFields({ ...valid, rating: 'abc' }).fields.rating, 5);
  assert.deepEqual(buildStagingFields({ ...valid, amenities: 'parking', alerts: [1, 'hot', ''] }).fields.amenities, ['parking']);
  assert.deepEqual(buildStagingFields({ ...valid, alerts: [1, 'hot', ''] }).fields.alerts, ['hot']);
  assert.equal(buildStagingFields({ ...valid, suggestion: 'x'.repeat(5001) }).ok, false);
  assert.equal(buildStagingFields({ ...valid, amenities: Array(101).fill('a') }).ok, false);
});

test('production row is built from the staging row with a server id and approved status', () => {
  const row = buildProductionRow(
    { ...valid, id: 'staging-1', status: 'pending', rejection_reason: 'old', submitted_by: 'u' },
    'prod-1',
    '2026-11-26T00:00:00.000Z',
  );
  assert.equal(row.id, 'prod-1');
  assert.equal(row.source_staging_id, 'staging-1');
  assert.equal(row.status, 'approved');
  assert.equal(row.created_at, '2026-11-26T00:00:00.000Z');
  assert.equal(row.updated_at, '2026-11-26T00:00:00.000Z');
  assert.equal('rejection_reason' in row, false);
});

test('role resolution matches api/admin/me and gates by level', () => {
  assert.equal(resolveRole([{ role: 'viewer' }, { role: 'admin' }]), 'admin');
  assert.equal(resolveRole([{ role: 'viewer' }, { role: 'editor' }]), 'editor');
  assert.equal(resolveRole([{ role: 'member' }]), null);
  assert.equal(resolveRole(null), null);
  assert.equal(roleAllows('viewer', 'viewer'), true);
  assert.equal(roleAllows('viewer', 'editor'), false);
  assert.equal(roleAllows('editor', 'editor'), true);
  assert.equal(roleAllows('admin', 'editor'), true);
  assert.equal(roleAllows(null, 'viewer'), false);
});

test('only real uuids are accepted as record ids', () => {
  assert.equal(isUuid('123e4567-e89b-42d3-a456-426614174000'), true);
  for (const bad of ['local-1', '', 'x),place_id.not.is.null', undefined]) assert.equal(isUuid(bad), false);
});

const read = (file) => readFileSync(file, 'utf8');

test('a viewer may only list: reading one record by id needs editor or admin', () => {
  const route = read('src/app/api/places/route.ts');
  assert.match(route, /params\.get\('id'\)[\s\S]*?requireRole\(request, 'editor'\)[\s\S]*?export async function POST/);
});

test('services never address a tourism_gs table through the public-schema browser client', () => {
  for (const file of ['src/services/adminService.ts', 'src/services/placesService.ts', 'src/services/mediaService.ts']) {
    assert.doesNotMatch(read(file), /supabase\s*\.from\(\s*(table\b|['"](staging_places|production_places|place_media|admin_audit_logs|gs_admin_audit_logs))/, file);
  }
  assert.match(read('src/services/placesService.ts'), /tourismFrom\('production_places'\)/);
});

test('every non-submit path of the places route is gated by a role', () => {
  const route = read('src/app/api/places/route.ts');
  assert.match(route, /db:\s*\{\s*schema:\s*TOURISM_SCHEMA\s*\}/);
  assert.match(route, /from\('user_roles'\)/);
  // GET is gated before any query; POST gates everything that is not 'submit'.
  assert.match(route, /export async function GET[\s\S]*?requireRole\(request, 'viewer'\)/);
  assert.match(route, /action === 'submit'[\s\S]*?requireRole\(request, 'editor'\)/);
  assert.doesNotMatch(route, /console\.\w+\([^)]*(serviceRoleKey|anonKey|token|authorization)/i);
});
