import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');
const serviceFiles = [
  'src/services/placesService.ts',
  'src/services/adminService.ts',
  'src/services/mediaService.ts',
  'src/services/importService.ts',
];
const adminRouteFiles = [
  'src/app/api/admin/me/route.ts',
  'src/app/api/admin/users/route.ts',
  'src/app/api/admin/diag/route.ts',
];

test('single tourism_gs schema source defaults to tourism_gs and validates override shape', () => {
  const src = read('src/lib/tourismSchema.ts');
  assert.match(src, /process\.env\.NEXT_PUBLIC_FUNAGING_TOURISM_SCHEMA/);
  assert.match(src, /\? candidate : 'tourism_gs'/);
  assert.match(src, /\^\[a-z_\]\[a-z0-9_\]\*\$\/i/);
  const supabase = read('src/lib/supabase.ts');
  assert.match(supabase, /import \{ TOURISM_SCHEMA \} from '\.\/tourismSchema'/);
  assert.match(supabase, /export \{ TOURISM_SCHEMA \}/);
  assert.match(supabase, /supabase\.schema\(TOURISM_SCHEMA\)\.from\(table\)/);
});

test('client services address every guide-sources table through tourismFrom, never default public', () => {
  for (const file of serviceFiles) {
    const src = read(file);
    assert.ok(!/\bsupabase\s*\.\s*from\s*\(/.test(src), `${file}: default supabase.from() would hit public`);
    assert.match(src, /tourismFrom/, `${file}: must import/use tourismFrom`);
  }
  const places = read('src/services/placesService.ts');
  for (const table of ['production_places', 'staging_places']) {
    assert.match(places, new RegExp(`tourismFrom\\('${table}'\\)`));
    assert.ok(!new RegExp(`supabase\\s*\\.\\s*from\\('${table}'\\)`).test(places));
  }
  const admin = read('src/services/adminService.ts');
  for (const table of ['production_places', 'staging_places', 'admin_audit_logs', 'user_roles']) {
    assert.match(admin, new RegExp(`tourismFrom\\('${table}'\\)`));
  }
  const media = read('src/services/mediaService.ts');
  assert.match(media, /tourismFrom\('place_media'\)/);
  assert.match(media, /supabase\.storage\.from\('place-media'\)/, 'storage bucket access stays on storage API');
  const imp = read('src/services/importService.ts');
  assert.match(imp, /tourismFrom\('import_jobs'\)/);
});

test('staging save no longer silently falls back to localStorage in Supabase mode', () => {
  const src = read('src/services/placesService.ts');
  const start = src.indexOf('export async function saveStagingPlace');
  const end = src.indexOf('export async function deletePlace');
  assert.ok(start > -1 && end > start);
  const fn = src.slice(start, end);
  assert.ok(!/catch\s*\(/.test(fn), 'saveStagingPlace must not swallow remote errors');
  assert.match(fn, /if \(error\) throw new Error\('Staging place save failed: ' \+ error\.message\)/);
  assert.match(fn, /tourismFrom\('staging_places'\)/);
});

test('server admin routes scope every user_roles read to TOURISM_SCHEMA', () => {
  for (const file of adminRouteFiles) {
    const src = read(file);
    assert.match(src, /TOURISM_SCHEMA/, `${file}: must import TOURISM_SCHEMA`);
    assert.ok(!/\b(?:service|serviceForAuth)\s*\.\s*from\s*\(/.test(src), `${file}: unscoped service.from()`);
    const lines = src.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!/\.from\('user_roles'\)/.test(lines[i])) continue;
      const prev = i > 0 ? lines[i - 1] : '';
      const window = `${prev} ${lines[i]}`;
      assert.ok(/tourism|schema\(TOURISM_SCHEMA\)/.test(window), `${file}:${i + 1}: user_roles query is not schema-scoped`);
    }
  }
});
