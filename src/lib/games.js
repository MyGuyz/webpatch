import { createClient } from '@supabase/supabase-js';
import { SEED_GAMES, SEED_CONSOLES, SEED_ANNOUNCEMENT, SEED_SHOPEE_LINKS } from './seed-games.js';
import SNAPSHOT from './snapshot.json';

/**
 * ชั้นข้อมูลของเว็บ
 *
 * ถ้ายังไม่ได้ตั้งค่า Supabase จะใช้ข้อมูลตัวอย่างแทน เพื่อให้เว็บรันดูได้เลย
 * ตอนพัฒนาโดยไม่ต้องรอสมัครบัญชีให้เสร็จก่อน
 */

/**
 * Cloudflare มีช่องใส่ตัวแปร 2 ที่ คือตอน build กับตอนเว็บทำงาน (runtime)
 * และช่อง runtime หาเจอง่ายกว่ามาก คนจึงใส่ผิดช่องกันบ่อย
 *
 * เดิมโค้ดอ่านแค่ช่อง build ทำให้ถ้าใส่ผิดช่องเว็บจะขึ้นโหมดตัวอย่างตลอดไป
 * ตอนนี้อ่านทั้งสองที่ ใส่ช่องไหนก็ใช้ได้
 */
let runtimeEnv = null;
try {
  ({ env: runtimeEnv } = await import('cloudflare:workers'));
} catch {
  // ไม่ได้รันบน Cloudflare (เช่นตอนรัน unit test ด้วย node ตรงๆ) — ใช้ค่าจากตอน build แทน
}

let client = null;

function getClient() {
  const url = runtimeEnv?.PUBLIC_SUPABASE_URL || import.meta.env.PUBLIC_SUPABASE_URL;
  const key = runtimeEnv?.PUBLIC_SUPABASE_ANON_KEY || import.meta.env.PUBLIC_SUPABASE_ANON_KEY;

  // ใส่มาแค่ตัวเดียวแปลว่าตั้งใจจะเชื่อมแต่ทำไม่ครบ
  // ถ้าปล่อยให้ตกไปใช้ข้อมูลตัวอย่างเงียบๆ จะหาสาเหตุไม่เจอเลย จึงต้องดังไว้ก่อน
  if (Boolean(url) !== Boolean(key)) {
    throw new Error(
      'ตั้งค่า Supabase ไม่ครบ — ต้องใส่ทั้ง PUBLIC_SUPABASE_URL และ PUBLIC_SUPABASE_ANON_KEY ' +
        `(ตอนนี้ขาด ${url ? 'PUBLIC_SUPABASE_ANON_KEY' : 'PUBLIC_SUPABASE_URL'})`
    );
  }

  if (!url || !key) return null;
  if (!client) client = createClient(url, key);
  return client;
}

export function isUsingSeedData() {
  return getClient() === null;
}

/**
 * ข้อมูลสำรองตอน Supabase ล่ม (snapshot.json — ก๊อปจากฐานข้อมูลจริงไว้ล่วงหน้า)
 *
 * ต.ค. 2026 Supabase แพ็กฟรีล็อกโปรเจกต์ทั้งก้อนเพราะใช้โควต้าเกิน ทุกคำขอตอบ 402
 * เดิมโค้ด throw ทันทีที่อ่านไม่ได้ เว็บจึงขึ้น 500 ทุกหน้า ทั้งที่ไฟล์แพตช์อยู่บน GitHub
 * และยังโหลดได้ปกติ ตอนนี้ถ้าอ่านไม่ได้จะใช้ข้อมูลชุดนี้แทน เว็บยังเปิดและแปะแพตช์ได้
 * (ข้อมูลอาจเก่ากว่าใน /admin — แก้ใน /admin จะยังไม่ขึ้นเว็บจนกว่า Supabase จะกลับมา)
 */
function useSnapshot(label, error, value) {
  console.error(`${label}: ${error.message} — ใช้ข้อมูลสำรองจาก snapshot.json แทน`);
  return value;
}

