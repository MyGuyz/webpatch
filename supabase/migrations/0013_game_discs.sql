-- เกมหลายแผ่น (เช่น Resident Evil 2 มี 2 แผ่น) — ดู ADR-021
--
-- เดิมเกมหนึ่งมีไฟล์แพตช์ได้ไฟล์เดียว (patch_url / source_spec / source_sha1 ในตาราง games)
-- เกมหลายแผ่นต้องมีแพตช์และไฟล์ต้นฉบับแยกต่อแผ่น จึงเพิ่มช่อง discs เก็บรายการแผ่นทั้งหมด:
--
--   [ { "label": "แผ่น 1 (ลีออน)", "patch_url": "https://github.com/...", "source_spec": "...", "source_sha1": "..." },
--     { "label": "แผ่น 2 (แคลร์)", ... } ]
--
-- เกมแผ่นเดียวปล่อย discs เป็น null เหมือนเดิม ไม่ต้องแก้ข้อมูลเกมเก่าเลย
-- เกมหลายแผ่น ช่อง patch_url / source_spec / source_sha1 เดิมจะเก็บค่าของแผ่น 1 ซ้ำไว้ด้วย
-- (หน้า /admin ทำให้เอง) กฎ ready_games_need_a_patch เดิมจึงยังใช้ได้
--
-- รูปแบบแพตช์ (patch_format) กับเวอร์ชันใช้ร่วมกันทั้งเกม — ทุกแผ่นออกเวอร์ชันเดียวกันพร้อมกัน

alter table games
  add column discs jsonb
  constraint games_discs_is_array check (discs is null or jsonb_typeof(discs) = 'array');
