/*
  Shapes for DataTable.astro: a row header cell plus data cells. Row builders
  over cv.json live in src/lib/cv.ts; column sets shared by several pages live here.
*/
export interface Cell {
  text: string;
  href?: string;
  /** Small mono note under the text (row headers only). */
  note?: string;
  /** ISO value: the text is wrapped in <time datetime>. */
  iso?: string;
  /** The text is the name of a journal or other outlet: set in italics (<cite>), as in the entries. */
  cite?: boolean;
  /** Render the text as a status tag. */
  status?: boolean;
  /** Language of the text when it is not English (row headers only), e.g. a Korean post title. */
  lang?: 'ko';
  /** The link is an archive snapshot (the original page is gone): a small "(archived)" follows it. */
  archived?: boolean;
}

/** True for a Wayback Machine snapshot address. */
export function isArchivedUrl(url: string | null | undefined): boolean {
  return typeof url === 'string' && /^https:\/\/web\.archive\.org\/web\//.test(url);
}
export interface Column {
  label: string;
  kind?: 'meta' | 'num';
}
export interface Row {
  head: Cell;
  cells: Cell[];
}

/** What an empty meta cell (an honour with no awarding body) says to a screen reader; nothing shows. */
export const NOT_STATED = 'not stated';

/** True for an empty cell in a meta column: DataTable.astro renders NOT_STATED there, visually hidden. */
export function unstated(cell: Cell, column?: Column): boolean {
  return column?.kind === 'meta' && !cell.text.trim();
}

export const HONOUR_COLUMNS: Column[] = [{ label: 'Honour' }, { label: 'Awarded by', kind: 'meta' }, { label: 'Year', kind: 'num' }];
export const PUBLICATION_COLUMNS: Column[] = [{ label: 'Title' }, { label: 'Outlet', kind: 'meta' }, { label: 'Date', kind: 'num' }];
export const EDUCATION_COLUMNS: Column[] = [{ label: 'Degree' }, { label: 'Institution', kind: 'meta' }, { label: 'Year', kind: 'num' }];
