import type { APIRoute } from 'astro';
import { buildSitemap } from '../lib/seo.js';
import { isReady } from '../lib/site-data.js';

export const GET: APIRoute = async ({ locals }) =>
  new Response(buildSitemap((await locals.site.games()).filter(isReady)), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
