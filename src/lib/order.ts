/*
  Ordering shared by pages: honours newest first (by the last year written,
  so "2021–2024" counts as 2024), equal years in source order.
*/
export function newestFirst<T extends { year: string }>(list: T[]): T[] {
  const last = (y: string) => Number((y.match(/\d{4}/g) ?? ['0']).pop());
  return [...list].sort((a, b) => last(b.year) - last(a.year));
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
  The one display form of a date, as the entries write it: "Jul 2026" for a
  month, "27 Nov 2026" for a day (British order), "2026" for a year.
*/
export function displayDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  if (!m) return y;
  const month = MONTH_ABBR[Number(m) - 1];
  return d ? `${Number(d)} ${month} ${y}` : `${month} ${y}`;
}
