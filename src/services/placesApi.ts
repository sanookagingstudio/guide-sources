import { supabase } from '@/lib/supabase';

/** Browser-side caller for /api/places. */
export class PlacesApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function getSessionToken() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || '';
}

async function call(url: string, init: RequestInit, token: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(url, { ...init, headers, cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new PlacesApiError(payload?.error || `Places API failed (${response.status})`, response.status);
  }
  return payload;
}

/** Public submission: deliberately sends no token. */
export const submitPlace = (place: unknown) =>
  call('/api/places', { method: 'POST', body: JSON.stringify({ action: 'submit', place }) }, '');

export const placesGet = async (query: Record<string, string>) =>
  call(`/api/places?${new URLSearchParams(query)}`, { method: 'GET' }, await getSessionToken());

export const placesPost = async (body: Record<string, unknown>) =>
  call('/api/places', { method: 'POST', body: JSON.stringify(body) }, await getSessionToken());
