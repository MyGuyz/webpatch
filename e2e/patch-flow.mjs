/**
 * ทดสอบหน้าเว็บจริงในเบราว์เซอร์
 *
 * ครอบคลุมสิ่งที่ unit test พิสูจน์ไม่ได้: หน้าเว็บ render ถูกไหม
 * ผู้ใช้กดตามลำดับแล้วไปต่อได้ไหม การอ่านไฟล์/คำนวณ SHA1/แปะแพตช์
 * ในเบราว์เซอร์จริงทำงานไหม และไฟล์ผลลัพธ์ออกมาถูกต้องหรือเปล่า
 *
 * ตัวกลางที่ดึงแพตช์จาก GitHub ถูกดักไว้ตรงนี้ เพื่อให้ทดสอบได้โดยไม่ต้องพึ่งเน็ต
 * (ตรรกะของตัวกลางเองมี unit test แยกที่ src/pages/api/patch-file/proxy.test.js)
 */

import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const BASE = process.env.BASE_URL ?? 'http://localhost:4321';
const ascii = (text) => Array.from(text, (c) => c.charCodeAt(0));

const SOURCE = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

// แพตช์ IPS: เขียนทับ 3 ไบต์ที่ตำแหน่ง 2 ด้วย AA BB CC
const PATCH = Buffer.from([
  ...ascii('PATCH'),
  0x00, 0x00, 0x02,
  0x00, 0x03,
  0xaa, 0xbb, 0xcc,
  ...ascii('EOF'),
]);

const EXPECTED = Buffer.from([0, 1, 0xaa, 0xbb, 0xcc, 5, 6, 7, 8, 9]);

// เกมหลายแผ่นตัวอย่าง (Two Disc Sample ใน seed-games.js) — แต่ละแผ่นมีไฟล์ต้นฉบับและแพตช์ของตัวเอง
// แพตช์แผ่น N เขียนทับไบต์ตำแหน่ง 0 ด้วยเลข 0xD0 + N ผลลัพธ์จึงบอกได้ว่าใช้แพตช์ของแผ่นไหน
const DISC_SOURCES = {
  1: Buffer.from(Array.from({ length: 10 }, (_, i) => 10 + i)),
  2: Buffer.from(Array.from({ length: 10 }, (_, i) => 20 + i)),
};
const discPatch = (n) => Buffer.from([...ascii('PATCH'), 0, 0, 0, 0, 1, 0xd0 + n, ...ascii('EOF')]);
const patchRequests = [];

const results = [];
function check(name, fn) {
  return fn().then(
    () => { results.push(`  ✓ ${name}`); },
    (error) => { results.push(`  ✗ ${name}\n      ${error.message}`); process.exitCode = 1; }
  );
}

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}
);
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });

// ข้ามคู่มือมือใหม่ที่เด้งขึ้นอัตโนมัติ 500ms หลังโหลดหน้า ไม่งั้นมันจะมาบังปุ่มต่างๆ
// ระหว่างเทสต์วิ่งเร็วกว่าคนจริงกดเยอะ
await context.addInitScript(() => localStorage.setItem('webpatchGuideSeen', '1'));

// เน็ตในเครื่องทดสอบเข้า Google Fonts ไม่ได้ ตัดทิ้งไปเลยจะได้ไม่ค้างรอ
await context.route('https://fonts.googleapis.com/**', (route) => route.abort());
await context.route('https://fonts.gstatic.com/**', (route) => route.abort());

// ดักคำขอไฟล์แพตช์ แล้วตอบด้วยแพตช์ทดสอบข้างบน
await context.route('**/api/patch-file/**', (route) => {
  const url = new URL(route.request().url());
  patchRequests.push(url.pathname + url.search);
  const disc = url.searchParams.get('disc');
  const body = url.pathname.endsWith('/4') ? discPatch(Number(disc ?? 1)) : PATCH;
  return route.fulfill({ status: 200, contentType: 'application/octet-stream', body });
});

const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

console.log('\nหน้าแรก');

