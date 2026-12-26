import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shrinkExistingCovers, COVER_LIMITS } from './cover-upload.js';

test('ย่อเฉพาะปกที่ใหญ่เกิน ข้ามปกจากเว็บอื่น และรูปที่พลาดไม่ทำให้รูปอื่นหยุด', async (t) => {
  t.mock.method(console, 'error', () => {});
  const sizes = { big: COVER_LIMITS.targetBytes + 1, small: 10 };
  const updates = [];
  const supabase = {
    from: () => ({
      update: (value) => {
        const where = {};
        const chain = { eq: (k, v) => { where[k] = v; return chain; }, then: (ok) => { updates.push({ value, where }); ok({ error: null }); } };
        return chain;
      },
    }),
  };
  const games = ['broken', 'big', 'small'].map((slug, id) => ({ id, slug, title: slug, cover_url: `/api/cover/${slug}` }));
  games.push({ id: 9, slug: 'ext', title: 'ext', cover_url: 'https://example.com/a.jpg' }, { id: 10, slug: 'none', title: 'none', cover_url: null });

  const result = await shrinkExistingCovers(supabase, games, {
    toSrc: (url) => url,
    fetchFile: async (src) => {
      const size = sizes[src.split('/').pop()];
      return size ? new Response(new Uint8Array(size)) : new Response('', { status: 502 });
    },
    upload: async () => 'new-url',
  });
  assert.deepEqual(result, { done: 1, failed: 1 });
  assert.deepEqual(updates, [{ value: { cover_url: 'new-url' }, where: { id: 1, cover_url: '/api/cover/big' } }]);
});
