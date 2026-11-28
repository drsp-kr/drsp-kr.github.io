/*
  The publication filter on /writing/ (DESIGN.md, Motion): pure helpers
  shared by the page (build time) and src/scripts/motion.ts (in the browser).
  The state lives in the query string as ?group=<slug>, so a filtered list
  survives a reload and can be linked; "All" is the absence of the parameter.
  The inline script in src/pages/writing/index.astro applies a linked filter
  before first paint and reads the parameter the same way as parseFilter.
*/
export const FILTER_PARAM = 'group';

/** URL-safe name of a publication group, from its title in cv.json. */
export function groupSlug(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The group named in a query string, or null (All) when absent or unknown. */
export function parseFilter(search: string, slugs: readonly string[]): string | null {
  const value = new URLSearchParams(search).get(FILTER_PARAM);
  return value !== null && slugs.includes(value) ? value : null;
}

/** The query string for a filter state, keeping any other parameters; '' when none is left. */
export function filterSearch(search: string, group: string | null): string {
  const params = new URLSearchParams(search);
  if (group) params.set(FILTER_PARAM, group);
  else params.delete(FILTER_PARAM);
  const out = params.toString();
  return out ? `?${out}` : '';
}

/** What the live region announces after a change. */
export function countText(n: number): string {
  return `${n} ${n === 1 ? 'publication' : 'publications'} shown`;
}
