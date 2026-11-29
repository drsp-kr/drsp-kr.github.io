/* rss.xml body (src/pages/rss.xml.ts): the site's posts as RSS 2.0; tested in rss.test.ts. */

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export interface FeedItem {
  title: string;
  /** Site-relative path of the post page, e.g. "/writing/slug/". */
  path: string;
  /** YYYY-MM-DD, as in the post's frontmatter. */
  date: string;
  summary: string;
  lang: 'en' | 'ko';
}

/** RFC 822 date of a YYYY-MM-DD day, at midnight UTC (posts carry a day, not a time). */
const rfc822 = (day: string) => new Date(`${day}T00:00:00Z`).toUTCString();

/** Items in the order given (newest first from src/lib/posts.ts). No lastBuildDate: the build time says nothing about a change. */
export function rssXml(site: string | URL, items: FeedItem[]): string {
  const abs = (p: string) => xmlEscape(new URL(p, site).href);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '<channel>',
    '  <title>Sinmyung Park, PhD: Posts</title>',
    `  <link>${abs('/writing/')}</link>`,
    `  <atom:link href="${abs('/rss.xml')}" rel="self" type="application/rss+xml" />`,
    '  <description>Posts by Sinmyung Park, PhD, on disability inclusion, justice and development practice.</description>',
    '  <language>en-gb</language>',
    ...items.map((i) =>
      [
        '  <item>',
        `    <title>${xmlEscape(i.title)}</title>`,
        `    <link>${abs(i.path)}</link>`,
        `    <guid isPermaLink="true">${abs(i.path)}</guid>`,
        `    <pubDate>${rfc822(i.date)}</pubDate>`,
        `    <description>${xmlEscape(i.summary)}</description>`,
        '  </item>',
      ].join('\n'),
    ),
    '</channel></rss>',
    '',
  ].join('\n');
}
