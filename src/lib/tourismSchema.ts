// Single source of truth for the guide-sources PostgREST schema.
// DEC-014 / DEC-014 two-project rule: the guide tables live in the Club project under `tourism_gs`;
// there is no `public.production_places` / `public.staging_places` / `public.user_roles` for this app.
// PostgREST selects the schema via Accept-Profile (supabase-js `.schema(...)`), so every client-side
// service and every server-side admin route must use this schema explicitly. Keep the name overridable
// for a preview/staging schema without a code change.
export const TOURISM_SCHEMA = (() => {
  const candidate = String(process.env.NEXT_PUBLIC_FUNAGING_TOURISM_SCHEMA || '').trim();
  return /^[a-z_][a-z0-9_]*$/i.test(candidate) ? candidate : 'tourism_gs';
})();
