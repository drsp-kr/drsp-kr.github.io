// Run with `npm test`. The text rules of the pre-publish check (scripts/check-rules.mjs),
// one test per rule: each catches a planted violation and leaves the legitimate case alone.
// Private values and terms here are invented and reach the rules through the same context the
// real private source fills (scripts/privacy_source.py). Lines holding a fake phone-like,
// residence or family fixture carry the pragma, which counts in test files only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeContext, scanText, scanBoth, decodeText, mask, excerpt, sanitize, phoneLike } from './check-rules.mjs';
import { FAKE, FAKE_TERMS } from './check-fixtures.mjs';

const FLAG_RULES = [
  { flag: 'showMilitary', label: 'military service', pattern: '\\b(Sergeant|NATO|ISAF)\\b|(?<!Arakan )\\bArmy\\b' },
  { flag: 'showAiTools', label: 'AI-tool mention', pattern: '\\bAI\\b|AI-assisted|Claude Code' },
  { flag: 'showNationality', label: 'nationality line', pattern: '\\bNationality\\b' },
];
const ON = { showNationality: true, showMilitary: true, showAiTools: true };
const OFF = { showNationality: false, showMilitary: false, showAiTools: false };

const ctx = (extra = {}) =>
  makeContext({ priv: FAKE, flags: ON, flagRules: FLAG_RULES, account: 'fakeuser', vaultNames: ['Fake Vault'], ...extra });
const rules = (text, c = ctx(), opts = {}) => scanText(text, c, opts).map((f) => f.rule);
const has = (text, rule, c, opts) => rules(text, c, opts).includes(rule);

test('the real phone number is caught in any spacing or separator, and its country code alone', () => {
  for (const s of [
    'call +999 555 0142 07', // privacy-check: allow (fake fixture)
    'call +999-555-014-207', // privacy-check: allow (fake fixture)
    'call 0555014207', // privacy-check: allow (fake fixture)
    'call (+999) 5550 14207', // privacy-check: allow (fake fixture)
    'call 555.014.207', // privacy-check: allow (fake fixture)
    'dial +999 for the office', // privacy-check: allow (fake fixture)
  ]) {
    assert.ok(has(s, 'phone'), s);
  }
  assert.ok(!has('From 2018 to 2020, 450 staff, 70% of 15+ districts', 'phone'));
});

test('phone-like strings are caught; years, ranges, page numbers, counts and identifiers are not', () => {
  for (const s of ['+44 20 7946 0958', 'mobile 0712 345 678', 'tel (212) 555-0199', '+1 202-555-0143']) { // privacy-check: allow (fake fixture)
    assert.ok(phoneLike(s).length > 0, s);
    assert.ok(has(s, 'phone-like'), s);
  }
  for (const s of [
    'From 2018 to 2020', '2018–2020', '2018-2020, 2021-2024', 'pp. 123-145', '15+ years', '450 staff', '70%',
    '+3 (2019–2021)', 'ORCID 0000-0002-1825-0097', 'doi 10.1177/0957926520970387', '+000 000 000 000', // privacy-check: allow (fake fixture)
    'Aug 2026 to present', 'unicode-range: U+0152-0153, U+02BB-02BC', 'ISBN 978-1-4039-1234-5', 'grant of USD 1,250,000 in 2024',
  ]) {
    assert.ok(!has(s, 'phone-like'), s);
  }
});

test('the town of residence is an error, except where a cv.json place or org allows it', () => {
  const text = 'Harbourline Pottery Guild, Fakeville, Testland';
  assert.ok(has(text, 'town'));
  const start = text.indexOf('Fakeville, Testland');
  assert.ok(!has(text, 'town', ctx(), { allowTown: [[start, start + 'Fakeville, Testland'.length]] }));
  assert.ok(has('I work in Fakeville.', 'town', ctx(), { allowTown: [[30, 40]] }));
});

test('the residence contact line is an error', () => {
  assert.ok(has(`Contact: ${FAKE.contactLine}`, 'contact-line'));
  assert.ok(has('Fakeville, Testland  ·  someone@example.com', 'town'));
});

