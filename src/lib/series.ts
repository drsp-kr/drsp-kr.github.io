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