await check('โหลดหน้าแรกได้และแสดงชื่อเว็บ', async () => {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  assert.match(await page.locator('h1').first().textContent(), /แมแปว/);
});

await check('แสดงเกมที่พร้อมให้แปะ', async () => {
  assert.ok(await page.getByText('Bahamut Lagoon').first().isVisible());
});

await check('คลังเกม: ค้นหา กดเครื่องเล่น และจำตัวกรองไว้ในลิงก์', async () => {
  const visibleTitles = () => page.locator('[data-library-grid="ready"] > :not([hidden]) .game__title').allTextContents();

  await page.fill('[data-filter-q]', 'golden');
  assert.deepEqual(await visibleTitles(), ['Golden Sun: The Lost Age']);
  assert.match(page.url(), /q=golden/);

  await page.fill('[data-filter-q]', '');
  await page.locator('.chip', { hasText: 'Super Famicom' }).click();
  assert.deepEqual(await visibleTitles(), ['Bahamut Lagoon']);
  assert.match(page.url(), /console=snes/);

  await page.fill('[data-filter-q]', 'ไม่มีเกมนี้แน่นอน');
  assert.ok(await page.locator('[data-library-empty]').isVisible(), 'ต้องบอกว่าไม่พบเกม');
  await page.click('[data-filter-clear]');
  assert.equal((await visibleTitles()).length, 3);
});

await check('คลังเกม: เปิดลิงก์ที่มีตัวกรองแล้วขึ้นผลที่กรองทันที + เรียงตามชื่อ', async () => {
  await page.goto(`${BASE}/?console=gba`, { waitUntil: 'domcontentloaded' });
  const titles = await page.locator('[data-library-grid="ready"] > :not([hidden]) .game__title').allTextContents();
  assert.deepEqual(titles, ['Golden Sun: The Lost Age']);

  await page.goto(`${BASE}/?sort=title`, { waitUntil: 'domcontentloaded' });
  const sorted = await page.locator('[data-library-grid="ready"] > :not([hidden]) .game__title').allTextContents();
  assert.deepEqual(sorted, ['Bahamut Lagoon', 'Golden Sun: The Lost Age', 'Two Disc Sample']);
});

await check('บอกผู้ใช้ว่าไฟล์เกมไม่ถูกอัปโหลด', async () => {
  assert.ok(await page.getByText(/ไม่ถูกส่งออกจากเครื่อง/).first().isVisible());
});

await check('เมนูล่างพาไปหน้าอื่นได้ครบ ไม่มีลิงก์ตาย', async () => {
  for (const path of ['/patch', '/progress', '/report-bug', '/']) {
    const response = await page.goto(`${BASE}${path}`);
    assert.equal(response.status(), 200, `${path} ตอบ ${response.status()}`);
  }
});

console.log('หน้าแปะแพตช์');

await page.goto(`${BASE}/patch`, { waitUntil: 'domcontentloaded' });

await check('ตอนแรกยังไม่โชว์ขั้นตอนถัดไป จนกว่าจะเลือกเกม', async () => {
  assert.ok(await page.locator('#step-file').isHidden());
});

await check('เลือกเกมแล้วขั้นตอนถัดไปโผล่ขึ้นมา', async () => {
  await page.locator('#game-list .pick', { hasText: 'Bahamut Lagoon' }).click();
  await page.waitForSelector('#step-file:not([hidden])');
  assert.match(await page.locator('#info-title').textContent(), /Bahamut Lagoon/);
  assert.ok(await page.locator('#game-change').isVisible(), 'ต้องมีปุ่มเปลี่ยนเกม');
  assert.match(page.url(), /[?&]game=\d+/, 'ลิงก์ต้องบอกเกมที่เลือก');
  assert.equal(await page.locator('#game-list .pick:visible').count(), 1, 'รายการต้องยุบเหลือเกมที่เลือก');
});

