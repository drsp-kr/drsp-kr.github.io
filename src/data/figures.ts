/*
  The programme figures shown on /practice/, beside the account of the
  KOICA-funded programme (DESIGN.md, Figures). Every figure quotes, in
  `source`, the exact cv.json bullet it comes from; src/lib/cv.ts checks at build time that each source is still a bullet in
  cv.json and still contains the figure, so the build fails if the CV changes.
*/

export interface ProgrammeFigure {
  /** The number as displayed, without its unit. */
  figure: string;
  /** Optional unit set smaller after the number, e.g. "%". */
  unit?: string;
  caption: string;
  /** Verbatim cv.json bullet the figure is taken from. */
  source: string;
}

const VT_DELIVERY =
  'Delivered inclusive vocational training with three partner institutes, together with disability-awareness activities; 70% of the 450 Phase 2 graduates are in employment or self-employment.';

export const figures: ProgrammeFigure[] = [
  {
    figure: '450',
    caption: 'Phase 2 graduates of inclusive vocational training',
    source: VT_DELIVERY,
  },
  {
    figure: '70',
    unit: '%',
    caption: 'of those graduates are in employment or self-employment',
    source: VT_DELIVERY,
  },
  {
    figure: '19',
    caption: 'amendments to the Persons with Disabilities Act 2020, drafted by local leaders',
    source:
      'Secured a memorandum of understanding with the National Council for Persons with Disabilities (NCPD), only the second it has signed with a foreign institution, and trained local leaders down to sub-county level, who drafted 19 amendments to the Persons with Disabilities Act 2020. NCPD approved them and the Minister of State for Disability Affairs has committed to advancing them.',
  },
  {
    figure: '20',
    caption: 'people in the multidisciplinary team leading the programme',
    source:
      'Manage a KOICA-funded programme on vocational training and disability awareness, advancing the rights to work and education of persons with disabilities in Kasese, Bundibugyo and Bunyangabu districts, leading a 20-person multidisciplinary team, quarterly budgets, financial accountability and donor reporting.',
  },
];

/** Label above the figures. Both parts are checked in src/lib/cv.ts: `quote` must
    occur in a cv.json bullet and `place` in the org line of the same entry. */
export const figuresContext = {
  quote: 'KOICA-funded programme on vocational training and disability awareness',
  place: 'Western Uganda',
};
