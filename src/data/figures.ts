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
  /** For a figure that counts things the source names rather than states as a number:
      the names, each of which must occur in the source; there must be exactly `figure` of them. */
  counts?: string[];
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
    figure: '30',
    caption: 'amendments to the Persons with Disabilities Act 2020, drafted by local leaders',
    source:
      'Secured a memorandum of understanding with the National Council for Persons with Disabilities (NCPD), only the second it has signed with a foreign institution, and trained local leaders down to sub-county level, who drafted 30 amendments to the Persons with Disabilities Act 2020. NCPD approved them and the Minister of State for Disability Affairs has committed to advancing them.',
  },
  {
    figure: '3',
    caption: 'national awards for the programme in 2025 and 2026, from KOICA and KCOC',
    source:
      'The programme received KOICA’s 2025 Best Project Award (Civil Society Partnership), the KCOC Standing Together with Community Award (2026) and KOICA’s 2026 Award for Excellence in Local Partnership.',
    counts: ['2025 Best Project Award', 'Standing Together with Community Award', '2026 Award for Excellence in Local Partnership'],
  },
];

/** Label above the figures. Both parts are checked in src/lib/cv.ts: `quote` must
    occur in a cv.json bullet and `place` in the org line of the same entry. */
export const figuresContext = {
  quote: 'KOICA-funded programme on vocational training and disability awareness',
  place: 'Western Uganda',
};