await check('กรองเกมตามเครื่องเล่นและช่องค้นหา', async () => {
  await page.click('#game-change');
  await page.locator('#game-picker .chip', { hasText: 'Game Boy Advance' }).click();
  const titles = await page.locator('#game-list .pick:visible .pick__title').allTextContents();
  assert.ok(titles.some((t) => t.includes('Golden Sun')), 'ควรมี Golden Sun');
  assert.ok(!titles.some((t) => t.includes('Bahamut')), 'ไม่ควรมีเกมของเครื่องอื่น');

  await page.locator('#game-picker .chip', { hasText: 'ทั้งหมด' }).click();
  await page.fill('#game-picker input[type=search]', 'bahamut');
  const found = await page.locator('#game-list .pick:visible .pick__title').allTextContents();
  assert.deepEqual(found, ['Bahamut Lagoon']);

  await page.fill('#game-picker input[type=search]', 'ไม่มีเกมนี้แน่นอน');
  assert.ok(await page.locator('#game-list-empty').isVisible(), 'ต้องบอกว่าไม่พบเกม');
  await page.fill('#game-picker input[type=search]', '');
});

await check('ปฏิเสธไฟล์ผิดรุ่น ขึ้นป๊อปอัปแจ้งเตือน และไม่มีปุ่มแปะให้กด', async () => {
  await page.locator('#game-list .pick', { hasText: 'Bahamut Lagoon' }).click();
  await page.setInputFiles('#source-file', {
    name: 'wrong.sfc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from([9, 9, 9, 9]),
  });
  await page.locator('#file-msgbox.open').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#file-msgbox-ok.open').count(), 0, 'ป๊อปอัปไฟล์ใช้ได้ต้องไม่ขึ้น');
});

await check('เลือกไฟล์บีบอัด (.zip) ถูกปฏิเสธด้วยป๊อปอัปข้อความเฉพาะ', async () => {
  await page.setInputFiles('#source-file', {
    name: 'archive.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]),
  });
  await page.locator('#file-msgbox-zip.open').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#file-msgbox.open').count(), 0, 'ป๊อปอัปไฟล์ผิดรุ่นต้องปิดอยู่');
});

await check('รับไฟล์ที่ตรงรุ่น เด้งป๊อปอัปไฟล์ใช้ได้ พร้อมปุ่มแปะ', async () => {
  await page.setInputFiles('#source-file', {
    name: 'bahamut.sfc',
    mimeType: 'application/octet-stream',
    buffer: SOURCE,
  });
  await page.locator('#file-msgbox-ok.open').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#file-msgbox-zip.open').count(), 0, 'ป๊อปอัปไฟล์บีบอัดต้องปิดอยู่');
  assert.match(await page.locator('#apply-btn').textContent(), /แปะแพตช์ภาษาไทย/);
  assert.ok(await page.locator('#apply-btn').isEnabled());
});

await check('แปะแพตช์แล้วปุ่มเปลี่ยนเป็นปุ่มดาวน์โหลดในป๊อปอัปเดิม (ยังไม่เด้งป๊อปอัปคู่มือ)', async () => {
  await page.click('#apply-btn');
  await page.waitForFunction(
    () => document.getElementById('apply-btn').dataset.phase === 'download',
    null,
    { timeout: 15000 }
  );
  assert.match(await page.locator('#apply-btn').textContent(), /ดาวน์โหลดไฟล์ภาษาไทย/);
  assert.ok(await page.locator('#file-msgbox-ok').evaluate((e) => e.classList.contains('open')), 'ป๊อปอัปไฟล์ใช้ได้ต้องยังเปิดอยู่');
  assert.equal(await page.locator('#patch-done-modal.open').count(), 0, 'ป๊อปอัปคู่มือยังไม่ควรเด้งตอนนี้');
});

