/*
  The series a post belongs to, read from the opening of its summary
  ("Reading theory from the field, part 4. Johan Galtung's ..."). The home
  page sets the part as a label and shows the rest of the summary.
*/
export interface InSeries {
  series?: string;
  part?: number;
  /** The summary without the series opening. */
  text: string;
}

export function inSeries(summary: string): InSeries {
  const m = /^([^.,]+), part (\d+)\.\s+(?=\S)/.exec(summary);
  return m ? { series: m[1], part: Number(m[2]), text: summary.slice(m[0].length) } : { text: summary };
}

/** The series every one of these posts belongs to, or undefined when they differ or have none. */
export function sharedSeries(posts: InSeries[]): string | undefined {
  const first = posts[0]?.series;
  return first && posts.every((p) => p.series === first) ? first : undefined;
}

export interface PostNav<T> {
  series?: string;
  part?: number;
  /** Every published post of the series, in the order of its parts; empty outside a series. */
  parts: (T & { part: number })[];
  previous?: T;
  next?: T;
}

/**
  What the post at `href` links to: in a series, its parts and the ones before
  and after; otherwise the posts before and after it by date. `posts` is newest
  first (src/lib/posts.ts).
*/
export function postNav<T extends { href: string; summary: string }>(posts: T[], href: string): PostNav<T> {
  const at = posts.findIndex((p) => p.href === href);
  if (at < 0) throw new Error(`postNav: no post at ${href}`);
  const { series, part } = inSeries(posts[at].summary);
  if (!series) return { parts: [], previous: posts[at + 1], next: posts[at - 1] };
  const parts = posts
    .map((p) => ({ ...p, ...inSeries(p.summary) }))
    .filter((p): p is typeof p & { part: number } => p.series === series)
    .sort((a, b) => a.part - b.part);
  const i = parts.findIndex((p) => p.href === href);
  return { series, part, parts, previous: parts[i - 1], next: parts[i + 1] };
}
