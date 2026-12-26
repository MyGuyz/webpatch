/**
 * หัวความปลอดภัยพื้นฐาน (ไฟล์ static ได้จาก public/_headers) — ตั้งเฉพาะที่ route ยังไม่ได้ตั้งเอง
 * frame-ancestors กันเว็บอื่นเอาหน้าเราไปครอบใน iframe (clickjacking โดยเฉพาะหน้าแอดมิน)
 */
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

/**
 * คืน Response ใหม่เสมอ ห้ามแก้ header ของตัวเดิม: คำตอบจาก Cache API (รูปปกใน /api/cover)
 * และจาก fetch แก้ header ไม่ได้ ถ้า set ตรงๆ จะ throw แล้วกลายเป็น 500
 * (ธ.ค. 2026 รูปปกหายทั้งเว็บเพราะเหตุนี้ — ครั้งแรกขึ้น แต่พอมาจากแคชพังทุกครั้ง)
 */
export function withSecurityHeaders(original) {
  const response = new Response(original.body, original);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!response.headers.has(name)) response.headers.set(name, value);
  }
  return response;
}
