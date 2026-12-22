/*
  "Where justice stops" on the home page (WhereJusticeStops.astro): the three
  levels of the dissertation's argument, in its own order. Which term belongs
  to which level follows pp. 124-125 (the cascade), 183-185 (the repairs) and
  189-190 (the argument in one place). The Skills Trap is left out on purpose
  (the author's decision).

  A `concept` is looked up in concepts.ts and shows the author's definition
  from there; `text` is used where the dissertation coins no term, or where
  the definition is too long for the home page (then it is a shortened form).
*/
import { concepts } from './concepts.ts';

export interface Side {
  title: string;
  text: string;
  href?: string;
}

export interface Level {
  level: string;
  where: string;
  /** What stops justice at this level. */
  stops: Side;
  /** What the dissertation proposes would carry it. */
  carries: Side;
}

const CONCEPTS = '/research/dissertation/#concepts-h';
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A term of concepts.ts, with the author's definition unless a shorter text is given. */
function concept(term: string, { href = CONCEPTS, text }: { href?: string; text?: string } = {}): Side {
  const c = concepts.find((x) => x.term === term);
  if (!c) throw new Error(`[stops] not a term in concepts.ts: "${term}"`);
  return { title: term, text: text ?? upper(c.definition), href };
}

/** The dissertation's own sentence, p. 189 ("... justice fails persons ..."). */
export const stopsClaim =
  'Justice fails persons with disabilities in Western Uganda not because it is absent but because it does not travel well.';

export const stopsPages = '18–19, 124–125, 183–185 and 189–190';

export const levels: Level[] = [
  {
    level: 'International',
    where: 'Where norms are written',
    stops: concept('The Implementer’s Assumption'),
    carries: concept('Phase Zero', { href: '/writing/phase-zero/' }),
  },
  {
    level: 'National',
    where: 'Where they become law',
    stops: concept('The Paper Elephant'),
    carries: concept('Decentralized Data-Budget Linkage', {
      text: 'Community data on disability, tied by law to district budgets and kept current by local monitors.',
    }),
  },
  {
    level: 'Community',
    where: 'Where lives are lived',
    stops: {
      title: 'Disability read as curse',
      // p. 124, the clause unchanged
      text: 'When disability is read as curse or contamination, the rights-based vocabulary of inclusion fails to resonate.',
    },
    carries: {
      title: 'Sermons and cooperatives',
      text: 'A Disability Justice Sermon Initiative and Disability Enterprise Cooperatives, working in the languages of faith and economy.',
      href: '/research/',
    },
  },
];