test('statements of residence are errors in any form; collective subjects and concept words are not', () => {
  for (const s of [
    'Based in Quellmark, Zandoria.', // privacy-check: allow (fixture)
    "I'm based in Brindlecombe.", // privacy-check: allow (fixture)
    '- Based in Osterwold', // privacy-check: allow (fixture)
    'Researcher (based in Pellacott)', // privacy-check: allow (fixture)
    'Currently living in Thrennick.', // privacy-check: allow (fixture)
    'Now based in Vossbury.', // privacy-check: allow (fixture)
    'Sam Doe lives in Quillhaven.', // privacy-check: allow (fixture)
    'He resides in Dravenport.', // privacy-check: allow (fixture)
    'His home is in Ambrelmarsh.', // privacy-check: allow (fixture)
    'the town where he lives', // privacy-check: allow (fixture)
    'I lived in Kelsmoor until 2024.', // privacy-check: allow (fixture)
    'a Zellport-based researcher', // privacy-check: allow (fixture)
    "I'm Zellport-based.", // privacy-check: allow (fixture)
    'We moved to Thrennick in 2026.', // privacy-check: allow (fixture)
    'resident of Varnholt', // privacy-check: allow (fixture)
    'Home address: 1 Main Street', // privacy-check: allow (fixture)
    'my home in Pellacott', // privacy-check: allow (fixture)
    'He settled in Grimsell.', // privacy-check: allow (fixture)
  ]) {
    assert.ok(has(s, 'residence'), s);
  }
  for (const s of [
    'persons with disabilities living in the Vellmoor hills',
    'people who live in poverty',
    'children with disabilities living in rural districts',
    'refugee communities living in settlements',
    'organisations based in the region',
    'community-based rehabilitation',
    'a rights-based approach and Community-based care',
    'evidence-based practice',
    'home-based care',
    'Results-based management for local government',
    'The state lives in the query string.',
    'Local folders live in the git-ignored file.',
    'The count-up lives in motion.ts.',
  ]) {
    assert.ok(!has(s, 'residence'), s);
  }
});

test('absolute local paths are errors; URLs and home-relative tool paths are not', () => {
  for (const s of ['/Users/someone/site', 'C:\\Users\\someone\\x', '/home/someone/x', 'file:///Users/x/y']) { // privacy-check: allow (fake fixture)
    assert.ok(has(s, 'local-path'), s);
  }
  for (const s of ['https://example.org/home/x', '~/venv/bin/python', 'src/home/page', '$HOME/venv']) {
    assert.ok(!has(s, 'local-path'), s);
  }
});

test('the account name is an error outside the LinkedIn handle and the email address', () => {
  assert.ok(has('notes by fakeuser here', 'account-name'));
  assert.ok(!has('linkedin.com/in/fakeuser', 'account-name'));
  const c = ctx({ priv: { ...FAKE, contactLine: FAKE.contactLine.replace('someone@', 'fakeuser@') } });
  assert.ok(!has('write to fakeuser@example.com', 'account-name', c));
});

test('the computer name is an error, wherever it appears', () => {
  const c = ctx({ host: 'Fakes-Laptop.local' });
  assert.ok(has('committed by x@Fakes-Laptop.local', 'host-name', c));
  assert.ok(!has('a laptop', 'host-name', c));
});

test('the vault folder names are errors', () => {
  assert.ok(has('from the Fake Vault folder', 'vault-name'));
  assert.ok(!has('from the vault', 'vault-name'));
});

const tctx = (extra = {}) => ctx({ terms: FAKE_TERMS, ...extra });

test('private terms from the local list are errors, in any case and with any punctuation between words', () => {
  for (const s of ['Polished the Zorblex', 'polished the zorblex', 'part QX-4417', 'a house on Wuffle Lane', 'a house on Wuffle, Lane', 'Wuffle-Lane', 'a game at the Plonkett Chess Club', 'plonkett-chess-club', 'the QZT box', 'the bramblequist hedge']) {
    assert.ok(has(s, 'private-term', tctx()), s);
  }
  for (const s of ['QZT1234567', 'qzt in a URL', 'Plonkett Chess Cub', 'QX-44170']) assert.ok(!has(s, 'private-term', tctx()), s);
});

test('a private term is reported by its group number, never by the group name in the local list', () => {
  const label = scanText('Polished the Zorblex', tctx())[0].label;
  assert.equal(label, 'a private term from the local list (category 1)');
  assert.equal(scanText('the bramblequist hedge', tctx())[0].label, 'a private term from the local list (category 3)');
  assert.ok(!label.includes('group1'));
});

test('a term that needs context: only with its context, never inside its allowed context', () => {
  assert.ok(has('The Glimmerwick teapot cracked.', 'private-term', tctx()));
  assert.ok(!has('Glimmerwick staff visited. We bought kettles later.', 'private-term', tctx()), 'context must be in the same sentence');
  assert.ok(!has('the Glimmerwick–Snorrel duet; its kettle drum.', 'private-term', tctx()));
  assert.ok(!has('a Glimmerwick song', 'private-term', tctx()));
});

