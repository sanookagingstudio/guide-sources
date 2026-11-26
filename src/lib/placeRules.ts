// Pure rules for /api/places. No imports, so `node --test` can exercise them directly.

export type GsRole = 'admin' | 'editor' | 'viewer';

const REQUIRED_TEXT = ['name', 'province', 'category'] as const;
const OPTIONAL_TEXT = ['other_category', 'sub_category', 'google_maps_url', 'phone', 'recommender', 'suggestion'] as const;
// Member form fields that tourism_gs.staging_places has no column for.
const NO_COLUMN = ['contributor_name', 'line_display_name', 'line', 'email', 'media_type', 'media_url', 'media_caption'] as const;

const MAX_TEXT = 5000;
const MAX_ITEMS = 100;

export type StagingFields = {
  name: string;
  province: string;
  category: string;
  other_category: string | null;
  sub_category: string | null;
  google_maps_url: string | null;
  phone: string | null;
  recommender: string | null;
  suggestion: string | null;
  rating: number;
  amenities: string[];
  alerts: string[];
};

export type StagingResult =
  | { ok: true; fields: StagingFields; ignoredFields: string[] }
  | { ok: false; error: string };

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const asText = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

// CSV imports deliver a single string where the form delivers an array.
const asList = (value: unknown): string[] => {
  const items: unknown[] = Array.isArray(value) ? value : [value];
  return items.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
};

/** Whitelists the staging columns a client may write. id, status and rejection_reason are never taken from the client. */
export function buildStagingFields(input: unknown): StagingResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'Invalid place' };
  const row = input as Record<string, unknown>;

  const text: Record<string, string> = {};
  for (const key of [...REQUIRED_TEXT, ...OPTIONAL_TEXT]) {
    text[key] = asText(row[key]);
    if (text[key].length > MAX_TEXT) return { ok: false, error: `Field too long: ${key}` };
  }
  const missing = REQUIRED_TEXT.filter((key) => !text[key]);
  if (missing.length) return { ok: false, error: `Missing required field: ${missing.join(', ')}` };

  const amenities = asList(row.amenities);
  const alerts = asList(row.alerts);
  for (const list of [amenities, alerts]) {
    if (list.length > MAX_ITEMS || list.some((item) => item.length > MAX_TEXT)) return { ok: false, error: 'List too long' };
  }

  const rating = Math.round(Number(row.rating));

  return {
    ok: true,
    fields: {
      name: text.name,
      province: text.province,
      category: text.category,
      other_category: text.other_category || null,
      sub_category: text.sub_category || null,
      google_maps_url: text.google_maps_url || null,
      phone: text.phone || null,
      recommender: text.recommender || null,
      suggestion: text.suggestion || null,
      rating: rating >= 1 && rating <= 5 ? rating : 5,
      amenities,
      alerts,
    },
    ignoredFields: NO_COLUMN.filter((key) => asText(row[key]) !== ''),
  };
}

/** Production record for an approved staging row. Neither table has a default for id. */
export function buildProductionRow(staging: Record<string, unknown>, id: string, now: string) {
  return {
    id,
    source_staging_id: staging.id as string,
    submitted_by: staging.submitted_by ?? null,
    name: staging.name,
    province: staging.province,
    category: staging.category,
    other_category: staging.other_category ?? null,
    sub_category: staging.sub_category ?? null,
    google_maps_url: staging.google_maps_url ?? null,
    phone: staging.phone ?? null,
    recommender: staging.recommender ?? null,
    suggestion: staging.suggestion ?? null,
    rating: Number(staging.rating || 5),
    amenities: Array.isArray(staging.amenities) ? staging.amenities : [],
    alerts: Array.isArray(staging.alerts) ? staging.alerts : [],
    status: 'approved',
    created_at: now,
    updated_at: now,
  };
}

/** Same precedence as /api/admin/me. */
export function resolveRole(rows: Array<{ role?: unknown }> | null | undefined): GsRole | null {
  const roles = (rows || []).map((row) => row.role);
  return (['admin', 'editor', 'viewer'] as const).find((role) => roles.includes(role)) || null;
}

export function roleAllows(role: GsRole | null, required: 'viewer' | 'editor') {
  if (!role) return false;
  return required === 'viewer' || role === 'admin' || role === 'editor';
}
