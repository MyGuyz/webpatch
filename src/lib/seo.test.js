import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameMeta, buildSitemap } from './seo.js';
import { createSiteData } from './site-data.js';

test('ลิงก์เกมมีชื่อเกมและรูปปกแบบที่อยู่เต็ม', () => {
  const meta = gameMeta({ id: 7, title: 'Zelda', console: { name: 'GBA' }, cover_url: '/api/cover/a.jpg', description: 'ก\n\nข' });
  assert.equal(meta.title, 'Zelda (GBA) แปลไทย — แมแปว');
  assert.equal(meta.description, 'ก ข');
  assert.equal(meta.image, 'https://maepaew.com/api/cover/a.jpg');
  assert.equal(meta.path, '/patch?game=7');
});

test('ไม่มีปก/คำอธิบายก็ยังได้ข้อความ และคำอธิบายยาวถูกตัด', () => {
  const bare = gameMeta({ id: 1, title: 'X' });
  assert.equal(bare.image, undefined);
  assert.match(bare.description, /แพตช์แปลไทยเกม X/);
  assert.equal([...gameMeta({ id: 1, title: 'X', description: 'a'.repeat(300) }).description].length, 151);
});

test('sitemap มีทุกเกมและ escape ถูก', () => {
  const out = buildSitemap([{ id: 1, patch_updated_at: '2026-01-02' }, { id: 2, patch_updated_at: '2026-03-04' }, { id: 3 }]);
  assert.equal(out.match(/<url>/g).length, 6);
  assert.match(out, /<loc>https:\/\/maepaew\.com\/<\/loc><lastmod>2026-03-04</);
  assert.match(out, /patch\?game=3<\/loc><\/url>/);
  assert.match(buildSitemap([{ id: 'a&b' }]), /a&amp;b/);
});

test('ข้อมูลร่วมในคำขอเดียวถามฐานข้อมูลครั้งเดียว และไม่ถามถ้าไม่มีใครขอ', async () => {
  let games = 0, links = 0;
  const site = createSiteData({
    getPublishedGames: async () => { games++; return []; },
    getConsoles: async () => [],
    getShopeeLinks: async () => { links++; return []; },
  });
  await Promise.all([site.games(), site.games()]);
  await site.games();
  assert.equal(games, 1);
  assert.equal(links, 0);
});
