import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { gameDiscs, discByNumber, findDiscBySha1 } from './game-discs.js';

const single = {
  patch_url: 'https://github.com/x/y/releases/download/v1/a.ppf',
  source_spec: 'Game (USA).bin',
  source_sha1: 'A'.repeat(40),
  discs: null,
};

const multi = {
  ...single,
  discs: [
    { label: 'แผ่น 1 (ลีออน)', patch_url: 'https://github.com/d1.ppf', source_sha1: '1'.repeat(40) },
    { label: '', patch_url: 'https://github.com/d2.ppf', source_sha1: '2'.repeat(40) },
  ],
};

describe('แผ่นของเกม', () => {
  test('เกมแผ่นเดียว (discs เป็น null) ได้ 1 แผ่นจากช่องของเกมเอง', () => {
    const discs = gameDiscs(single);
    assert.equal(discs.length, 1);
    assert.equal(discs[0].number, 1);
    assert.equal(discs[0].patch_url, single.patch_url);
    assert.equal(discs[0].source_sha1, single.source_sha1);
  });

  test('ข้อมูลเก่าจาก snapshot ที่ไม่มีช่อง discs เลยก็ยังได้ 1 แผ่น', () => {
    const { discs: _, ...old } = single;
    assert.equal(gameDiscs(old).length, 1);
  });

  test('discs มีแผ่นเดียวนับเป็นเกมแผ่นเดียว ใช้ช่องของเกม', () => {
    const discs = gameDiscs({ ...single, discs: [{ patch_url: 'https://github.com/other.ppf' }] });
    assert.equal(discs[0].patch_url, single.patch_url);
  });

  test('เกมหลายแผ่นใช้รายการแผ่น และตั้งชื่อให้แผ่นที่ไม่มีชื่อ', () => {
    const discs = gameDiscs(multi);
    assert.deepEqual(discs.map((d) => d.label), ['แผ่น 1 (ลีออน)', 'แผ่น 2']);
    assert.deepEqual(discs.map((d) => d.number), [1, 2]);
  });

  test('เลือกแผ่นตามเลข — ไม่ระบุได้แผ่น 1, เลขแปลกๆ หรือเกินได้ null', () => {
    assert.equal(discByNumber(multi, null).patch_url, 'https://github.com/d1.ppf');
    assert.equal(discByNumber(multi, '2').patch_url, 'https://github.com/d2.ppf');
    assert.equal(discByNumber(multi, '3'), null);
    assert.equal(discByNumber(multi, '0'), null);
    assert.equal(discByNumber(multi, 'abc'), null);
    assert.equal(discByNumber(multi, '1.5'), null);
    assert.equal(discByNumber(single, '2'), null);
  });

  test('หาแผ่นจาก SHA1 ได้ ไม่สนตัวพิมพ์เล็กใหญ่', () => {
    assert.equal(findDiscBySha1(gameDiscs(multi), '2'.repeat(40)).number, 2);
    assert.equal(findDiscBySha1(gameDiscs(single), 'a'.repeat(40)).number, 1);
    assert.equal(findDiscBySha1(gameDiscs(multi), 'f'.repeat(40)), null);
    assert.equal(findDiscBySha1(gameDiscs(multi), ''), null);
  });
});