/**
 * ภาพปกใน Supabase Storage ให้ส่งผ่านตัวกลาง /api/cover ของเราแทน (ดู api/cover/[file].ts)
 * เพราะโหลดตรงจาก Supabase ทุกครั้งที่มีคนเปิดหน้า คือสิ่งที่กินโควต้า egress จนเต็ม
 */
const COVER_PREFIX = '/storage/v1/object/public/game-covers/';

export function coverSrc(url) {
  if (!url) return url;
  const at = url.indexOf(COVER_PREFIX);
  if (at === -1) return url;
  return `/api/cover/${url.slice(at + COVER_PREFIX.length)}`;
}

function withCoverProxy(games) {
  return games.map((game) => ({ ...game, cover_url: coverSrc(game.cover_url) }));
}

const GAME_FIELDS_WITHOUT_DISCS = `
  id, slug, title, subtitle, status, cover_url, description,
  patch_version, patch_format, patch_url, patch_updated_at,
  source_spec, source_sha1, progress_stage, progress_percent, download_count,
  console:consoles ( id, name, slug, sort_order )
`;
const GAME_FIELDS = `${GAME_FIELDS_WITHOUT_DISCS}, discs`;

/**
 * ช่อง discs (เกมหลายแผ่น — ADR-021) ต้องรัน migration 0013 ใน SQL Editor ก่อนถึงจะมี
 * ถ้า deploy โค้ดก่อนรัน การขอช่องที่ไม่มีจะ error แล้วทั้งเว็บตกไปใช้ snapshot เก่า
 * จึงลองใหม่โดยไม่ขอช่องนั้น (42703 = undefined column, PGRST204/PGRST200 = PostgREST หาช่องไม่เจอ)
 */
function isMissingDiscsColumn(error) {
  return /discs/.test(error?.message ?? '') && ['42703', 'PGRST204', 'PGRST200'].includes(error?.code);
}

export async function getPublishedGames() {
  const supabase = getClient();
  if (!supabase) return SEED_GAMES;

  const query = (fields) =>
    supabase
      .from('games')
      .select(fields)
      .eq('is_published', true)
      .order('patch_updated_at', { ascending: false, nullsFirst: false });

  let { data, error } = await query(GAME_FIELDS);
  if (isMissingDiscsColumn(error)) ({ data, error } = await query(GAME_FIELDS_WITHOUT_DISCS));

  if (error) return withCoverProxy(useSnapshot('อ่านรายการเกมไม่สำเร็จ', error, SNAPSHOT.games));
  return withCoverProxy(data ?? []);
}

export async function getReadyGames() {
  const games = await getPublishedGames();
  return games.filter((game) => game.status === 'ready' || game.status === 'beta');
}

/**
 * เวอร์ชันแพตช์ที่เลือกได้ต่อเกม สำหรับฟอร์มแจ้งบั๊ก
 *
 * ยังไม่มีหน้า Admin ให้กรอก changelog เลย ตารางจึงมักว่างเปล่า
 * จึงรวม patch_version ปัจจุบันของเกมเข้าไปด้วยเสมอ กันเวอร์ชันไม่มีให้เลือก
 */
export async function getVersionsByGame(games) {
  const ids = games.map((g) => g.id);
  const byGame = Object.fromEntries(
    games.map((g) => [g.id, new Set(g.patch_version ? [g.patch_version] : [])])
  );

  const supabase = getClient();
  if (supabase && ids.length > 0) {
    const { data, error } = await supabase
      .from('changelogs')
      .select('game_id, version')
      .in('game_id', ids)
      .order('released_at', { ascending: false });

    const rows = error
      ? useSnapshot('อ่านเวอร์ชันแพตช์ไม่สำเร็จ', error, SNAPSHOT.changelogs)
      : (data ?? []);
    for (const row of rows) byGame[row.game_id]?.add(row.version);
  }

  return Object.fromEntries(Object.entries(byGame).map(([id, set]) => [id, [...set]]));
}

