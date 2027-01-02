// The real submission helper: sends only submitter-controlled fields to the RPC and never reports a
// failed save as a success.
import test from 'node:test';
import assert from 'node:assert/strict';
import { submitPlaceCandidate } from '../src/services/placeSubmission.ts';

const client = (result) => { const calls = []; return { calls, rpc: async (fn, args) => { calls.push([fn, args]); return result; } }; };
const form = { name: 'ร้านใหม่', province: 'ลำปาง', category: 'อาหาร', status: 'approved', id: '', local_media: [1] };

test('submits through funaging_guide_submit without client-controlled status or local fields', async () => {
  const c = client({ data: { id: 'abc', status: 'pending' }, error: null });
  assert.equal((await submitPlaceCandidate(c, form)).id, 'abc');
  const [[fn, args]] = c.calls;
  assert.equal(fn, 'funaging_guide_submit');
  assert.equal(args.p_place.name, 'ร้านใหม่');
  for (const key of ['status', 'id', 'local_media']) assert.equal(key in args.p_place, false, key);
});

test('a server refusal is thrown with a Thai explanation', async () => {
  for (const [message, expected] of [['LOGIN_REQUIRED', /เข้าสู่ระบบ/], ['DUPLICATE_PENDING', /รออนุมัติอยู่แล้ว/],
    ['permission denied for function funaging_guide_submit', /เข้าสู่ระบบ/], ['boom', /boom/]]) {
    await assert.rejects(submitPlaceCandidate(client({ data: null, error: { message } }), form), expected);
  }
});

test('editing an existing record is refused and points to the Place Bank', async () => {
  const c = client({ data: null, error: null });
  await assert.rejects(submitPlaceCandidate(c, { ...form, id: 'x1' }), /funaging\.club\/staff\/place-bank/);
  assert.equal(c.calls.length, 0);
});
