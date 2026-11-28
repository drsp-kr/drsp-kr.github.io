// Fake private values for the pre-publish check's tests (never real data). They reach the
// checker through the same context the private source fills (scripts/privacy_source.py).
export const FAKE = {
  contactLine: 'Fakeville, Testland  ·  +999 555 0142 07  ·  someone@example.com  ·  linkedin.com/in/fakeuser', // privacy-check: allow (fake fixture)
  location: 'Fakeville, Testland',
  town: 'Fakeville',
  phone: '+999 555 0142 07', // privacy-check: allow (fake fixture)
  nationality: 'Testlandic',
};

/** A stand-in cv_data.py with the fake contact lines, for the real private-source code path. */
export const FAKE_CV_DATA = `CONTACT_LINES = [${JSON.stringify(FAKE.contactLine)}, "Nationality: ${FAKE.nationality}"]\n`;

/**
  An invented local private-terms list (the real one is the git-ignored
  site.private-terms.json), for the tests of every kind of entry: plain, a
  code with digit guards, case-sensitive, one that needs a word in the same
  sentence and has an allowed context, and one that needs a word in the same
  entry. Made-up words only. Group names are free and never printed: the
  report names a group by its number.
*/
export const FAKE_TERMS = {
  categories: {
    group1: [
      { pattern: '\\bZorblex\\b' },
      { pattern: '(?<!\\d)QX-4417(?!\\d)' },
      { pattern: '\\bGlimmerwick\\b', requires: '\\b(?:teapots?|kettles?)\\b', allowedContext: ['\\bGlimmerwick[–-]Snorrel\\b'], scope: 'sentence' },
      { pattern: '\\bWuffle Lane\\b' },
    ],
    group2: [{ pattern: 'Plonkett Chess Club' }],
    group3: [{ pattern: '\\bQZT\\b', caseSensitive: true }, { pattern: '\\bBramblequist\\b' }],
    group4: [{ pattern: '\\b(?:blue|green) velvet\\b', requires: 'Snorrelby Kite Society|\\bSKS\\b', scope: 'entry' }],
  },
};
