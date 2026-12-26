import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isWithinRateLimit, MAX_PER_WINDOW } from './rate-limit.js';

const rpcOnly = (result) => ({ rpc: async () => result, from: () => assert.fail('ไม่ควรแตะตารางตรงๆ') });

test('ใช้คำตอบจากฟังก์ชันในฐานข้อมูล', async () => {
  assert.equal(await isWithinRateLimit(rpcOnly({ data: true, error: null }), 'h'), true);
  assert.equal(await isWithinRateLimit(rpcOnly({ data: false, error: null }), 'h'), false);
});

test('ฐานข้อมูลมีปัญหา: ปล่อยผ่าน', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.equal(await isWithinRateLimit(rpcOnly({ data: null, error: { code: '57014' } }), 'h'), true);
});

test('ยังไม่ได้รัน migration 0014: วิธีเดิมยังจำกัดจำนวนครั้งอยู่', async () => {
  let row = null;
  const supabase = {
    rpc: async () => ({ data: null, error: { code: 'PGRST202' } }),
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }),
      upsert: async (value) => { row = value; },
      update: (value) => ({ eq: async () => { row = { ...row, ...value }; } }),
    }),
  };
  for (let i = 0; i < MAX_PER_WINDOW; i++) assert.equal(await isWithinRateLimit(supabase, 'h'), true);
  assert.equal(await isWithinRateLimit(supabase, 'h'), false);
});
