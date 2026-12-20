import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildGamePayload, explainSaveError, normalizeVersion, patchUrlProblem } from './game-form.js';

/** ฟอร์มที่กรอกครบถูกต้อง ใช้เป็นฐานแล้วแก้ทีละช่องในแต่ละเทส */
const valid = {
  console_id: '4',
  slug: 'harvest-moon-back-to-nature',
  title: 'Harvest Moon: Back to Nature',
  status: 'ready',
  patch_version: 'v1.0',
  patch_url:
    'https://github.com/MyGuyz/webpatch/releases/download/harvest-moon-back-to-nature-v1.0/Harvest-Moon-Back-to-Nature_TH_v1.0.ppf',
  patch_format: 'ppf',
  source_sha1: 'cb26381fa1336bdd15f07469e59f1143ccf37b03',
  progress_stage: '5',
  progress_percent: '100',
  is_published: true,
};

const build = (overrides = {}) => buildGamePayload({ ...valid, ...overrides });

describe('ฟอร์มเพิ่มเกม', () => {
  test('ฟอร์มที่กรอกครบผ่าน และแปลงชนิดข้อมูลให้ถูก', () => {
    const result = build();
    assert.equal(result.ok, true);
    assert.equal(result.payload.console_id, 4);
    assert.equal(result.payload.progress_stage, 5);
    assert.equal(result.payload.progress_percent, 100);
    assert.equal(result.payload.is_published, true);
  });

  test('ช่องที่เว้นว่างกลายเป็น null ไม่ใช่สตริงว่าง', () => {
    // สตริงว่างจะทำให้หน้าเว็บแสดงช่องเปล่าๆ แทนที่จะซ่อนไป
    const { payload } = build({ subtitle: '   ', cover_url: '', description: undefined });
    assert.equal(payload.subtitle, null);
    assert.equal(payload.cover_url, null);
    assert.equal(payload.description, null);
  });

  test('ตัดช่องว่างหัวท้ายออกจากค่าที่กรอก', () => {
    const { payload } = build({ title: '  Harvest Moon  ', slug: ' harvest-moon ', status: 'wip' });
    assert.equal(payload.title, 'Harvest Moon');
    assert.equal(payload.slug, 'harvest-moon');
  });

  describe('ชื่อย่อ (slug)', () => {
    test('รับเฉพาะตัวพิมพ์เล็ก ตัวเลข และขีดกลาง', () => {
      for (const slug of ['Harvest-Moon', 'harvest moon', 'harvest_moon', 'harvest--moon', '-hm', 'hm-']) {
        assert.equal(build({ slug }).ok, false, `ควรปฏิเสธ: ${slug}`);
      }
    });

    test('รับรูปแบบที่ถูกต้อง', () => {
      for (const slug of ['hm', 'harvest-moon', 'ff7-remake', 'pokemon2']) {
        assert.equal(build({ slug, status: 'wip' }).ok, true, `ควรรับ: ${slug}`);
      }
    });

    test('บอกด้วยว่าต้องกรอกเมื่อเว้นว่าง', () => {
      assert.match(build({ slug: '' }).errors.slug, /ต้องใส่ชื่อย่อ/);
    });
  });

  describe('ลิงก์ไฟล์แพตช์', () => {
    test('ปฏิเสธลิงก์ที่ไม่ใช่ GitHub', () => {
      const result = build({ patch_url: 'https://evil.example.com/patch.ppf' });
      assert.equal(result.ok, false);
      assert.match(result.errors.patch_url, /GitHub/);
    });

    test('ปฏิเสธ http ที่ไม่เข้ารหัส', () => {
      assert.equal(build({ patch_url: 'http://github.com/x/y/z.ppf' }).ok, false);
    });
  });

  describe('รูปแบบแพตช์', () => {
    test('ปฏิเสธรูปแบบที่ตัวแปะยังไม่รองรับ', () => {
      const result = build({ patch_format: 'xdelta' });
      assert.equal(result.ok, false);
      assert.match(result.errors.patch_format, /ยังไม่รองรับ/);
    });

    test('รับตัวพิมพ์ใหญ่แล้วแปลงเป็นพิมพ์เล็กให้', () => {
      assert.equal(build({ patch_format: 'PPF' }).payload.patch_format, 'ppf');
    });
  });

  describe('เกมที่บอกว่าพร้อมให้แปะ', () => {
    test('ต้องมีลิงก์แพตช์', () => {
      const result = build({ patch_url: '' });
      assert.equal(result.ok, false);
      assert.match(result.errors.patch_url, /ต้องมีลิงก์/);
    });

    test('ต้องระบุรูปแบบแพตช์', () => {
      const result = build({ patch_format: '' });
      assert.equal(result.ok, false);
      assert.match(result.errors.patch_format, /ต้องระบุรูปแบบ/);
    });

    test('BETA ก็ต้องมีครบเหมือนกัน เพราะปล่อยให้เล่นแล้ว', () => {
      assert.equal(build({ status: 'beta', patch_url: '' }).ok, false);
    });

    test('แต่เกมที่ยังทำอยู่ไม่ต้องมี', () => {
      assert.equal(build({ status: 'wip', patch_url: '', patch_format: '' }).ok, true);
    });
  });

  describe('SHA1', () => {
    test('ปฏิเสธค่าที่ความยาวไม่ถึง 40', () => {
      assert.equal(build({ source_sha1: 'cb26381f' }).ok, false);
    });

    test('ปฏิเสธค่าที่มีตัวอักษรนอกเหนือ a-f 0-9', () => {
      assert.equal(build({ source_sha1: 'z'.repeat(40) }).ok, false);
    });

    test('รับตัวพิมพ์ใหญ่แล้วแปลงเป็นพิมพ์เล็ก', () => {
      const { payload } = build({ source_sha1: 'CB26381FA1336BDD15F07469E59F1143CCF37B03' });
      assert.equal(payload.source_sha1, 'cb26381fa1336bdd15f07469e59f1143ccf37b03');
    });

    test('เว้นว่างได้ = ไม่ตรวจรุ่น', () => {
      assert.equal(build({ source_sha1: '' }).payload.source_sha1, null);
    });
  });

  describe('ความคืบหน้า', () => {
    test('บีบค่าที่เกินช่วงให้อยู่ในกรอบ แทนที่จะปฏิเสธ', () => {
      assert.equal(build({ progress_stage: '9' }).payload.progress_stage, 5);
      assert.equal(build({ progress_stage: '0' }).payload.progress_stage, 1);
      assert.equal(build({ progress_percent: '250' }).payload.progress_percent, 100);
      assert.equal(build({ progress_percent: '-5' }).payload.progress_percent, 0);
    });

    test('ค่าที่ไม่ใช่ตัวเลขใช้ค่าเริ่มต้น', () => {
      assert.equal(build({ progress_stage: 'อะไรก็ไม่รู้' }).payload.progress_stage, 1);
    });
  });

  describe('วันที่อัปเดตแพตช์', () => {
    test('ปฏิเสธรูปแบบวันที่ที่ไม่ถูก', () => {
      assert.equal(build({ patch_updated_at: '21/08/2026' }).ok, false);
    });

    test('รับรูปแบบ ปี-เดือน-วัน', () => {
      assert.equal(build({ patch_updated_at: '2026-08-21' }).payload.patch_updated_at, '2026-08-21');
    });
  });

  test('รวมข้อผิดพลาดทุกช่องมาให้ทีเดียว ไม่ใช่บอกทีละอัน', () => {
    const result = buildGamePayload({ status: 'ready' });
    assert.equal(result.ok, false);
    assert.ok(Object.keys(result.errors).length >= 4, 'ควรบอกหลายช่องพร้อมกัน');
  });
});

