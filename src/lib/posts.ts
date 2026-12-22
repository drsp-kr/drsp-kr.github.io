/*
  Posts written for this site: the `posts` content collection (src/content.config.ts),
  filled by scripts/sync-posts.mjs. Newest first; posts sharing a date are
  ordered by slug (post-order.ts). With no posts every list is empty and every
  place that shows posts stays hidden.
*/
import { getCollection, type CollectionEntry } from 'astro:content';
import type { CvDate } from './cv';
import { postDate, sortPosts } from './post-order';

export type PostEntry = CollectionEntry<'posts'>;

export interface Post {
  title: string;
  summary: string;
  href: string;
  date: CvDate;
  lang: 'en' | 'ko';
}

export const LANG_NAME = { en: 'English', ko: 'Korean' } as const;

/*
  getCollection warns when a collection is empty, which it usually is in the
  public repository; look for a post file first. The glob is resolved by Vite
  from this file's own location (lazy and never called, so nothing is loaded).
*/
const postFiles = import.meta.glob('../content/posts/*.md', { query: '?raw', import: 'default' });
const hasPosts = () => Object.keys(postFiles).length > 0;

export async function postEntries(): Promise<PostEntry[]> {
  if (!hasPosts()) return [];
  const entries = await getCollection('posts');
  return sortPosts(entries.map((e) => ({ e, slug: e.id, date: e.data.date }))).map((x) => x.e);
}

export const postHref = (e: PostEntry) => `/writing/${e.id}/`;

export async function recentPosts(limit?: number): Promise<Post[]> {
  const all = (await postEntries()).map((e) => ({
    title: e.data.title,
    summary: e.data.summary,
    href: postHref(e),
    date: postDate(e.data.date),
    lang: e.data.lang,
  }));
  return limit === undefined ? all : all.slice(0, limit);
}
