/* rss.xml: the posts written for this site (src/lib/posts.ts), newest first. Linked from every page's head and from /writing/. */
import type { APIRoute } from 'astro';
import { postEntries, postHref } from '../lib/posts';
import { rssXml } from '../lib/rss';

export const GET: APIRoute = async ({ site }) => {
  const items = (await postEntries()).map((e) => ({ title: e.data.title, path: postHref(e), date: e.data.date, summary: e.data.summary, lang: e.data.lang }));
  return new Response(rssXml(site!, items), { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
};