/** ประวัติการอัปเดตต่อเกม (ใหม่สุดก่อน) — โชว์ให้คนที่แปะไปแล้วรู้ว่าเวอร์ชันใหม่แก้อะไรบ้าง */
export async function getChangelogsByGame(games) {
  const ids = games.map((g) => g.id);
  const byGame = Object.fromEntries(games.map((g) => [g.id, []]));

  const supabase = getClient();
  if (supabase && ids.length > 0) {
    const { data, error } = await supabase
      .from('changelogs')
      .select('game_id, version, body, released_at')
      .in('game_id', ids)
      .order('released_at', { ascending: false });

    const rows = error
      ? useSnapshot('อ่านประวัติการอัปเดตไม่สำเร็จ', error, SNAPSHOT.changelogs)
      : (data ?? []);
    for (const row of rows) byGame[row.game_id]?.push(row);
  }

  return byGame;
}

export async function getGameById(id) {
  const games = await getPublishedGames();
  return games.find((game) => String(game.id) === String(id)) ?? null;
}

export async function getConsoles() {
  const supabase = getClient();
  if (!supabase) return SEED_CONSOLES;

  const { data, error } = await supabase
    .from('consoles')
    .select('id, name, slug, sort_order')
    .order('sort_order');

  if (error) return useSnapshot('อ่านรายการเครื่องเล่นไม่สำเร็จ', error, SNAPSHOT.consoles);
  return data ?? [];
}

export async function getActiveAnnouncement() {
  const supabase = getClient();
  if (!supabase) return SEED_ANNOUNCEMENT;

  const { data, error } = await supabase
    .from('announcements')
    .select('body')
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return useSnapshot('อ่านประกาศไม่สำเร็จ', error, SNAPSHOT.announcement);
  return data;
}

/**
 * ลิงก์สินค้า Shopee สำหรับปุ่ม "คลิก = สนับสนุน" ในป๊อปอัปสนับสนุน — ดึงจากตาราง
 * shopee_links เพื่อให้ผู้ดูแลเว็บเพิ่ม/ลบลิงก์ได้เองผ่าน SQL editor ของ Supabase
 * โดยไม่ต้องแก้โค้ด ระบบจะสุ่มเลือก 1 ลิงก์จากที่เปิดใช้งานอยู่ทุกครั้งที่เปิดป๊อปอัป
 */
export async function getShopeeLinks() {
  const supabase = getClient();
  if (!supabase) return SEED_SHOPEE_LINKS;

  const { data, error } = await supabase
    .from('shopee_links')
    .select('url')
    .eq('is_active', true);

  if (error) return useSnapshot('อ่านลิงก์ Shopee ไม่สำเร็จ', error, SNAPSHOT.shopee_links);
  return data?.length ? data : SEED_SHOPEE_LINKS;
}

/**
 * ป้ายสถานะที่ผู้ใช้เห็น — เก็บไว้ที่เดียวเพื่อไม่ให้แต่ละหน้าเขียนคำไม่ตรงกัน
 *
 * ใช้คำอังกฤษสั้นๆ เพราะป้ายพวกนี้แสดงด้วยฟอนต์พิกเซล Press Start 2P
 * ซึ่งไม่มีสระและวรรณยุกต์ไทย ใส่ไทยแล้วจะตกไปใช้ฟอนต์สำรองจนหลุดธีม
 */
export const STATUS_LABELS = {
  ready: { text: '★ READY', className: 'tag--ready' },
  beta: { text: '★ BETA', className: 'tag--beta' },
  wip: { text: 'WIP', className: 'tag--wip' },
};

export const PROGRESS_STAGES = [
  'เจาะไฟล์เกม',
  'ดึงข้อความ',
  'แปลบทสนทนา',
  'ใส่คำแปลกลับ',
  'ทดสอบเล่นจริง',
];
