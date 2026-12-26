/*
  Hand-curated home-page selections that cv.json does not structure, checked
  against cv.json at build time in src/lib/cv.ts.
*/

/** The one-line claim in the home hero, in sentence case as it should read (the client may change it). */
export const homeClaim = 'A Life of Praxis';

/** The introduction under the claim; the share image (scripts/og-image.mjs) shows it too. */
export const homeDescriptor =
  'Why do rights that exist on paper fail to reach people’s lives? I work on that question as a programme leader and as a researcher.';

/** Publications on the home page, by exact cv.json title: the first is shown, the others give the outlets named beside it. */
export const selectedWriting: string[] = [
  'When Good Law Is Not Enough: Disability Employment in Uganda after the African Disability Protocol',
  'How South Korea’s Africa Pledges Are Faring on the Ground',
  'For Disabled Ugandans, the Problem Is Less the Training than the Job Market It Assumes',
  'Reframing IR through Disability: Translating Global Norms into Social Realities',
];

/**
  The step from the hero to Where justice stops (PaperAndLife.astro). It names no
  one country's law: the question is wider than the case that the dissertation
  studied (client's request, 2026-12-26). The places are those on /about/.
*/
export const paperAndLife = {
  paper: 'Rights are written in treaties, laws and project plans.',
  life: 'They are lived in villages, workplaces and families.',
  lead: 'I have worked across the distance between the two, from Geneva and Myanmar to Uganda, in diplomacy, development and research. My dissertation asks what is lost on the way.',
};