test('an entry-scoped term looks at the whole entry, not one paragraph', () => {
  const entry = 'Treasurer, Snorrelby Kite Society\nFlew two kites\nBlue velvet tails';
  assert.ok(has('Blue velvet tails', 'private-term', tctx(), { scopeText: entry }));
  assert.ok(!has('Blue velvet tails', 'private-term', tctx(), { scopeText: 'Member, Another Club\nBlue velvet tails' }));
  assert.ok(has('SKS, green velvet flags', 'private-term', tctx()));
  assert.ok(!has('green velvet curtains in the hall', 'private-term', tctx()));
});

test('private terms are never allowed by the pragma and are always masked', () => {
  assert.ok(has('Zorblex // privacy-check: allow', 'private-term', tctx(), { pragma: true }));
  const c = tctx();
  const text = 'We polished the Zorblex at the Plonkett Chess Club.';
  for (const f of scanText(text, c)) {
    const e = excerpt(text, f, c);
    assert.ok(!/zorblex|plonkett chess club/i.test(e), e);
  }
  assert.ok(!sanitize('see Zorblex', c).includes('Zorblex'));
});

test('a term list that does not compile fails loudly naming the group number, never the term or the group name', () => {
  assert.throws(() => makeContext({ flags: ON, terms: { categories: { first: [], second: [{ pattern: 'Secretname(' }] } } }), (e) => /entry 1 of category 2\b/.test(e.message) && !e.message.includes('Secretname') && !e.message.includes('second'));
});

test('family details are errors in their usual forms; the same words otherwise are not', () => {
  for (const s of [
    'with my husband', // privacy-check: allow (fixture)
    'our three sons', // privacy-check: allow (fixture)
    'our three young sons', // privacy-check: allow (fixture)
    'my 3 sons', // privacy-check: allow (fixture)
    'My children attend', // privacy-check: allow (fixture)
    'our family travelled', // privacy-check: allow (fixture)
    'my son', // privacy-check: allow (fixture)
    'my girls', // privacy-check: allow (fixture)
    'I have one daughter', // privacy-check: allow (fixture)
    'we have three young children', // privacy-check: allow (fixture)
    'a father of two', // privacy-check: allow (fixture)
    'travelled with the family', // privacy-check: allow (fixture)
  ]) {
    assert.ok(has(s, 'family'), s);
  }
  for (const s of ['children with disabilities', 'the family of programmes', 'Child Focused Community Transformation', 'sons and daughters of farmers', 'the father of the nation', 'family planning services']) {
    assert.ok(!has(s, 'family'), s);
  }
});

test('a flag rule marked ignoreCase matches any case (cv_privacy.py patterns use re.I)', () => {
  const rules = [{ flag: 'showMilitary', label: 'military service', pattern: '(?<!Arakan )\\bArmy\\b', ignoreCase: true }];
  const off = ctx({ flags: OFF, flagRules: rules });
  assert.ok(has('served in the army', 'flag:showMilitary', off));
  assert.ok(!has('the arakan army in Rakhine', 'flag:showMilitary', off));
  const exact = ctx({ flags: OFF, flagRules: [{ ...rules[0], ignoreCase: false }] });
  assert.ok(!has('served in the army', 'flag:showMilitary', exact));
});

test('flag-gated words are errors only when their flag is false', () => {
  const off = ctx({ flags: OFF });
  assert.ok(has('Sergeant, Republic of Korea Army', 'flag:showMilitary', off));
  assert.ok(!has('Sergeant, Republic of Korea Army', 'flag:showMilitary', ctx()));
  assert.ok(!has('the Arakan Army in Rakhine', 'flag:showMilitary', off));
  assert.ok(has('using AI-assisted development', 'flag:showAiTools', off));
  assert.ok(!has('using AI-assisted development', 'flag:showAiTools', ctx()));
  assert.ok(has('Nationality: Testlandic', 'flag:showNationality', off));
  assert.ok(has('<dt>Nationality</dt>', 'flag:showNationality', off));
  assert.ok(!has('Embassy of Testland', 'flag:showNationality', off));
  assert.ok(!has('Nationality: Testlandic', 'flag:showNationality', ctx()));
});

