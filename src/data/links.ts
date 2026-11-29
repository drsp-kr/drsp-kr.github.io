/*
  External links, hand-curated (DESIGN.md, Search and scholarly metadata).
  Every entry is optional: set a URL to null and it disappears everywhere it
  is used (the footer, the Profiles row on /research/, the dissertation page
  and the JSON-LD sameAs lists), with no placeholder left behind. Public URLs
  only, without tracking parameters.
*/

export interface Profile {
  /** Shown as the link text. */
  text: string;
  url: string | null;
  /** Accessible name when the text alone does not say what the link is (it contains the text). */
  label?: string;
}

/** The current employer's website, linked from the Organisation key fact and named in the JSON-LD worksFor. */
export const EMPLOYER_URL: string | null = 'https://idiu.org/';

export const LINKEDIN: Profile = { text: 'linkedin.com/in/sinmyungpark', url: 'https://www.linkedin.com/in/sinmyungpark' };

/** Scholarly profiles, in display order. ORCID asks that the iD be shown as its full https URI;
    the official iD icon is not drawn (it would need a second accent colour), so the URI stands alone. */
export const profiles: Record<'orcid' | 'googleScholar' | 'researchGate', Profile> = {
  orcid: {
    text: 'https://orcid.org/0009-0003-2877-0592',
    url: 'https://orcid.org/0009-0003-2877-0592',
    label: 'ORCID iD: https://orcid.org/0009-0003-2877-0592',
  },
  googleScholar: { text: 'Google Scholar', url: 'https://scholar.google.com/citations?user=7ljHwzMAAAAJ' },
  researchGate: { text: 'ResearchGate', url: 'https://www.researchgate.net/profile/Sinmyung_Park' },
};

/** Copies of the dissertation elsewhere, listed after the PDF on this site. */
export const dissertationCopies: Profile[] = [
  {
    text: 'ProQuest Dissertations & Theses (Publication No. 32580962)',
    url: 'https://www.proquest.com/docview/3335804890',
  },
  {
    text: 'ASU Library repository (KEEP): hdl.handle.net/2286/R.2.N.204295',
    url: 'https://hdl.handle.net/2286/R.2.N.204295',
  },
  {
    text: 'Also on ResearchGate',
    url: 'https://www.researchgate.net/publication/407369429_Justice_That_Does_not_Travel_Disability_Inclusion_and_the_Politics_of_Translation_in_Western_Uganda',
  },
];

/*
  Citation forms: src/lib/scholar.ts apa() cites the dissertation as published on
  this site (APA 7, 10.6), pointing to the DOI when dissertationDoi is set. The
  ProQuest record (Publication No. 32580962) is listed among the copies above.
*/

/** The dissertation's DOI (Zenodo, published 2026-11-29). Shown on the page, in the citations, the citation_doi tag and the JSON-LD. */
export const dissertationDoi: string | null = '10.5281/zenodo.24642969';
