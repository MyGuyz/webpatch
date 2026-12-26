/**
 * ข้อมูลที่ใช้ร่วมกันระหว่างหน้าเว็บกับ Base.astro ในคำขอเดียว
 *
 * จำ promise ไว้ ขอซ้ำกี่ครั้งก็ถาม Supabase ครั้งเดียว และหน้าเว็บสั่งเริ่มทุกอย่างพร้อมกันได้
 * เดิมถามทีละเรื่องต่อคิวกัน หน้าแรกจึงรอ 4 รอบกว่าจะเริ่มส่งหน้า
 * สร้างใหม่ทุกคำขอ (ดู middleware.ts) ข้อมูลจึงยังสดเสมอ ไม่ใช่แคชข้ามคำขอ
 */
export function createSiteData(sources) {
  const once = (load) => {
    let promise;
    return () => (promise ??= load());
  };
  return {
    games: once(sources.getPublishedGames),
    consoles: once(sources.getConsoles),
    shopeeLinks: once(sources.getShopeeLinks),
  };
}

export const isReady = (game) => game.status === 'ready' || game.status === 'beta';
export const isWip = (game) => game.status === 'wip';
