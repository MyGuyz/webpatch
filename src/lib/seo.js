/** ที่อยู่หลักของเว็บ — ใช้ทำลิงก์เต็มให้ Facebook/Google (อ่านลิงก์แบบ /xxx เฉยๆ ไม่ได้) */
export const SITE_URL = 'https://maepaew.com';

export const absoluteUrl = (path) => new URL(path, SITE_URL).href;

/** ชื่อ/คำอธิบาย/รูปที่ขึ้นตอนแชร์ลิงก์เกมเดียว (/patch?game=ID) */
export function gameMeta(game) {
  const console = game.console?.name ? ` (${game.console.name})` : '';
  const text = (game.description ?? '').replace(/\s+/g, ' ').trim();
  const chars = [...text];
  return {
    title: `${game.title}${console} แปลไทย — แมแปว`,
    description: !text
      ? `แพตช์แปลไทยเกม ${game.title}${console} แปะเองได้ในเบราว์เซอร์`
      : chars.length > 150 ? `${chars.slice(0, 150).join('')}…` : text,
    image: game.cover_url ? absoluteUrl(game.cover_url) : undefined,
    path: `/patch?game=${game.id}`,
  };
}

const xml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildSitemap(games) {
  const latest = games.map((g) => g.patch_updated_at).filter(Boolean).sort().at(-1);
  const pages = [
    { path: '/', lastmod: latest },
    { path: '/patch', lastmod: latest },
    { path: '/report-bug' },
    ...games.map((g) => ({ path: `/patch?game=${g.id}`, lastmod: g.patch_updated_at })),
  ];
  const urls = pages.map(({ path, lastmod }) =>
    `  <url><loc>${xml(absoluteUrl(path))}</loc>${lastmod ? `<lastmod>${xml(lastmod)}</lastmod>` : ''}</url>`
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`;
}
