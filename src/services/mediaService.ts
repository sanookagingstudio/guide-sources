import { MEDIA_UPLOAD_ENABLED } from '@/lib/constants';
import { hasRealSupabaseConfig, isPlaceholderValue } from '@/lib/env';
import { supabase } from '@/lib/supabase';
import type { PlaceMedia } from './mediaTypes';
import { getSessionToken, placesGet, placesPost } from './placesApi';
export type { PlaceMedia };

const mediaDisabled = () => !hasRealSupabaseConfig || !MEDIA_UPLOAD_ENABLED || isPlaceholderValue(process.env.NEXT_PUBLIC_SUPABASE_URL) || isPlaceholderValue(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) || isPlaceholderValue(process.env.VITE_SUPABASE_URL) || isPlaceholderValue(process.env.VITE_SUPABASE_ANON_KEY);

export async function listPlaceMedia(placeId: string) {
  // place_media has no browser grant; the route serves it to signed-in panel roles only.
  if (mediaDisabled() || !(await getSessionToken())) return [];
  const { data } = await placesGet({ media: placeId });
  return data as PlaceMedia[];
}

export async function uploadPlaceMedia(placeId: string, file: File, mediaType: 'image' | 'video', staging = true) {
  if (!MEDIA_UPLOAD_ENABLED || mediaDisabled()) throw new Error('Media upload is not enabled yet.');
  // Checked before the storage upload so a refused record does not leave an orphan file.
  if (!(await getSessionToken())) throw new Error('Sign in with an editor account to attach media.');
  const ext = file.name.split('.').pop() || 'bin';
  const path = `${placeId}/${crypto.randomUUID()}.${ext}`;
  const { error: uploadError } = await supabase.storage.from('place-media').upload(path, file, { upsert: false, contentType: file.type });
  if (uploadError) throw uploadError;
  const { data: publicData } = supabase.storage.from('place-media').getPublicUrl(path);
  const row = { place_id: staging ? null : placeId, staging_place_id: staging ? placeId : null, media_type: mediaType, storage_bucket: 'place-media', storage_path: path, public_url: publicData.publicUrl };
  const { data } = await placesPost({ action: 'media', row });
  return data as PlaceMedia;
}