test('the pragma allows a pattern-based finding on its line, never a private value', () => {
  const line = 'x = "+44 20 7946 0958" // privacy-check: allow (fake fixture)'; // privacy-check: allow (fake fixture)
  assert.ok(!has(line, 'phone-like', ctx(), { pragma: true }));
  const real = `x = "${FAKE.phone}" // privacy-check: allow (fake fixture)`;
  assert.ok(has(real, 'phone', ctx(), { pragma: true }));
  assert.ok(has('x = "Fakeville" // privacy-check: allow', 'town', ctx(), { pragma: true }));
});

test('masking: the found value and any other private value never appear in an excerpt', () => {
  assert.equal(mask('Fakeville'), 'F•••••••• [9 chars]');
  const text = `Call ${FAKE.phone} in Fakeville or see /Users/someone/x now`; // privacy-check: allow (fake fixture)
  const c = ctx();
  for (const f of scanText(text, c)) {
    const e = excerpt(text, f, c);
    assert.ok(!e.includes(FAKE.phone), e);
    assert.ok(!e.includes('Fakeville'), e);
    assert.ok(!e.includes('/Users/someone'), e); // privacy-check: allow (fake fixture)
    assert.ok(!e.includes('0142'), e);
  }
  assert.ok(!sanitize(`x ${FAKE.contactLine} y`, c).includes('someone@example.com  ·'), 'contact line masked');
});

test('the country code next to the rest of the number: the whole run is one finding and all of it is masked', () => {
  const text = 'Call +999 1234 5678 90 today'; // privacy-check: allow (fake fixture)
  const c = ctx();
  const found = scanText(text, c);
  assert.deepEqual(found.map((f) => f.rule), ['phone']);
  const e = excerpt(text, found[0], c);
  assert.ok(!/1234|5678/.test(e), e);
});

test('decoded text: tag-split, entity, URL-encoded, zero-width and full-width phones are caught', () => {
  const c = ctx();
  const digits = FAKE.phone.replace(/\D/g, '');
  const forms = [
    `+${digits.slice(0, 3)}<span>${digits.slice(3, 6)}</span> ${digits.slice(6)}`,
    `&#43;${digits.slice(0, 3)}&nbsp;${digits.slice(3)}`,
    `tel:%2B${digits}`,
    `+${[...digits].join('\u200B')}`,
    `+${[...digits].map((d) => String.fromCharCode(0xff10 + Number(d))).join('')}`,
    `+${digits.slice(0, 3)}_${digits.slice(3, 6)},${digits.slice(6)}`,
  ];
  for (const s of forms) assert.ok(scanBoth(s, c, {}, true).some((f) => f.rule === 'phone'), JSON.stringify(s));
  assert.equal(decodeText('a&amp;b <b>x</b>', true), 'a&b x');
  const esc = scanBoth("const re = /QX\\-4417/;", tctx());
  assert.deepEqual(esc.map((f) => f.rule), ['private-term'], 'a term written escaped in a regular expression');
  assert.ok(!excerpt(esc[0].source, esc[0], tctx()).includes('4417'));
});

test('joined forms: underscores, digits and case changes are word boundaries for the town and for terms', () => {
  for (const s of ['IMG_fakeville_01.jpg', 'fakeville2024', '2024Fakeville', 'tripToFakeville', 'FakevilleTrip', '#fakeville_trip', 'photo-of-fakeville_1.png']) {
    assert.ok(scanBoth(s, tctx()).some((f) => f.rule === 'town'), s);
  }
  for (const s of ['zorblex_v2', 'Zorblex2024', 'myZorblexBox', 'WuffleLane', 'wuffle_lane', 'theQZTbox'.replace('QZTbox', 'QZT_box')]) {
    assert.ok(scanBoth(s, tctx()).some((f) => f.rule === 'private-term'), s);
  }
  for (const s of ['fakevilles', 'Fakevillesque', 'zorblexes', 'unzorblexed']) assert.deepEqual(scanBoth(s, tctx()).map((f) => f.rule), [], s);
  const field = 'McBakery, Fakeville, Testland';
  assert.deepEqual(scanBoth(field, tctx(), { allowTown: [[0, field.length]] }).map((f) => f.rule), [], 'an allowed field stays allowed in the split form');
  const part = 'Fakeville, Testland and LinkedIn';
  assert.deepEqual(scanBoth(part, tctx(), { allowTown: [[0, 19]] }).map((f) => f.rule), [], 'a partial allowance follows the split form');
  const e = scanBoth('IMG_fakeville_01.jpg', tctx()).find((f) => f.rule === 'town');
  assert.ok(!excerpt(e.source, e, tctx()).toLowerCase().includes('fakeville'));
});

