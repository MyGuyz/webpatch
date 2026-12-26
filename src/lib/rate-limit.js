/**
 * กันสแปมฟอร์มแจ้งบั๊ก: ไม่เกิน MAX_PER_WINDOW ครั้งต่อ WINDOW_SECONDS ต่อเครือข่าย
 * การนับทำใน Postgres แบบอะตอมมิก (migrations/0014) คำขอที่มาพร้อมกันจึงไม่หลุดโควต้า
 */
export const WINDOW_SECONDS = 10 * 60;
export const MAX_PER_WINDOW = 3;

export async function isWithinRateLimit(supabase, ipHash) {
  const { data, error } = await supabase.rpc('bump_bug_report_rate_limit', {
    p_ip_hash: ipHash,
    p_window_seconds: WINDOW_SECONDS,
    p_max: MAX_PER_WINDOW,
  });
  if (!error) return data !== false;

  // PGRST202 = ยังไม่ได้รัน migration 0014 → ใช้วิธีเดิมไปก่อน การกันสแปมจะได้ไม่หายไปเงียบๆ
  if (error.code === 'PGRST202') return legacyCheck(supabase, ipHash);

  // ฐานข้อมูลมีปัญหาอื่น: ปล่อยผ่าน ไม่ให้ตัวกันสแปมบล็อกคนแจ้งบั๊กจริง (เหมือนพฤติกรรมเดิม)
  console.error('เช็คกันสแปมไม่สำเร็จ', error);
  return true;
}

async function legacyCheck(supabase, ipHash) {
  const now = Date.now();
  const table = () => supabase.from('bug_report_rate_limit');
  const { data: row } = await table().select('window_start, count').eq('ip_hash', ipHash).maybeSingle();

  if (!row || now - new Date(row.window_start).getTime() > WINDOW_SECONDS * 1000) {
    await table().upsert({ ip_hash: ipHash, window_start: new Date(now).toISOString(), count: 1 });
    return true;
  }
  if (row.count >= MAX_PER_WINDOW) return false;

  await table().update({ count: row.count + 1 }).eq('ip_hash', ipHash);
  return true;
}