await check('กดปุ่มดาวน์โหลด: ไฟล์ถูกต้องทุกไบต์ ตั้งชื่อลงท้าย _TH แล้วเด้งป๊อปอัปคู่มือเปิดเล่น', async () => {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#apply-btn'),
  ]);

  assert.equal(download.suggestedFilename(), 'bahamut_TH.sfc');

  const path = await download.path();
  const actual = await import('node:fs/promises').then((fs) => fs.readFile(path));

  assert.equal(
    createHash('sha1').update(actual).digest('hex'),
    createHash('sha1').update(EXPECTED).digest('hex'),
    `ไฟล์ผลลัพธ์ไม่ตรง: ได้ [${[...actual]}] ควรเป็น [${[...EXPECTED]}]`
  );

  await page.locator('#patch-done-modal.open').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#file-msgbox-ok.open').count(), 0, 'ป๊อปอัปไฟล์ใช้ได้ต้องปิดไปแล้ว');
  assert.match(await page.locator('#patch-done-title').textContent(), /Bahamut Lagoon/);
  assert.match(await page.locator('#patch-done-filename').textContent(), /bahamut_TH\.sfc/);
  assert.ok(await page.getByText('เปิดเล่นยังไง?').isVisible());
});

await check('ไม่มีปุ่มแชร์อีกต่อไป', async () => {
  assert.equal(await page.locator('#share-btn').count(), 0);
});

await check('ไม่มีปุ่มดาวน์โหลดไฟล์เกมซ้ำในป๊อปอัปคู่มือ (โหลดไปแล้วในป๊อปอัปก่อนหน้า)', async () => {
  assert.equal(await page.locator('#download-btn').count(), 0);
});

await check('ไม่มีปุ่มดาวน์โหลดภาพปกในป๊อปอัปแปะเสร็จอีกต่อไป', async () => {
  assert.equal(await page.locator('#patch-done-cover-dl').count(), 0);
});

await check('ปิดป๊อปอัปแปะเสร็จได้ด้วยปุ่มกากบาท', async () => {
  await page.click('#patch-done-close');
  await page.locator('#patch-done-modal:not(.open)').waitFor({ state: 'attached' });
});

console.log('เกมหลายแผ่น');

const readDownload = async (download) =>
  import('node:fs/promises').then(async (fs) => fs.readFile(await download.path()));

