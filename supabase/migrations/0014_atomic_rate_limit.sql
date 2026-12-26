-- 1) กันสแปมฟอร์มแจ้งบั๊กแบบอะตอมมิก
--
-- เดิมฝั่งเซิร์ฟเวอร์อ่าน count มาเช็คแล้วค่อยเขียนกลับ คำขอที่มาพร้อมกันจะอ่านได้ค่าเดียวกัน
-- แล้วผ่านทุกอัน ฟังก์ชันนี้รวมอ่าน+บวกไว้ในคำสั่งเดียว Postgres ล็อกแถวให้ จึงแข่งกันไม่ได้
-- คืน true = ส่งได้, false = เกินจำนวนในช่วงเวลานั้นแล้ว

create or replace function bump_bug_report_rate_limit(
  p_ip_hash text,
  p_window_seconds int,
  p_max int
)
returns boolean
language sql
security definer
set search_path = public
as $$
  insert into bug_report_rate_limit as r (ip_hash, window_start, count)
  values (p_ip_hash, now(), 1)
  on conflict (ip_hash) do update set
    window_start = case
      when r.window_start < now() - make_interval(secs => p_window_seconds) then now()
      else r.window_start
    end,
    count = case
      when r.window_start < now() - make_interval(secs => p_window_seconds) then 1
      -- หยุดที่ p_max + 1 กันตัวเลขโตไม่จำกัดตอนโดนยิงรัวๆ
      else least(r.count + 1, p_max + 1)
    end
  returning count <= p_max;
$$;

-- 2) ปิดไม่ให้คนนอกเรียกฟังก์ชันตรงๆ
--
-- Postgres/Supabase ให้ทุกคนเรียกฟังก์ชันใหม่ได้เป็นค่าเริ่มต้น และ security definer ข้าม RLS
-- increment_game_download_count (0006) จึงถูกเรียกผ่าน REST ด้วยกุญแจ anon ที่อยู่ในหน้าเว็บได้
-- = ปั่นยอดดาวน์โหลดได้ไม่จำกัด ให้เหลือแค่ service role (API route ของเว็บ) ที่เรียกได้

revoke execute on function bump_bug_report_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function bump_bug_report_rate_limit(text, int, int) to service_role;

revoke execute on function increment_game_download_count(bigint) from public, anon, authenticated;
grant execute on function increment_game_download_count(bigint) to service_role;
