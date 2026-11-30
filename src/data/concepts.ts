/*
  The dissertation's original analytic terms (DESIGN.md, Search and scholarly
  metadata), shown under "Key concepts" on /research/dissertation/ and given
  as citation_keywords. Each definition is the author's own wording from
  "Original Analytic Terminologies" (Chapter 1, printed pp. 18-19): what
  follows "refers to", "describes", "names" or "captures" in each sentence,
  unchanged except a lower-case first letter ("Phase Zero" and the Linkage
  drop only "pre-"'s line break and "that I propose in Chapter 4").
  `developed` names where the dissertation works the term out (the pages
  where it recurs most). Checked against the committed PDF on 2026-11-30.
  Change a definition only from the PDF.
*/

export interface Concept {
  term: string;
  /** The author's definition, verbatim from pp. 18-19. */
  definition: string;
  /** Printed page(s) of the definition. */
  defined: string;
  /** Where the dissertation develops the term: chapter and printed pages. */
  developed: { chapter: number; pages: string };
}

export const concepts: Concept[] = [
  {
    term: 'The Paper Elephant',
    definition: 'Uganda’s disability legislation: comprehensive in text, structurally hollow in practice, imposing in appearance but incapable of movement.',
    defined: '18',
    developed: { chapter: 3, pages: '80–83' },
  },
  {
    term: 'The Broken Path',
    definition: 'The administrative and cultural distance between where law is written and where lives are lived.',
    defined: '18',
    developed: { chapter: 3, pages: '72–122' },
  },
  {
    term: 'The Skills Trap',
    definition: 'The mechanism by which vocational training functions not as a route to justice but as an institutional substitute for it.',
    defined: '18',
    developed: { chapter: 3, pages: '83–104' },
  },
  {
    term: 'The Implementer’s Assumption',
    definition: 'The logic that equates skills provision with justice, assuming that if persons with disabilities are trained, stigma will dissolve.',
    defined: '18',
    developed: { chapter: 3, pages: '116–120' },
  },
  {
    term: 'The Invisibility-Austerity Spiral',
    definition: 'The self-reinforcing mechanism through which absent data justifies absent budgets and absent budgets prevent the collection of data.',
    defined: '18',
    developed: { chapter: 4, pages: '149–158' },
  },
  {
    term: 'Phase Zero',
    definition: 'The pre-project space in which the very meaning of justice is negotiated before indicators are set.',
    defined: '18–19',
    developed: { chapter: 4, pages: '135–149' },
  },
  {
    term: 'Decentralized Data-Budget Linkage',
    definition:
      'A policy structure built from three components: a community-based disability data system, a legal instrument that connects this data to district budgets, and a corps of trained local disability monitors who connect between households and the administrative pipeline.',
    defined: '19',
    developed: { chapter: 4, pages: '157–166' },
  },
];

/** "The Paper Elephant" -> "Paper Elephant" (keywords drop the article). */
export const conceptKeywords = concepts.map((c) => c.term.replace(/^The\s+/, ''));