await check('เกมหลายแผ่นโชว์รายการแผ่นแทนบรรทัดไฟล์ต้นฉบับบรรทัดเดียว', async () => {
  await page.goto(`${BASE}/patch?game=4`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#step-file:not([hidden])');
  assert.ok(await page.locator('#info-discs').isVisible());
  assert.ok(await page.locator('#info-spec').isHidden());
  const labels = await page.locator('#info-discs .discs__label').allTextContents();
  assert.deepEqual(labels, ['แผ่น 1 (ลีออน)', 'แผ่น 2 (แคลร์)']);
});

await check('ไฟล์ที่ไม่ตรงกับแผ่นไหนเลยถูกปฏิเสธ', async () => {
  await page.setInputFiles('#source-file', { name: 'x.bin', mimeType: 'application/octet-stream', buffer: SOURCE });
  await page.locator('#file-msgbox.open').waitFor({ state: 'attached' });
  assert.match(await page.locator('#msgbox-error-title').textContent(), /ไม่ตรงกับแผ่นไหน/);
});

await check('เลือกไฟล์แผ่น 2 ก่อน: รู้เองว่าเป็นแผ่น 2 และโหลดแพตช์ของแผ่น 2', async () => {
  await page.setInputFiles('#source-file', { name: 'disc2.bin', mimeType: 'application/octet-stream', buffer: DISC_SOURCES[2] });
  await page.locator('#file-msgbox-ok.open').waitFor({ state: 'attached' });
  assert.match(await page.locator('#msgbox-ok-disc').textContent(), /แผ่น 2 \(แคลร์\)/);

  patchRequests.length = 0;
  await page.click('#apply-btn');
  await page.waitForFunction(() => document.getElementById('apply-btn').dataset.phase === 'download', null, { timeout: 15000 });
  assert.deepEqual(patchRequests, ['/api/patch-file/4?disc=2']);

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#apply-btn')]);
  assert.equal(download.suggestedFilename(), 'disc2_TH.bin');
  const actual = await readDownload(download);
  assert.equal(actual[0], 0xd2, 'ต้องใช้แพตช์ของแผ่น 2');
  assert.deepEqual([...actual.subarray(1)], [...DISC_SOURCES[2].subarray(1)]);

  await page.locator('#patch-done-modal.open').waitFor({ state: 'attached' });
  assert.match(await page.locator('#patch-done-title').textContent(), /แผ่น 2/);
  assert.match(await page.locator('#patch-done-next').textContent(), /ยังเหลือ แผ่น 1 \(ลีออน\)/);
  assert.match(await page.locator('#info-discs li[data-done] .discs__label').textContent(), /แผ่น 2.*แปะเสร็จแล้ว/);
});

await check('ต่อด้วยแผ่น 1: ใช้แพตช์แผ่น 1 แล้วบอกว่าครบทุกแผ่น', async () => {
  await page.click('#patch-done-close');
  await page.setInputFiles('#source-file', { name: 'disc1.bin', mimeType: 'application/octet-stream', buffer: DISC_SOURCES[1] });
  await page.locator('#file-msgbox-ok.open').waitFor({ state: 'attached' });

  patchRequests.length = 0;
  await page.click('#apply-btn');
  await page.waitForFunction(() => document.getElementById('apply-btn').dataset.phase === 'download', null, { timeout: 15000 });
  assert.deepEqual(patchRequests, ['/api/patch-file/4?disc=1']);

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#apply-btn')]);
  assert.equal((await readDownload(download))[0], 0xd1, 'ต้องใช้แพตช์ของแผ่น 1');
  await page.locator('#patch-done-modal.open').waitFor({ state: 'attached' });
  assert.match(await page.locator('#patch-done-next').textContent(), /ครบทั้ง 2 แผ่น/);
  assert.equal(await page.locator('#info-discs li[data-done]').count(), 2);
  await page.screenshot({ path: 'e2e/screenshot-multi-disc.png', fullPage: true });
});

await check('เกมแผ่นเดียวยังโหลดแพตช์แบบเดิม ไม่มี ?disc', async () => {
  patchRequests.length = 0;
  await page.goto(`${BASE}/patch?game=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#step-file:not([hidden])');
  assert.ok(await page.locator('#info-discs').isHidden());
  assert.match(await page.locator('#info-spec').textContent(), /Bahamut Lagoon/);
  await page.setInputFiles('#source-file', { name: 'b.sfc', mimeType: 'application/octet-stream', buffer: SOURCE });
  await page.locator('#file-msgbox-ok.open').waitFor({ state: 'attached' });
  assert.ok(await page.locator('#msgbox-ok-disc').isHidden());
  await page.click('#apply-btn');
  await page.waitForFunction(() => document.getElementById('apply-btn').dataset.phase === 'download', null, { timeout: 15000 });
  assert.deepEqual(patchRequests, ['/api/patch-file/1']);
});

console.log('เครื่องมือหาค่า SHA1');

await check('คำนวณ SHA1 ตรงกับที่ sha1sum คำนวณได้', async () => {
  await page.goto(`${BASE}/tools/sha1`, { waitUntil: 'domcontentloaded' });
  await page.setInputFiles('#file', {
    name: 'harvest-moon.bin',
    mimeType: 'application/octet-stream',
    buffer: SOURCE,
  });
  await page.locator('#result').waitFor({ state: 'visible', timeout: 10000 });

  const expected = createHash('sha1').update(SOURCE).digest('hex');
  assert.equal((await page.locator('#hash').textContent()).trim(), expected);
});

await check('ยังไม่โชว์ผลลัพธ์ก่อนเลือกไฟล์', async () => {
  await page.goto(`${BASE}/tools/sha1`, { waitUntil: 'domcontentloaded' });
  assert.equal(await page.locator('#result').isVisible(), false);
});

console.log('หน้า Admin');

await check('หน้า Admin เปิดได้ ไม่ 404', async () => {
  const response = await page.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded' });
  assert.equal(response.status(), 200);
});

await check('ไม่มีเครื่องมือแอดมินโผล่ให้คนที่ยังไม่ล็อกอิน', async () => {
  await page.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('#game-list').isVisible(), false, 'รายการเกมต้องไม่โผล่');
  assert.equal(await page.locator('#add-btn').isVisible(), false, 'ปุ่มเพิ่มเกมต้องไม่โผล่');
  assert.equal(await page.locator('#signout').isVisible(), false, 'ปุ่มออกจากระบบต้องไม่โผล่');
});

await check('หน้าฟอร์มไม่โชว์ช่องกรอกให้คนที่ยังไม่ล็อกอิน', async () => {
  await page.goto(`${BASE}/admin/game`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  assert.equal(await page.locator('#game-form').isVisible(), false, 'ฟอร์มต้องยังไม่โผล่');
});

console.log('404 / แชร์ลิงก์ / sitemap');

await check('หน้า 404 เป็นภาษาไทยและมีปุ่มกลับ', async () => {
  const response = await page.goto(`${BASE}/no-such-page`, { waitUntil: 'domcontentloaded' });
  assert.equal(response.status(), 404);
  assert.match(await page.locator('h1').textContent(), /ไม่พบหน้านี้/);
  assert.ok(await page.getByRole('link', { name: 'กลับไปเลือกเกม' }).isVisible());
});

await check('ลิงก์เกมมีชื่อเกมตอนแชร์', async () => {
  await page.goto(`${BASE}/patch?game=1`, { waitUntil: 'domcontentloaded' });
  assert.match(await page.locator('meta[property="og:title"]').getAttribute('content'), /Bahamut Lagoon/);
  assert.match(await page.locator('link[rel=canonical]').getAttribute('href'), /\/patch\?game=1$/);
});

await check('sitemap เปิดได้', async () => {
  const response = await page.request.get(`${BASE}/sitemap.xml`);
  assert.equal(response.status(), 200);
  assert.match(await response.text(), /patch\?game=1</);
});

await check('ปุ่มสนับสนุน/คู่มือลอยอยู่ขวาล่าง กดได้หลังเปลี่ยนหน้า และ QR โหลดขึ้น', async () => {
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  // dispatchEvent เพราะแถบเครื่องมือของ astro dev ลอยทับเมนูล่าง (เว็บจริงไม่มี)
  await page.locator('.nav__item[href="/patch"]').dispatchEvent('click');
  await page.waitForURL('**/patch');
  const help = await page.locator('#help-btn').boundingBox();
  assert.ok(help.x > 300 && help.y > 600);
  await page.click('#help-btn');
  await page.locator('#guide-modal.open').waitFor({ state: 'attached' });
  await page.click('#guide-close');
  await page.click('#donate-btn');
  await page.locator('#donate-modal.open').waitFor({ state: 'attached' });
  assert.ok(await page.locator('#donate-qr-img').evaluate((img) => img.decode().then(() => img.naturalWidth > 0)));
  await page.click('#donate-close');
});

console.log('หน้ากำลังทำอยู่');

await check('แสดงแถบความคืบหน้าของเกมที่ยังไม่เสร็จ', async () => {
  await page.goto(`${BASE}/progress`, { waitUntil: 'domcontentloaded' });
  assert.ok(await page.getByText('Harvest Moon: Back to Nature').first().isVisible());
  assert.match(await page.locator('.game__bar-fill').first().getAttribute('style'), /82%/);
});

await check('ไม่มี error หลุดออกมาจากหน้าเว็บเลย', async () => {
  assert.deepEqual(pageErrors, []);
});

await page.screenshot({ path: 'e2e/screenshot-progress.png' });
await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await page.screenshot({ path: 'e2e/screenshot-home.png', fullPage: true });
await page.goto(`${BASE}/patch`, { waitUntil: 'domcontentloaded' });
await page.screenshot({ path: 'e2e/screenshot-patch.png', fullPage: true });

await browser.close();

console.log('\n' + results.join('\n'));
console.log(
  process.exitCode ? '\nมีข้อที่ไม่ผ่าน\n' : `\nผ่านทั้งหมด ${results.length} ข้อ\n`
);
