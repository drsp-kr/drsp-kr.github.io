/*
  Long titles (DESIGN.md, Type scale). A section title longer than
  LONG_TITLE characters (a publication group's title, say) is set a step
  smaller in the serif, and a filter button with such a label at the
  tighter tracking, so each keeps to one line where it can and wraps evenly
  where it cannot.
*/
export const LONG_TITLE = 20;

export function isLong(label: string): boolean {
  return label.trim().length > LONG_TITLE;
}