describe('แปล error จากฐานข้อมูล', () => {
  test('ชื่อย่อซ้ำ', () => {
    assert.match(
      explainSaveError({ code: '23505', message: 'duplicate key value violates unique constraint "games_slug_key"' }),
      /มีเกมอื่นใช้ไปแล้ว/
    );
  });

  test('เกมพร้อมแปะแต่ไม่มีแพตช์', () => {
    assert.match(
      explainSaveError({ message: 'violates check constraint "ready_games_need_a_patch"' }),
      /ต้องมีทั้งลิงก์/
    );
  });

  test('ไม่มีสิทธิ์แก้ข้อมูล', () => {
    assert.match(explainSaveError({ code: '42501', message: 'permission denied' }), /ไม่มีสิทธิ์/);
  });

  test('error ที่ไม่รู้จักก็ยังส่งข้อความเดิมออกไป ไม่กลืนหาย', () => {
    assert.equal(explainSaveError({ message: 'บางอย่างพัง' }), 'บางอย่างพัง');
  });

  test('ไม่มี error object ก็ไม่พัง', () => {
    assert.match(explainSaveError(null), /บันทึกไม่สำเร็จ/);
  });
});

describe('ฟอร์มเกมหลายแผ่น', () => {
  const disc2 = {
    label: 'แผ่น 2 (แคลร์)',
    patch_url: 'https://github.com/MyGuyz/webpatch/releases/download/harvest-moon-back-to-nature-v1.0/Harvest-Moon-Back-to-Nature_Disc2_TH_v1.0.ppf',
    source_spec: 'Resident Evil 2 (USA) (Disc 2).bin',
    source_sha1: 'B'.repeat(40),
  };
  const multi = (o = {}) => build({ patch_url: 'https://github.com/MyGuyz/webpatch/releases/download/harvest-moon-back-to-nature-v1.0/Harvest-Moon-Back-to-Nature_Disc1_TH_v1.0.ppf', ...o });

  test('ไม่มีแผ่นเพิ่ม = เกมแผ่นเดียว discs เป็น null', () => {
    assert.equal(build().payload.discs, null);
    assert.equal(build({ extra_discs: [] }).payload.discs, null);
  });

  test('มีแผ่นเพิ่ม — ช่องเดิมเป็นแผ่น 1 และ SHA1 เป็นตัวเล็ก', () => {
    const result = multi({ disc1_label: 'แผ่น 1 (ลีออน)', extra_discs: [disc2] });
    assert.equal(result.ok, true);
    const { discs, patch_url } = result.payload;
    assert.equal(discs.length, 2);
    assert.equal(discs[0].label, 'แผ่น 1 (ลีออน)');
    assert.equal(discs[0].patch_url, patch_url);
    assert.equal(discs[0].source_sha1, valid.source_sha1);
    assert.equal(discs[1].source_sha1, 'b'.repeat(40));
    assert.equal(discs[1].label, 'แผ่น 2 (แคลร์)');
  });

  test('ไม่ตั้งชื่อแผ่น ได้ชื่อ "แผ่น N" ให้เอง', () => {
    const { payload } = multi({ extra_discs: [{ ...disc2, label: '  ' }] });
    assert.deepEqual(payload.discs.map((d) => d.label), ['แผ่น 1', 'แผ่น 2']);
  });

  test('ทุกแผ่นต้องมี SHA1 (รวมแผ่น 1)', () => {
    const a = multi({ source_sha1: '', extra_discs: [disc2] });
    assert.equal(a.ok, false);
    assert.ok(a.errors.source_sha1);
    const b = multi({ extra_discs: [{ ...disc2, source_sha1: '' }] });
    assert.ok(b.errors.disc_2_source_sha1);
  });

  test('SHA1 ซ้ำกันระหว่างแผ่นไม่ผ่าน', () => {
    const result = multi({ extra_discs: [{ ...disc2, source_sha1: valid.source_sha1.toUpperCase() }] });
    assert.ok(result.errors.disc_2_source_sha1);
  });

  test('เกมพร้อมแปะต้องมีลิงก์ทุกแผ่น แต่เกม WIP เว้นได้', () => {
    assert.ok(multi({ extra_discs: [{ ...disc2, patch_url: '' }] }).errors.disc_2_patch_url);
    assert.equal(multi({ status: 'wip', extra_discs: [{ ...disc2, patch_url: '' }] }).ok, true);
  });

  test('ลิงก์แผ่นเพิ่มต้องเป็น GitHub', () => {
    const result = multi({ extra_discs: [disc2, { ...disc2, source_sha1: 'c'.repeat(40), patch_url: 'https://evil.example/x.ppf' }] });
    assert.ok(result.errors.disc_3_patch_url);
  });

  test('error จากฐานข้อมูลที่ยังไม่มีช่อง discs บอกให้รัน migration', () => {
    assert.match(explainSaveError({ message: "Could not find the 'discs' column of 'games'" }), /0013/);
  });
});

