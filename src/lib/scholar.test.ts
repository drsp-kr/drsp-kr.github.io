// Run with `npm test` (node:test; Node strips the types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  apa,
  bibtex,
  chicago,
  harvard,
  degreeName,
  dissertationRecord,
  homeJsonLd,
  institutionName,
  invertedName,
  KNOWS_ABOUT,
  personName,
  scholarMeta,
  sentenceCase,
  serializeJsonLd,
  setLinks,
  sizeText,
  thesisJsonLd,
  postJsonLd,
  writingJsonLd,
  type DissertationData,
} from './scholar.ts';
import { dissertationCopies, LINKEDIN, profiles } from '../data/links.ts';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const cv = JSON.parse(read('../data/cv.json'));
const data: DissertationData = JSON.parse(read('../data/dissertation.json'));
const SITE = 'https://sinmyungpark.com';
const phd = cv.education[0];
const cvDiss = {
  title: phd.notes.find((n: string) => n.startsWith('Dissertation: ')).slice('Dissertation: '.length),
  degree: phd.degree,
  school: phd.school,
  year: phd.year,
};
const rec = dissertationRecord(cvDiss, data, SITE);

test('small text helpers', () => {
  assert.equal(institutionName('Arizona State University, USA'), 'Arizona State University');
  assert.equal(institutionName('London School of Economics and Political Science (LSE), UK'), 'London School of Economics and Political Science (LSE)');
  assert.equal(degreeName('PhD, Justice Studies'), 'PhD in Justice Studies');
  assert.equal(degreeName('PhD'), 'PhD');
  assert.equal(sizeText(1058291), '1.1 MB');
  assert.equal(sizeText(1093768), '1.1 MB');
  assert.equal(sizeText(48000), '48 KB');
  assert.equal(invertedName('Sinmyung Park'), 'Park, Sinmyung');
  assert.equal(personName('SINMYUNG PARK, PhD'), 'Sinmyung Park');
  assert.equal(personName(cv.name), 'Sinmyung Park');
  assert.equal(personName('ANNE-MARIE DOE'), 'Anne-Marie Doe');
  assert.equal(invertedName('Sinmyung Park', true), 'Park, S.');
  assert.deepEqual(setLinks([{ text: 'a', url: null }, { text: 'b', url: 'https://b.example/' }, { text: 'c', url: ' ' }]), [{ text: 'b', url: 'https://b.example/' }]);
});

test('sentence case keeps the first word, the word after a colon and proper nouns', () => {
  assert.equal(
    sentenceCase('Justice That Does Not Travel: Disability, Inclusion, and the Politics of Translation in Western Uganda'),
    'Justice that does not travel: Disability, inclusion, and the politics of translation in Western Uganda',
  );
});

test('the record joins cv.json and the PDF facts, and refuses a mismatch', () => {
  assert.equal(rec.line, 'Doctoral dissertation, PhD in Justice Studies, Arizona State University, 2026');
  assert.equal(rec.pageUrl, `${SITE}/research/dissertation/`);
  assert.equal(rec.pdfUrl, `${SITE}/research/dissertation/${data.pdf.file}`);
  assert.match(data.pdf.file, /^[a-z0-9-]+\.pdf$/);
  assert.equal(rec.author, 'Sinmyung Park');
  assert.equal(cv.name.replace(/,\s*PhD$/, '').toLowerCase(), rec.author.toLowerCase(), 'cv.json name and the title page agree');
  assert.throws(() => dissertationRecord({ ...cvDiss, title: 'Other' }, data, SITE));
  assert.throws(() => dissertationRecord({ ...cvDiss, year: '2025' }, data, SITE));
});