test('markup: attribute values are decoded (entities and %xx) before the scan', () => {
  const d = FAKE.phone.replace(/\D/g, '');
  for (const s of [
    `<a href="tel:%2B${d}">call</a>`,
    `<a href="tel:&#43;${d}">call</a>`,
    `<a href='tel:%2B${d.slice(0, 3)}%20${d.slice(3)}'>call</a>`,
    `<img alt="x" src="/p/Fake%76ille.png">`,
  ]) {
    assert.ok(scanBoth(s, ctx(), {}, true).some((f) => f.rule === 'phone' || f.rule === 'town'), s);
  }
  assert.ok(scanBoth(`tel:%2B${d}`, ctx(), {}, 'attr').some((f) => f.rule === 'phone'), 'a built-site attribute value');
  assert.ok(scanBoth('/p/Fake%76ille.png', ctx(), {}, 'attr').some((f) => f.rule === 'town'));
  assert.equal(decodeText('<a href="x%20y" title="a &amp; b">t</a>', true).replace(/\s+/g, ' ').trim(), 'x y a & b t');
});

test('sanitize masks a joined form too (file names printed in the report)', () => {
  for (const s of ['notes/myZorblexBox.txt', 'IMG_Fakeville2024.jpg', 'WuffleLane.md']) {
    const out = sanitize(s, tctx());
    assert.ok(!/zorblex|fakeville|wuffle/i.test(out), out);
  }
});

/* ---------- residence and family: lists of forms (invented names and places) ---------- */

const octx = () => ctx({ owner: 'Jo Bloggs' });

const RESIDENCE_FLAG = [
  'She has lived in Quellmark since 2019.', // privacy-check: allow (fixture)
  'They have lived in Brindlecombe for years.', // privacy-check: allow (fixture)
  'He had lived in Osterwold before that.', // privacy-check: allow (fixture)
  "I've lived in Pellacott all my life.", // privacy-check: allow (fixture)
  'Lives in Pellacott.', // privacy-check: allow (fixture)
  'Lived in Thrennick (2019–2024)', // privacy-check: allow (fixture)
  'Resides in Vossbury.', // privacy-check: allow (fixture)
  '- Lives in Pellacott with friends', // privacy-check: allow (fixture)
  'Teacher. Lives in Pellacott.', // privacy-check: allow (fixture)
  'Dr. Talbot Quist lives in Quillhaven.', // privacy-check: allow (fixture)
  'Dr Quist lives in Quillhaven.', // privacy-check: allow (fixture)
  'Prof. Quist now lives in Quillhaven.', // privacy-check: allow (fixture)
  'I stay in Dravenport.', // privacy-check: allow (fixture)
  'We currently stay in Dravenport.', // privacy-check: allow (fixture)
  'A Zellport based researcher', // privacy-check: allow (fixture)
  'a Zellport-based consultant', // privacy-check: allow (fixture)
  'Jo Bloggs lives in Kelsmoor.', // privacy-check: allow (fixture)
  'Bloggs lives in Kelsmoor.', // privacy-check: allow (fixture)
  'Jo now lives in Kelsmoor.', // privacy-check: allow (fixture)
  'Jo Bloggs moved to Kelsmoor in 2026.', // privacy-check: allow (fixture)
  'Jo Bloggs, based in Zellport, writes.', // privacy-check: allow (fixture)
  'Based in Quellmark, Zandoria.', // privacy-check: allow (fixture)
  // exemptions that must not be too wide, and more forms
  'I work with refugees and I am based in Zellport.', // privacy-check: allow (fixture)
  'I support girls and boys and I live in Zellport.', // privacy-check: allow (fixture)
  'Jo Bloggs is a manager at the Harbourline Institute, based in Zellport.', // privacy-check: allow (fixture)
  'He works at OKAPI, based in Zellport.', // privacy-check: allow (fixture)
  'Jo Bloggs, MSW, based in Zellport', // privacy-check: allow (fixture)
  'Dr. Quist, PhD, based in Zellport', // privacy-check: allow (fixture)
  'I relocated to Zellport last year.', // privacy-check: allow (fixture)
  'I have been in Zellport since 2021.', // privacy-check: allow (fixture)
  'Jo Bloggs has been in Zellport for two years.', // privacy-check: allow (fixture)
  'Home: Zellport', // privacy-check: allow (fixture)
  'Location: Zellport, Zandoria', // privacy-check: allow (fixture)
];
const RESIDENCE_NOT = [
  'The analysis is based in part on interviews with staff.',
  'a decision based in law',
  'guidance based in evidence and practice',
  'The programme is based in three districts.',
  'The project is based in Northern Quellmark.',
  'Brightwater Trust, based in Zellport, runs the scheme.',
  'OKAPI, based in Zellport, runs the scheme.',
  'Our team is based in Vornby district.',
  'The office was based in Zellport until 2020.',
  'The study is based in two clinics.',
  'which is based in Zellport',
  'Communities that have lived in conflict for decades.',
  'Families have lived in the camps since 2015.',
  'persons with disabilities living in the Vellmoor hills',
  'people living in poverty',
  'The state lives in the query string.',
  'Local folders live in the git-ignored file.',
  'Focus stays in the dialog while it is open.',
  'The cache stays in memory only.',
  'a Community based approach',
  'an Evidence based practitioner',
  'Refugees who came with us and who are now living in Zellport.',
  'I have been in meetings since nine.',
  'res.setHeader("Location: /home")',
  'Location',
];
const FAMILY_FLAG = [
  'Married with two children.', // privacy-check: allow (fixture)
  'He is married, with three young sons.', // privacy-check: allow (fixture)
  'She lives with her husband and their son.', // privacy-check: allow (fixture)
  'his spouse and their three children', // privacy-check: allow (fixture)
  'She teaches and has one daughter.', // privacy-check: allow (fixture)
  'Jo Bloggs has two sons.', // privacy-check: allow (fixture)
  "I've three sons.", // privacy-check: allow (fixture)
  "We've got three kids.", // privacy-check: allow (fixture)
  'Dad of two.', // privacy-check: allow (fixture)
  'mum of three', // privacy-check: allow (fixture)
  'father of twins', // privacy-check: allow (fixture)
  'family of four', // privacy-check: allow (fixture)
];
const FAMILY_NOT = [
  'children with disabilities',
  'parents and their children',
  'women and their families',
  'the family of programmes',
  'sons and daughters of farmers',
  'the father of the nation',
  'family planning services',
  'Child Focused Community Transformation',
  'a programme that has two components',
  'The district has three hospitals.',
];