describe('แพทเทิร์นเวอร์ชันและลิงก์แพตช์ (เหมือนกันทุกเกม)', () => {
  test('เวอร์ชันแบบเก่าถูกแปลงเป็น v1.0', () => {
    assert.equal(normalizeVersion('V1.0'), 'v1.0');
    assert.equal(normalizeVersion(' 1.2 '), 'v1.2');
    assert.equal(normalizeVersion('v1.1'), 'v1.1');
    assert.equal(build({ patch_version: 'V1.0' }).payload.patch_version, 'v1.0');
  });

  test('เวอร์ชันที่มีคำอื่นปน ถูกปฏิเสธ', () => {
    const r = build({ patch_version: 'TH Ver1.3' });
    assert.equal(r.ok, false);
    assert.ok(r.errors.patch_version);
  });

  test('เกมที่พร้อมให้แปะต้องมีเวอร์ชัน', () => {
    assert.ok(build({ patch_version: '' }).errors.patch_version);
    assert.equal(build({ patch_version: '', status: 'wip', patch_url: '', patch_format: '' }).ok, true);
  });

  test('แท็กต้องเป็น <slug>-<เวอร์ชัน>', () => {
    const r = build({ patch_url: 'https://github.com/MyGuyz/webpatch/releases/download/harvest_moon_back_to_nature_V1.0/Harvest-Moon-Back-to-Nature_TH_v1.0.ppf' });
    assert.match(r.errors.patch_url, /harvest-moon-back-to-nature-v1\.0/);
  });

  test('ชื่อไฟล์ต้องเป็น <ชื่อเกม>_TH_<เวอร์ชัน>.<ชนิด>', () => {
    const r = build({ patch_url: 'https://github.com/MyGuyz/webpatch/releases/download/harvest-moon-back-to-nature-v1.0/HMBN_Th.ppf' });
    assert.match(r.errors.patch_url, /_TH_v1\.0\.ppf/);
    const wrongExt = build({ patch_format: 'ips' });
    assert.ok(wrongExt.errors.patch_url);
  });

  test('เกมหลายแผ่นใช้ _Disc<เลข>', () => {
    const opt = { slug: 're-2', version: 'v1.0', format: 'ppf' };
    const base = 'https://github.com/MyGuyz/webpatch/releases/download/re-2-v1.0/';
    assert.equal(patchUrlProblem(base + 'Resident-Evil-2_Disc1_TH_v1.0.ppf', { ...opt, disc: 1 }), null);
    assert.ok(patchUrlProblem(base + 'Resident-Evil-2_TH_v1.0.ppf', { ...opt, disc: 1 }));
    assert.ok(patchUrlProblem(base + 'Resident-Evil-2_Disc1_TH_v1.0.ppf', { ...opt, disc: 2 }));
  });

  test('เกมที่ยังทำอยู่ (wip) ไม่ตรวจลิงก์', () => {
    assert.equal(build({ status: 'wip', patch_url: 'https://github.com/x/y/releases/download/a/b.ppf' }).ok, true);
  });
});
