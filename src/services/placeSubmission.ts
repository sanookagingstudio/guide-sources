// Candidate places are submitted through the Club database function; approval happens in Main Web's Place Bank.
export const PLACE_BANK_URL = 'https://funaging.club/staff/place-bank';

const FIELDS = ['name', 'province', 'category', 'other_category', 'sub_category', 'google_maps_url', 'phone',
  'recommender', 'suggestion', 'rating', 'amenities', 'alerts'] as const;

const MESSAGES: [RegExp, string][] = [
  [/LOGIN_REQUIRED|permission denied/i, 'กรุณาเข้าสู่ระบบก่อนส่งสถานที่'],
  [/DUPLICATE_PENDING/, 'สถานที่นี้รออนุมัติอยู่แล้ว'],
  [/TOO_MANY_PENDING/, 'มีรายการรออนุมัติของคุณมากเกินไป กรุณารอทีมตรวจก่อน'],
  [/NAME_PROVINCE_CATEGORY_REQUIRED/, 'กรุณากรอกชื่อสถานที่ จังหวัด และหมวดหมู่'],
];

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> };

export async function submitPlaceCandidate<T extends object>(client: Rpc, place: T): Promise<T & { id: string }> {
  const input = place as Record<string, unknown>;
  if (input.id) throw new Error(`แก้ไขรายการที่นี่ไม่ได้ กรุณาตรวจและแก้ไขที่ ${PLACE_BANK_URL}`);
  const payload = Object.fromEntries(FIELDS.filter((key) => input[key] !== undefined).map((key) => [key, input[key]]));
  const { data, error } = await client.rpc('funaging_guide_submit', { p_place: payload });
  if (error) {
    const known = MESSAGES.find(([pattern]) => pattern.test(error.message));
    throw new Error(known ? known[1] : `บันทึกไม่สำเร็จ: ${error.message}`);
  }
  return { ...place, ...(data as { id: string }) };
}
