/*
  sitemap.xml (DESIGN.md, Search and scholarly metadata): every page, from
  the page files themselves (dynamic routes are listed by their entries, the
  posts; error pages such as 404 are left out), and the dissertation PDF. URLs are absolute from `site`, with the
  trailing slash GitHub Pages serves, the same form as each page's canonical
  link. No lastmod: the build time would say nothing true about a change.
*/
import type { APIRoute } from 'astro';
import { postEntries } from '../lib/posts';
import { sitemapXml } from '../lib/sitemap';
import data from '../data/dissertation.json';

const pageFiles = Object.keys(import.meta.glob('./**/*.astro'));

export const GET: APIRoute = async ({ site }) => {
  const posts = (await postEntries()).map((p) => `/writing/${p.id}/`);
  const paths = [...pageFiles.filter((f) => !f.includes('[') && !/(^|\/)(404|500)\.astro$/.test(f)).map(pagePath), ...posts, `/research/dissertation/${data.pdf.file}`];
  return new Response(sitemapXml(site!, paths), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};

/** "./research/dissertation/index.astro" -> "/research/dissertation/"; "./about.astro" -> "/about/". */
function pagePath(file: string): string {
  const p = file.replace(/^\.\//, '').replace(/\.astro$/, '').replace(/(^|\/)index$/, '');
  return p ? `/${p}/` : '/';
}
