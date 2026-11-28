/* sitemap.xml and robots.txt bodies (src/pages/sitemap.xml.ts, robots.txt.ts); tested in sitemap.test.ts. */

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Absolute, de-duplicated and sorted URLs in a <urlset>. */
export function sitemapXml(site: string | URL, paths: string[]): string {
  const urls = [...new Set(paths.map((p) => new URL(p, site).href))].sort();
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((u) => `  <url><loc>${xmlEscape(u)}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n');
}

/** Everything may be crawled; the sitemap is named. */
export function robotsTxt(site: string | URL): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${new URL('/sitemap.xml', site).href}\n`;
}
