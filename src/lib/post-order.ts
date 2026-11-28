/*
  Pure helpers for the post lists (tested in post-order.test.ts, no Astro
  imports): newest first, and posts sharing a date ordered by slug, so the
  order never depends on the order files were read in.
*/
import type { CvDate } from './cv';
import { displayDate } from './order.ts';

export function sortPosts<T extends { slug: string; date: string }>(posts: T[]): T[] {
  return [...posts].sort((a, b) =>
    a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0,
  );
}

/** "2026-11-27" -> { text: "27 Nov 2026", iso: "2026-11-27" } (the same form as the entries and tables). */
export function postDate(iso: string): CvDate {
  return { text: displayDate(iso), iso };
}
