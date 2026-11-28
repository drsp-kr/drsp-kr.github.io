/*
  Tracked capitals are for short labels (DESIGN.md, Tracking). A string
  longer than LONG_TITLE characters (a publication group's title, say) is
  still set in Dosis capitals but with the label tracking, so it keeps to
  one line where it can and wraps evenly where it cannot.
*/
export const LONG_TITLE = 20;

export function isLong(label: string): boolean {
  return label.trim().length > LONG_TITLE;
}
