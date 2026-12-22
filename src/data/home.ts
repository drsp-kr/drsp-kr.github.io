/*
  Hand-curated home-page selections that cv.json does not structure, checked
  against cv.json at build time in src/lib/cv.ts.
*/

/** The one-line claim in the home hero, in sentence case as it should read (the client may change it). */
export const homeClaim = 'A Life of Praxis';

/** The introduction under the claim; the share image (scripts/og-image.mjs) shows it too. */
export const homeDescriptor =
  'Why do rights that exist on paper fail to reach people’s lives? I work on that question in Uganda, as a programme leader and as a researcher.';

/** Publications on the home page, by exact cv.json title: the first is shown, the others give the outlets named beside it. */
export const selectedWriting: string[] = [
  'When Good Law Is Not Enough: Disability Employment in Uganda after the African Disability Protocol',
  'How South Korea’s Africa Pledges Are Faring on the Ground',
  'For Disabled Ugandans, the Problem Is Less the Training than the Job Market It Assumes',
  'Reframing IR through Disability: Translating Global Norms into Social Realities',
];