test('the four citations', () => {
  assert.equal(
    apa(rec).text,
    `Park, S. (2026). Justice that does not travel: Disability, inclusion, and the politics of translation in Western Uganda [Doctoral dissertation, Arizona State University]. ${SITE}/research/dissertation/`,
  );
  assert.deepEqual(apa(rec).runs.filter((r) => r.italic).map((r) => r.text), [sentenceCase(rec.title)]);
  assert.equal(
    chicago(rec).text,
    `Park, Sinmyung. 2026. “Justice That Does Not Travel: Disability, Inclusion, and the Politics of Translation in Western Uganda.” PhD diss., Arizona State University. ${SITE}/research/dissertation/.`,
  );
  assert.equal(
    harvard(rec).text,
    `Park, S. (2026) Justice That Does Not Travel: Disability, Inclusion, and the Politics of Translation in Western Uganda. PhD thesis. Arizona State University. Available at: ${SITE}/research/dissertation/.`,
  );
  assert.deepEqual(harvard(rec).runs.filter((r) => r.italic).map((r) => r.text), [rec.title]);
  assert.equal(
    bibtex(rec).text,
    [
      '@phdthesis{park2026justice,',
      '  author = {Park, Sinmyung},',
      '  title  = {Justice That Does Not Travel: Disability, Inclusion, and the Politics of Translation in {Western Uganda}},',
      '  school = {Arizona State University},',
      '  year   = {2026},',
      '  type   = {Doctoral dissertation},',
      `  url    = {${SITE}/research/dissertation/}`,
      '}',
    ].join('\n'),
  );
});

test('Scholar meta tags: each once, the PDF beside the page', () => {
  const meta = scholarMeta(rec);
  const names = meta.map((m) => m.name);
  assert.equal(new Set(names).size, names.length);
  const get = (n: string) => meta.find((m) => m.name === n)?.content;
  assert.equal(get('citation_title'), rec.title);
  assert.equal(get('citation_author'), 'Park, Sinmyung');
  assert.equal(get('citation_publication_date'), '2026');
  assert.equal(get('citation_dissertation_institution'), 'Arizona State University');
  const pdf = new URL(get('citation_pdf_url')!);
  assert.equal(pdf.href.slice(0, pdf.href.lastIndexOf('/') + 1), get('citation_abstract_html_url'));
});

test('JSON-LD is escaped so it cannot close its script element', () => {
  const s = serializeJsonLd({ a: '</script><b>&amp;', b: '\u2028' });
  assert.ok(!/[<>&\u2028]/.test(s));
  assert.deepEqual(JSON.parse(s), { a: '</script><b>&amp;', b: '\u2028' });
});

