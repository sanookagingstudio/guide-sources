import { isSupabaseConfigured, tourismFrom } from '@/lib/supabase';
import { getSessionToken, PlacesApiError, placesGet, placesPost, submitPlace } from './placesApi';
import { normalizeCategoryLabel } from '@/lib/constants';
import { findLocalDuplicatePlaceName, listLocalPlaces, saveLocalPlace } from './localStorageProvider';
import { listLocalStagingPlaces, listLocalRejectedPlaces, listLocalDuplicateSuggestions } from './localStorageProvider';

export type PlaceStatus = 'pending' | 'approved' | 'rejected';
export type LocalMediaRecord = {
  id?: string;
  media_type: 'image' | 'video';
  file_name: string;
  data_url?: string;
  media_url?: string;
  media_caption?: string;
  created_at?: string;
};
export type PlaceRecord = {
  id?: string; source_staging_id?: string | null; name: string; province: string; category: string; other_category?: string | null; sub_category?: string | null; google_maps_url?: string | null; phone?: string | null; line?: string | null; recommender?: string | null; suggestion?: string | null; rejection_reason?: string | null; rating: number; amenities: string[]; alerts: string[]; status?: PlaceStatus; created_at?: string; updated_at?: string; local_media?: LocalMediaRecord[]; contributor_name?: string | null; line_display_name?: string | null; email?: string | null; media_type?: 'image' | 'video' | null; media_url?: string | null; media_caption?: string | null; source_channel?: string | null;
};
export type PlaceFilters = { keyword?: string; province?: string; category?: string; sub_category?: string; amenities?: string[]; alerts?: string[]; rating?: number };

const text = (v?: string | null) => (v || '').trim();
export function applyLocalFilters<T extends PlaceRecord>(places: T[], filters: PlaceFilters) {
  const keyword = text(filters.keyword).toLowerCase();
  return places.filter((p) => {
    const haystack = [p.name, p.province, p.category, p.other_category, p.sub_category, p.phone, p.recommender, p.suggestion, ...(p.amenities || []), ...(p.alerts || [])].join(' ').toLowerCase();
    const normalizedCategory = normalizeCategoryLabel(p.category || '');
    return (
      (!keyword || haystack.includes(keyword))
      && (!filters.province || p.province === filters.province)
      && (!filters.category || normalizedCategory === filters.category)
      && (!filters.sub_category || p.sub_category === filters.sub_category)
      && (!filters.rating || Number(p.rating) >= filters.rating)
      && (!filters.amenities?.length || filters.amenities.every((a) => p.amenities?.includes(a)))
      && (!filters.alerts?.length || filters.alerts.every((a) => p.alerts?.includes(a)))
    );
  });
}
export async function listApprovedPlaces(filters: PlaceFilters = {}, options?: { onWarning?: (message: string) => void }) {
  const localRows = listLocalPlaces(filters);
  if (!isSupabaseConfigured) return localRows;

  try {
    const { data, error } = await tourismFrom('production_places').select('*').eq('status', 'approved').order('updated_at', { ascending: false });
    if (error) throw error;
    const remoteRows = applyLocalFilters((data || []) as PlaceRecord[], filters);
    const mergedRemote = remoteRows.map((remote) => {
      const local = localRows.find((place) => place.id === remote.id);
      return local?.local_media ? { ...remote, local_media: local.local_media } : remote;
    });
    const merged = [...mergedRemote, ...localRows.filter((place) => !remoteRows.some((row) => row.id === place.id))];
    return merged;
  } catch (error) {
    options?.onWarning?.('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ จึงใช้ข้อมูลในเบราว์เซอร์แทน');
    return localRows;
  }
}
export async function listStagingPlaces() {
  if (!isSupabaseConfigured) return listLocalStagingPlaces();
  const { data } = await placesGet({ list: 'pending' });
  return data as PlaceRecord[];
}

export async function listRejectedPlaces() {
  if (!isSupabaseConfigured) return listLocalRejectedPlaces();
  const { data } = await placesGet({ list: 'rejected' });
  return data as PlaceRecord[];
}

export async function getPlaceById(id: string, table: 'staging_places' | 'production_places' = 'production_places') {
  if (table === 'staging_places') {
    const { data } = await placesGet({ id, table: 'staging' });
    return data as PlaceRecord;
  }
  const { data, error } = await tourismFrom('production_places').select('*').eq('id', id).single();
  if (error) throw error;
  return data as PlaceRecord;
}

/** Only editors may read the staging queue; for everyone else there is no duplicate hint. */
export async function findDuplicatePlaceName(name: string, excludeId?: string) {
  if (!isSupabaseConfigured) return findLocalDuplicatePlaceName(name, excludeId);
  if (!(await getSessionToken())) return null;
  try {
    const { data } = await placesPost({ action: 'duplicate', name: text(name), excludeId });
    return data as PlaceRecord | null;
  } catch (error) {
    if (error instanceof PlacesApiError && (error.status === 401 || error.status === 403)) return null;
    throw error;
  }
}

/**
 * A record without id is a public submission; one with id is an editor's change to a staging row.
 * A remote failure throws: reporting a browser-only copy as saved loses the submission.
 * `ignored_fields` lists filled-in fields the database has no column for.
 */
export async function saveStagingPlace(place: PlaceRecord): Promise<PlaceRecord & { ignored_fields?: string[] }> {
  if (!isSupabaseConfigured) return saveLocalPlace({ ...place, status: place.status || 'pending' });
  const payload = toSafeStagingPayload(place);
  if (place.id) {
    const { data, ignored_fields } = await placesPost({ action: 'update', id: place.id, place: payload });
    return { ...(data as PlaceRecord), ignored_fields };
  }
  const { id, ignored_fields } = await submitPlace(payload);
  return { ...payload, id: id as string, ignored_fields };
}

export async function deletePlace(id: string, table: 'staging_places' | 'production_places') {
  if (!isSupabaseConfigured) {
    const { deleteLocalPlace } = await import('./localStorageProvider');
    return deleteLocalPlace(id, table);
  }
  await placesPost({ action: 'delete', id, table });
}



export async function listDuplicateSuggestions() {
  if (!isSupabaseConfigured) return listLocalDuplicateSuggestions();
  return [];
}

function toSafeStagingPayload(place: PlaceRecord) {
  const {
    id,
    source_staging_id,
    created_at,
    updated_at,
    local_media,
    ...payload
  } = place;

  return {
    ...payload,
    status: 'pending' as PlaceStatus,
    updated_at: new Date().toISOString()
  };
}

export async function createPendingPlace(place: PlaceRecord) {
  return saveStagingPlace({
    ...place,
    status: 'pending',
    source_channel: place.source_channel || 'line_or_public_link',
  });
}


