/**
 * แผ่นของเกม — เกมแผ่นเดียวกับเกมหลายแผ่นใช้รูปร่างข้อมูลเดียวกันทุกที่ (ดู ADR-021)
 *
 * เกมหลายแผ่นเก็บรายการไว้ในช่อง games.discs ส่วนเกมแผ่นเดียว discs เป็น null
 * แล้วใช้ช่อง patch_url / source_spec / source_sha1 ของเกมแทน — ฟังก์ชันนี้รวมสองแบบ
 * ให้เป็นรายการแผ่นเสมอ หน้าอื่นจะได้ไม่ต้องเช็คซ้ำว่าเป็นเกมแบบไหน
 */
export function gameDiscs(game) {
  if (Array.isArray(game?.discs) && game.discs.length > 1) {
    return game.discs.map((disc, i) => ({
      number: i + 1,
      label: disc?.label || `แผ่น ${i + 1}`,
      patch_url: disc?.patch_url ?? null,
      source_spec: disc?.source_spec ?? null,
      source_sha1: disc?.source_sha1 ?? null,
    }));
  }
  return [
    {
      number: 1,
      label: null,
      patch_url: game?.patch_url ?? null,
      source_spec: game?.source_spec ?? null,
      source_sha1: game?.source_sha1 ?? null,
    },
  ];
}

/** แผ่นที่ต้องการ (นับจาก 1) — ค่าแปลกๆ หรือเกินจำนวนแผ่นได้ null */
export function discByNumber(game, number) {
  const n = Number(number ?? 1);
  if (!Number.isInteger(n) || n < 1) return null;
  return gameDiscs(game)[n - 1] ?? null;
}

/** หาว่าไฟล์ที่ผู้เล่นเลือก (จาก SHA1) คือแผ่นไหน — ผู้เล่นไม่ต้องบอกเองว่าเป็นแผ่นอะไร */
export function findDiscBySha1(discs, sha1) {
  const wanted = String(sha1 ?? '').toLowerCase();
  if (!wanted) return null;
  return discs.find((disc) => disc.source_sha1 && disc.source_sha1.toLowerCase() === wanted) ?? null;
}
