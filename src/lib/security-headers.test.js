import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withSecurityHeaders } from './security-headers.js';

test('คำตอบที่แก้ header ไม่ได้ (แบบที่มาจากแคช) ก็ใส่หัวได้ และเนื้อหา/สถานะเดิมอยู่ครบ', async () => {
  // Response จาก fetch มี header แบบ immutable เหมือนที่ได้จาก Cache API ของ Cloudflare
  const immutable = await fetch('data:image/jpeg,abc');
  assert.throws(() => immutable.headers.set('X-Test', '1'), TypeError);

  const response = withSecurityHeaders(immutable);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  response.headers.set('Cache-Control', 'no-store'); // middleware ตั้งต่อได้
  assert.equal(await response.text(), 'abc');
});

test('ไม่ทับหัวที่ route ตั้งเอง และรับคำตอบที่ไม่มีเนื้อหา (redirect) ได้', () => {
  const response = withSecurityHeaders(
    new Response(null, { status: 302, headers: { Location: '/x', 'Referrer-Policy': 'no-referrer' } })
  );
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('Location'), '/x');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
});
