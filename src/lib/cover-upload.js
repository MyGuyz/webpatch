import { compressImageIfNeeded } from './compress-image.js';

/**
 * ปกแสดงกว้างสุด ~420px เผื่อจอคมชัด 2 เท่า = 840px ก็พอ
 * เดิมย่อเฉพาะไฟล์เกิน 1.5MB ปก 16 รูปจึงรวมกัน 6.4MB ทำให้หน้าแรกโหลดช้าบนมือถือ
 */
export const COVER_LIMITS = { targetBytes: 150 * 1024, maxDimension: 840 };

/** ย่อแล้วอัปโหลดปกขึ้น Storage คืนที่อยู่สาธารณะ — ชื่อไฟล์สุ่มใหม่ทุกครั้งเพราะ /api/cover แคชแบบถาวร */
export async function uploadCover(supabase, file) {
  const small = await compressImageIfNeeded(file, COVER_LIMITS);
  const safeName = small.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const path = `${crypto.randomUUID()}-${safeName}`;

  const { error } = await supabase.storage
    .from('game-covers')
    .upload(path, small, { contentType: small.type });
  if (error) throw error;

  return supabase.storage.from('game-covers').getPublicUrl(path).data.publicUrl;
}

/**
 * ย่อปกเดิมที่ใหญ่เกินของทุกเกม ไฟล์เก่าใน Storage ไม่ถูกลบ (เผื่ออยากย้อนกลับ)
 * คืนจำนวนที่ย่อ จำนวนที่พลาด และขนาดที่ลดได้
 */
export async function shrinkExistingCovers(supabase, games, { toSrc, onProgress = () => {}, upload = uploadCover, fetchFile = fetch }) {
  const result = { done: 0, failed: 0 };
  for (const [index, game] of games.entries()) {
    onProgress(index + 1, games.length);
    const src = toSrc(game.cover_url);
    // ปกที่ฝากไว้เว็บอื่นไม่ต้องแตะ
    if (!src?.startsWith('/api/cover/')) continue;
    try {
      const response = await fetchFile(src);
      if (!response.ok) throw new Error(`โหลดปกไม่สำเร็จ (${response.status})`);
      const blob = await response.blob();
      if (blob.size <= COVER_LIMITS.targetBytes) continue;

      const url = await upload(supabase, new File([blob], `${game.slug}.jpg`, { type: blob.type }));
      // เช็คปกเดิมด้วย กันทับปกที่เพิ่งเปลี่ยนจากอีกแท็บ
      const { error } = await supabase
        .from('games')
        .update({ cover_url: url })
        .eq('id', game.id)
        .eq('cover_url', game.cover_url);
      if (error) throw error;
      result.done++;
    } catch (error) {
      console.error(`ย่อปก ${game.title} ไม่สำเร็จ`, error);
      result.failed++;
    }
  }
  return result;
}