test('Person: knowsAbout phrases are the site’s own words; sameAs only set links', () => {
  const siteText = [cv.profile, read('../content/prose/research.md'), read('../pages/research.astro'), read('../pages/index.astro')].join(' ').toLowerCase();
  for (const k of KNOWS_ABOUT) assert.ok(siteText.includes(k.toLowerCase()), `"${k}" is not in the site's own text`);
  const sameAs = setLinks([profiles.researchGate, profiles.googleScholar, profiles.orcid, LINKEDIN]).map((l) => l.url);
  const [site, person] = homeJsonLd(SITE, { name: personName(cv.name), jobTitle: 'Head of Programme', org: 'IDI Uganda', schools: cv.education.map((e: { school: string }) => e.school), knowsAbout: KNOWS_ABOUT, sameAs }) as Record<string, unknown>[];
  assert.equal(site['@type'], 'WebSite');
  assert.equal(person['@type'], 'Person');
  assert.deepEqual(person.alumniOf, cv.education.map((e: { school: string }) => ({ '@type': 'CollegeOrUniversity', name: institutionName(e.school) })));
  assert.ok((person.sameAs as string[]).every((u) => /^https:\/\//.test(u)));
  assert.ok(!('address' in person) && !('telephone' in person) && !('email' in person));
});

test('Thesis: sameAs only when a copy is set', () => {
  const t = thesisJsonLd(SITE, rec, []) as Record<string, unknown>;
  assert.equal(t['@type'], 'Thesis');
  assert.ok(!('sameAs' in t));
  assert.ok(!('publisher' in t), 'the university is the source organisation, not the publisher');
  assert.deepEqual(t.sourceOrganization, { '@type': 'CollegeOrUniversity', name: 'Arizona State University' });
  const copies = setLinks(dissertationCopies).map((l) => l.url);
  const u = thesisJsonLd(SITE, rec, copies) as Record<string, unknown>;
  assert.deepEqual(u.sameAs, copies);
  assert.equal(u.abstract, data.abstract.join('\n\n'));
});

test('Writing: published items only, with derived dates and set URLs', () => {
  const groups = [
    { group: 'Under review', items: [{ title: 'Pending', outlet: 'J', date: 'under review', note: null, isBook: false, url: null, status: 'Under review' }] },
    { group: 'G', items: [
      { title: 'A', outlet: 'O', date: 'July 2026', note: null, isBook: false, url: 'https://o.example/a', when: { text: '2026.07', iso: '2026-07' } },
      { title: 'B', outlet: 'P', date: 'June 2020', note: null, isBook: false, url: null, when: { text: '2020.06', iso: '2020-06' } },
    ] },
  ];
  const list = writingJsonLd(SITE, 'Sinmyung Park', groups) as { itemListElement: { position: number; item: Record<string, unknown> }[] };
  assert.deepEqual(list.itemListElement.map((x) => x.item.headline), ['A', 'B']);
  assert.equal(list.itemListElement[0].item.url, 'https://o.example/a');
  assert.ok(!('url' in list.itemListElement[1].item));
  assert.equal(list.itemListElement[1].item.datePublished, '2020-06');
  assert.deepEqual(list.itemListElement.map((x) => x.position), [1, 2]);
});

test('DOI: cited, tagged and in JSON-LD only when set', () => {
  const doi = '10.5281/zenodo.24642969';
  const withDoi = { ...rec, doi };
  assert.ok(apa(withDoi).text.endsWith(`https://doi.org/${doi}`));
  assert.ok(!apa(withDoi).text.includes(rec.pageUrl));
  assert.ok(chicago(withDoi).text.endsWith(`https://doi.org/${doi}.`));
  assert.ok(harvard(withDoi).text.endsWith(`Available at: https://doi.org/${doi}.`));
  assert.match(bibtex(withDoi).text, new RegExp(`doi += \\{${doi.replace(/\./g, '\\.')}\\}`));
  assert.equal(scholarMeta(withDoi).find((m) => m.name === 'citation_doi')?.content, doi);
  const t = thesisJsonLd(SITE, withDoi, []) as Record<string, unknown>;
  assert.deepEqual(t.identifier, { '@type': 'PropertyValue', propertyID: 'DOI', value: doi, url: `https://doi.org/${doi}` });
  assert.ok(!('identifier' in (thesisJsonLd(SITE, rec, []) as Record<string, unknown>)));
  assert.ok(!scholarMeta(rec).some((m) => m.name === 'citation_doi'));
  assert.ok(apa(rec).text.endsWith(rec.pageUrl));
});

test('Person: worksFor carries the employer website only when set', () => {
  const base = { name: 'A B', jobTitle: 'Head of Programme', org: 'Example Institute', schools: [], knowsAbout: KNOWS_ABOUT, sameAs: [] };
  const [, withUrl] = homeJsonLd(SITE, { ...base, orgUrl: 'https://example.org/' }) as Record<string, any>[];
  assert.deepEqual(withUrl.worksFor, { '@type': 'Organization', name: 'Example Institute', url: 'https://example.org/' });
  const [, without] = homeJsonLd(SITE, base) as Record<string, any>[];
  assert.deepEqual(without.worksFor, { '@type': 'Organization', name: 'Example Institute' });
});

test('a post in JSON-LD: author, date, language, image and series', () => {
  const post = { url: `${SITE}/writing/a/`, title: 'A', summary: 'S, part 2. About a.', date: '2026-12-15', lang: 'en' as const };
  const j = postJsonLd(SITE, 'Sinmyung Park', { ...post, image: `${SITE}/posts/a/share-0a1b2c3d.jpg`, series: { name: 'S', part: 2 } }) as Record<string, unknown>;
  assert.equal(j['@type'], 'BlogPosting');
  assert.equal(j.headline, 'A');
  assert.equal(j.datePublished, '2026-12-15');
  assert.equal(j.inLanguage, 'en-GB');
  assert.equal(j.url, post.url);
  assert.equal(j.image, `${SITE}/posts/a/share-0a1b2c3d.jpg`);
  assert.deepEqual(j.author, { '@type': 'Person', '@id': `${SITE}/#person`, name: 'Sinmyung Park', url: `${SITE}/` });
  assert.deepEqual(j.isPartOf, { '@type': 'CreativeWorkSeries', name: 'S' });
  assert.equal(j.position, 2);
  const plain = postJsonLd(SITE, 'Sinmyung Park', { ...post, lang: 'ko' }) as Record<string, unknown>;
  assert.equal(plain.inLanguage, 'ko');
  for (const k of ['image', 'isPartOf', 'position']) assert.ok(!(k in plain), k);
});