test('residence: every listed form is flagged; non-person subjects and concepts are not', () => {
  for (const s of RESIDENCE_FLAG) assert.ok(has(s, 'residence', octx()), `should flag: ${s}`);
  for (const s of RESIDENCE_NOT) assert.ok(!has(s, 'residence', octx()), `should not flag: ${s}`);
});

test('family: every listed form is flagged; the same words about others are not', () => {
  for (const s of FAMILY_FLAG) assert.ok(has(s, 'family', octx()), `should flag: ${s}`);
  for (const s of FAMILY_NOT) assert.ok(!has(s, 'family', octx()), `should not flag: ${s}`);
});

test('decoding: a double %xx encoding and invisible-character entities do not hide a value', () => {
  const d = FAKE.phone.replace(/\D/g, '');
  assert.ok(scanBoth(`<a href="tel:%252B${d}">x</a>`, ctx(), {}, true).some((f) => f.rule === 'phone'));
  assert.ok(scanBoth(`tel:%252B${d}`, ctx(), {}, 'attr').some((f) => f.rule === 'phone'));
  for (const e of ['&shy;', '&ZeroWidthSpace;', '&zwj;', '&zwnj;', '&lrm;', '&rlm;', '&NoBreak;', '&InvisibleTimes;']) {
    assert.ok(scanBoth(`<p>Fake${e}ville</p>`, ctx(), {}, true).some((f) => f.rule === 'town'), e);
  }
});

test('account name: the site’s own host is not a leak when it contains the account name; anything else still is', () => {
  const c = makeContext({ flags: ON, account: 'fakeuser', siteHost: 'fakeuser.com' });
  const rules = (text) => scanText(text, c).map((f) => f.rule);
  assert.ok(!rules('Visit https://fakeuser.com/ or www.fakeuser.com today.').includes('account-name'));
  assert.ok(rules('/Users/fakeuser/Documents/site').includes('account-name')); // privacy-check: allow (fake fixture)
  assert.ok(rules('fakeuser@example.org').includes('account-name'));
  assert.ok(rules('fakeuser.co.uk').includes('account-name'));
  const plain = makeContext({ flags: ON, account: 'fakeuser' });
  assert.ok(scanText('https://fakeuser.com/', plain).some((f) => f.rule === 'account-name'));
});
