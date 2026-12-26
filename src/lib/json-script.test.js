import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonForScript } from './json-script.js';

test('ไม่เหลือ < > & ดิบในผลลัพธ์ และ parse กลับได้ค่าเดิม', () => {
  const data = { title: '</script><img src=x onerror=alert(1)> & co', n: [1, 'a\u2028b'] };
  const out = jsonForScript(data);
  assert.doesNotMatch(out, /[<>&\u2028\u2029]/);
  assert.deepEqual(JSON.parse(out), data);
});
