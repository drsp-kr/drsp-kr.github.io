/*
  The text rules of the pre-publish check (scripts/check.mjs), shared by the
  scans of the built site (check-dist.mjs), the repository's files and its
  history (check-repo.mjs). Tested in check-rules.test.mjs.

  Two kinds of rule:
    - private values, read at run time and never stored in this repository:
      from the private CV source (scripts/privacy_source.py: CONTACT_LINES of
      cv_data.py) the phone number in any spacing and its country code, the
      contact line and the town (allowed only where the caller says a cv.json
      place or org puts it); the computer account name and the vault's folder
      names; and every term of the git-ignored local list
      site.private-terms.json (see site.private-terms.example.json). Nothing
      can allow these, and they are always masked.
    - generic patterns: phone-like strings, statements of residence, family
      details, absolute local paths, and the flag-gated words of
      scripts/cv_privacy.py (an error only when the site.privacy.json flag is
      false). In test and fixture files only, a line carrying the pragma
      "privacy-check: allow" allows these on that line; the caller decides
      where the pragma counts and lists every use.

  Every excerpt printed is masked (mask(), sanitize(), excerpt()).
*/

export const PRAGMA = 'privacy-check: allow';

/** Human names of the rules, for the report. Neutral on purpose: the repository is public. */
export const RULES = {
  phone: 'the private phone number (or its country code)',
  'contact-line': 'the private contact line',
  town: 'the private place name outside a cv.json workplace place or org',
  'account-name': 'the computer account name',
  'host-name': 'the computer name',
  'vault-name': 'a folder name of the private notes',
  email: 'the private email address',
  'private-term': 'a private term from the local list',
  'phone-like': 'a phone-like number',
  residence: 'a statement of residence',
  'local-path': 'an absolute local path',
  family: 'a family detail',
};
/** Rules no pragma and no context can allow. */
export const PRIVATE_RULES = new Set(['phone', 'contact-line', 'town', 'account-name', 'host-name', 'vault-name', 'email', 'private-term']);
/** Generic rules an approved document is exempt from (its text is published as the author decided). */
export const GENERIC_RULES = new Set(['phone-like', 'residence', 'family']);
/** Value kinds an approved document must acknowledge one by one before they are allowed in it. */
export const VALUE_KINDS = { phone: 'phone', 'contact-line': 'contact-line', town: 'town', email: 'email', 'local-path': 'local-path', 'account-name': 'account-name', 'host-name': 'host-name', 'vault-name': 'vault-name', 'private-term': 'private-terms' };

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SEP = '[\\s().\\-–—/·_,]*';
const digitsRe = (digits) => digits.split('').join(SEP);
const GENERIC_ACCOUNTS = new Set(['runner', 'root', 'user', 'ubuntu', 'admin', 'build', 'node']);
/** Between the words of a private term: any run of spaces and punctuation. */
const WORD_GAP = "[\\s.,;:!?/_()\\[\\]'\"’‘“”–—-]+";

/**
  Compile one entry of site.private-terms.json. `group` is the 1-based
  position of its group in the file: the group's name is never printed (it
  may say what kind of fact the list protects). Throws naming the group
  number and entry number, never the term, when it does not compile.
*/
export function compileTerm(group, entry, i) {
  const src = (s) => s.replace(/ +(?![?*+{])/g, WORD_GAP); // a literal space, not one a quantifier follows
  const flags = entry.caseSensitive ? 'g' : 'gi';
  try {
    return {
      rule: 'private-term',
      category: group,
      re: new RegExp(src(entry.pattern), flags),
      requires: entry.requires ? new RegExp(src(entry.requires), entry.caseSensitive ? '' : 'i') : null,
      allowed: (entry.allowedContext ?? []).map((a) => new RegExp(src(a), 'gi')),
      scope: entry.scope ?? 'unit',
      label: `${RULES['private-term']} (category ${group})`,
    };
  } catch {
    throw new Error(`site.private-terms.json: entry ${i + 1} of category ${group} is not a valid regular expression`);
  }
}

export function compileTerms(terms) {
  const out = [];
  Object.values(terms?.categories ?? {}).forEach((list, g) => list.forEach((e, i) => out.push(compileTerm(g + 1, e, i))));
  return out;
}

/**
  The context every scan needs. priv: the private values ({contactLine,
  location, town, phone, nationality}) or null when the private source is not
  available; terms: the parsed local list or null; flags: site.privacy.json;
  flagRules: from privacy_source.py patterns; account: the computer account
  name; vaultNames: folder names.
*/
export function makeContext({ priv = null, terms = null, flags, flagRules = [], account = '', host = '', vaultNames = [], owner: ownerName = '', siteHost = '' }) {
  const c = { priv, flags, flagRules, account, vaultNames, privateRes: [], patternRes: [], termRes: compileTerms(terms), email: '' };
  const add = (list, rule, re, opts = {}) => list.push({ rule, re, ...opts });

  if (priv) {
    const digits = priv.phone.replace(/\D/g, '');
    const plus = priv.phone.trim().startsWith('+');
    const code = plus ? priv.phone.trim().slice(1).split(/[\s().-]/)[0] : '';
    const national = code && digits.startsWith(code) ? digits.slice(code.length) : digits.replace(/^0/, '');
    for (const target of new Set([digits, `0${national}`, national])) {
      if (target.length >= 7) add(c.privateRes, 'phone', new RegExp(digitsRe(target), 'g'));
    }
    if (code) add(c.privateRes, 'phone', new RegExp(`\\+\\s*${esc(code)}(?!\\d)`, 'g'));
    const line = priv.contactLine.trim().split(/\s+/).map(esc).join('\\s+');
    add(c.privateRes, 'contact-line', new RegExp(line, 'g'));
    // letters on either side only: an underscore, a digit or a case change is a boundary (IMG_town_01, town2024)
    add(c.privateRes, 'town', new RegExp(`(?<!\\p{L})${esc(priv.town)}(?!\\p{L})`, 'giu'), { town: true });
    c.email = (priv.contactLine.split('·').map((s) => s.trim()).find((s) => s.includes('@')) ?? '').toLowerCase();
    if (c.email) add(c.privateRes, 'email', new RegExp(esc(c.email), 'gi'), { approvedOnly: true });
  }
  if (account && account.length >= 5 && !GENERIC_ACCOUNTS.has(account.toLowerCase())) {
    /* the site's own public address may contain the account name (a personal domain in the
       owner's name): that one host is not a leak; every other use still is (paths, emails, hosts) */
    const at = siteHost.toLowerCase().indexOf(account.toLowerCase());
    const before = at > 0 ? siteHost.slice(0, at) : '';
    const after = at >= 0 ? siteHost.slice(at + account.length) : '';
    const notSite = at < 0 ? '' : `${before ? `(?<!${esc(before)})` : ''}`;
    const notSiteAfter = at < 0 || !after ? '' : `(?!${esc(after)}(?![\\w.-]))`;
    add(c.privateRes, 'account-name', new RegExp(`${notSite}${esc(account)}${notSiteAfter}`, 'gi'), { account: true });
  }
  const hostName = String(host).replace(/\.(?:local|lan|home)$/i, '');
  if (hostName.length >= 5 && !GENERIC_ACCOUNTS.has(hostName.toLowerCase())) add(c.privateRes, 'host-name', new RegExp(esc(hostName), 'gi'));
  for (const name of vaultNames) add(c.privateRes, 'vault-name', new RegExp(esc(name), 'g'));

  // statements of residence (each regular expression below is one form; each is tested in check-rules.test.mjs)
  const owner = ownerNames(ownerName);
  const NUM = '(?:(?:a|an|one|two|three|four|five|six|\\d+|young|grown|adult|little|small|twin)\\s+)';
  const KIDS = '(?:daughters?|sons?|children|kids|grandchildren|boys|girls)';
  // the based / living / residing family anywhere, except after a collective or non-person subject
  // or an organisation-like name and a comma, and before a concept (part, law, evidence...)
  // a person between the collective word or the organisation and the verb cancels the exemption
  const PERSON = new RegExp(`\\b(?:I|[Ww]e|[Hh]e|[Ss]he|[Tt]hey${owner ? `|${owner}` : ''})\\b|\\b(?:Dr|Prof|Professor|Mr|Mrs|Ms|Mx|Rev)\\.?\\s+\\p{Lu}`, 'u');
  const collective = (before) => {
    const m = before.match(COLLECTIVE);
    return Boolean(m) && !PERSON.test(m[1]);
  };
  const orgComma = (before) => {
    if (!ORG_COMMA.test(before)) return false;
    const sentence = before.slice(Math.max(before.lastIndexOf('. '), before.lastIndexOf('! '), before.lastIndexOf('? '), before.lastIndexOf('\n')) + 1);
    return !PERSON.test(sentence) && !/\b(?:Dr|Prof|Professor|Mr|Mrs|Ms|Mx|Rev)\.?\s+\p{Lu}/u.test(before);
  };
  // a non-person noun right before the verb; set off by a comma ("…at the X Institute, based in") it is an
  // apposition, which counts only when no person is the subject of the sentence
  const nonPerson = (before) => NON_PERSON.test(before) && (!/,\s*$/.test(before) || orgComma(before) || !PERSON.test(before.slice(Math.max(before.lastIndexOf('. '), before.lastIndexOf('\n')) + 1)));
  add(c.patternRes, 'residence', /\b(?:based|living|residing|resides|settled|staying)\s+in\b/gi, { notAfter: [collective, nonPerson, orgComma], notBefore: CONCEPT_AFTER });
  // the verb live only after a pronoun or a capitalised name (code comments use it for where a thing is kept)
  add(c.patternRes, 'residence', /(?<=(?:\b(?:I|[Ww]e|[Hh]e|[Ss]he|[Tt]hey|[Yy]ou)|(?<!^|[.!?]\s|\n)\b\p{Lu}\p{Ll}+|\b(?:who|currently|now|still|also))\s+(?:(?:now|currently|still|also|then|later|once)\s+)?)(?:live|lives|lived|reside|reside[sd])\s+in\b/gu, { notAfter: [collective] });
  // the perfect forms of the verb (has, have, had, a contracted have)
  add(c.patternRes, 'residence', /\b(?:has|have|had|['’]ve|['’]d)\s+(?:(?:also|always|since|now|long|previously|already|once|never)\s+)?(?:lived|resided|stayed|settled)\s+in\b/gi, { notAfter: [collective, nonPerson] });
  // a bio line, bullet or sentence that starts with the verb (no subject)
  add(c.patternRes, 'residence', /(?:^|\n|[.!?]\s+)[ \t]*(?:[-•>]\s*)?(?:Lives|Lived|Resides|Resided|Stays|Stayed|Settled)\s+in\b/g);
  // the verb stay after a personal pronoun
  add(c.patternRes, 'residence', /\b(?:I|[Ww]e|[Hh]e|[Ss]he|[Tt]hey)\s+(?:(?:now|currently|still|also|usually|mostly)\s+)?(?:stay|stays|stayed)\s+in\b/g, { notAfter: [collective] });
  // moved or relocated to a place; has been in a place since or for
  add(c.patternRes, 'residence', new RegExp(`\\b(?:I|[Ww]e|[Hh]e|[Ss]he|[Tt]hey${owner ? `|${owner}` : ''})\\s+(?:have\\s+|has\\s+|had\\s+)?(?:recently\\s+|just\\s+)?(?:relocated|moved)\\s+(?:back\\s+)?to\\s+\\p{Lu}`, 'gu'));
  add(c.patternRes, 'residence', new RegExp(`\\b(?:I|[Ww]e|[Hh]e|[Ss]he|[Tt]hey${owner ? `|${owner}` : ''})(?:\\s+(?:have|has|had)|['’]ve)\\s+been\\s+(?:living\\s+|based\\s+)?in\\s+\\p{Lu}[\\p{L}'’-]*(?:\\s+\\p{Lu}[\\p{L}'’-]*)*,?\\s+(?:since|for)\\b`, 'gu'));
  // a hand-written label: "Home:" or "Location:" and a capitalised place (the key-facts cell is a marked cv.json field)
  add(c.patternRes, 'residence', /(?:^|\n|[.;]\s+)[ \t]*(?:[-•>]\s*)?(?:Home|Location|Residence|Lives|Based)\s*:\s*\p{Lu}/gu);
  // a title (Dr, Prof, Mr...) and a capitalised name before the verb
  add(c.patternRes, 'residence', /\b(?:Dr|Mr|Mrs|Ms|Mx|Prof|Professor|Rev)\.?\s+(?:\p{Lu}[\p{L}'’-]*\s+){1,3}(?:(?:now|currently|still|also)\s+)?(?:lives|lived|resides|resided|stays|stayed|is\s+based|was\s+based|has\s+lived|moved\s+to)\b/gu);
  // the site owner's name (from cv.json), in a third-person bio
  if (owner) add(c.patternRes, 'residence', new RegExp(`\\b(?:${owner})\\s+(?:(?:now|currently|still|also|then|later)\\s+)?(?:lives|lived|resides|resided|stays|stayed|is\\s+based|was\\s+based|has\\s+lived|had\\s+lived|moved\\s+to|relocated\\s+to|settled\\s+in)\\b`, 'g'));
  add(c.patternRes, 'residence', /\bresident\s+(?:of|in)\b|\bhome\s+address\b|\b(?:my|our|his|her|their)\s+home\s+(?:is\s+)?(?:in|at)\b|\bhome\s+is\s+in\b|\bwhere\s+(?:I|we|he|she|they)\s+(?:now\s+|currently\s+|still\s+)?(?:live|lives|lived|reside|resides|stay|stays)\b|\b(?:I|we|he|she|they)\s+(?:have\s+|had\s+)?moved\s+(?:to|back\s+to)\s+\p{Lu}/giu);
  // a capitalised place joined to the word based, said of a person (a role noun after it, or a pronoun and be before it)
  add(c.patternRes, 'residence', /\b\p{Lu}[\p{L}]+[- ]based\s+(?:[\p{Ll}-]+\s+){0,2}(?:researcher|consultant|practitioner|academic|scholar|writer|expert|professional|specialist|lecturer|teacher|doctor|lawyer|journalist|activist|advocate|manager|officer|director|analyst|author|student|freelancer)s?\b|\b(?:I\s+am|I'm|[Hh]e\s+is|[Ss]he\s+is|[Ww]e\s+are|currently|now)\s+\p{Lu}[\p{L}]+-based\b/gu, { notWord: BASED_CONCEPTS });
  add(c.patternRes, 'local-path', /\bfile:\/\/\/(?:Users|home)\/[^\s/"'<>`)]+|(?<![\w.~$:/-])\/(?:Users|home)\/[^\s/"'<>`)]+|\b[A-Za-z]:\\+(?:Users|Documents and Settings)\\+[^\s\\"'<>`]+/g);
  // family details
  add(c.patternRes, 'family', /\b(?:my|our)\s+(?:[\w’'-]+\s+){0,2}(?:wife|spouse|husband|daughters?|sons?|children|child|kids|family|girls|boys|baby|twins|grandchildren)\b/gi);
  add(c.patternRes, 'family', new RegExp(`\\b(?:I|we)(?:\\s+(?:also\\s+)?(?:have|had|raise|raised|am\\s+raising|are\\s+raising)|['’]ve(?:\\s+got)?)\\s+(?:[\\w-]+\\s+){0,3}${KIDS}\\b`, 'gi'));
  add(c.patternRes, 'family', /\b(?:father|mother|parent|dad|mum|mom|daddy|mummy|mommy)\s+of\s+(?:two|three|four|five|six|\d+|one|twins|triplets|an?\s+(?:son|daughter|child|boy|girl))\b|\bwith\s+(?:the|my|our|his|her)\s+family\b|\bfamily\s+of\s+(?:three|four|five|six|seven|eight|[3-9])\b/gi);
  add(c.patternRes, 'family', new RegExp(`\\bmarried\\s*,?\\s+(?:with|and\\s+(?:has|have))\\s+${NUM}*${KIDS}\\b`, 'gi'));
  add(c.patternRes, 'family', new RegExp(`\\b(?:his|her)\\s+(?:wife|husband|spouse)\\s+and\\s+(?:(?:their|his|her)\\s+)?${NUM}*${KIDS}\\b`, 'gi'));
  // he, she or the owner with has or had and a number or article before the noun
  add(c.patternRes, 'family', new RegExp(`\\b(?:[Hh]e|[Ss]he${owner ? `|${owner}` : ''})\\b[^.!?\\n]{0,60}?\\b(?:has|had)\\s+${NUM}{1,3}${KIDS}\\b`, 'g'));
  for (const r of flagRules) {
    if (flags && flags[r.flag] === false) {
      add(c.patternRes, `flag:${r.flag}`, new RegExp(r.pattern, r.ignoreCase ? 'gi' : 'g'), { label: `${r.label} (site.privacy.json ${r.flag} is false)` });
    }
  }
  return c;
}

/** The owner's name and its parts of 3 letters or more, as one alternation (case-sensitive), or ''. */
function ownerNames(name) {
  const full = String(name ?? '').trim();
  if (!full) return '';
  const parts = new Set([full, ...full.split(/\s+/).filter((p) => p.length >= 3)]);
  return [...parts].sort((x, y) => y.length - x.length).map(esc).join('|');
}

/** A subject that is not a person, right before the verb (with its auxiliaries): "the programme is based in". */
const NON_PERSON = /\b(?:programmes?|programs?|projects?|organi[sz]ations?|offices?|teams?|research|study|studies|it|which|that|this|these|units?|centres?|centers?|initiatives?|compan(?:y|ies)|firms?|charit(?:y|ies)|trusts?|foundations?|institutes?|networks?|secretariat|headquarters|clinics?|hospitals?|schools?|universit(?:y|ies)|lab|laborator(?:y|ies)|departments?|groups?|services?|platforms?|servers?|site|data|code|files?|work|activities|operations|staff|branch(?:es)?|agenc(?:y|ies)|NGOs?|partnerships?|analysis|evaluation|survey|scheme|fund|mission|embassy|ministry)\b(?:\s+(?:is|are|was|were|will\s+be|has\s+been|have\s+been|had\s+been|remains?|remained|currently|now|also|still|mainly|largely|primarily|principally|mostly|itself|themselves))*,?\s*$/i;
/** An organisation-like name and a comma right before the verb: a name ending in an organisation word, or an acronym. */
const ORG_COMMA = /(?:\b(?:\p{Lu}[\p{L}&'’.-]*\s+){0,5}(?:Trust|Foundation|Institute|University|College|Ltd|Inc|LLC|Association|Society|Council|Ministry|Agency|Centre|Center|Network|Group|Bank|Fund|Initiative|Alliance|Coalition|Commission|Organi[sz]ation|Project|Programme|Company|Office|Hospital|Clinic|School|Union|Federation|Authority|Board|Partnership|Consortium|Secretariat)|\b\p{Lu}{2,}[\p{Lu}\d&-]*)\s*,\s*$/u;
/** What follows the verb and its preposition when it is a concept, not a place. */
const CONCEPT_AFTER = /^\s+(?:(?:large|small|great|no)\s+)?(?:part|whole|law|evidence|fact|facts|theory|science|principles?|practice|reality|history|tradition|research|data|experience|faith|culture|truth|logic|reason|policy|rights|poverty|fear|hope|harmony|denial|isolation|the\s+(?:law|evidence|data|belief|idea|notion|principles?|tradition|theory|fact|past|present|moment))\b/i;

/** Subjects after which a residence verb is not a statement about the site's owner. */
const COLLECTIVE = /\b(?:persons|people|children|communities|families|women|men|girls|boys|refugees|households|populations?|those|others|youth|individuals|survivors|residents|farmers|workers|learners|students|pupils|participants|respondents|organi[sz]ations|NGOs?|partners|agencies|institutions|minorities|millions|thousands|PWDs?)\b([^.!?;:\n]{0,40})$/i;
const BASED_CONCEPTS = /^(?:Community|Rights|Evidence|Human|Home|Web|Cloud|Faith|Gender|Disability|Results|Market|Area|Field|School|Family|Facility|Hospital|Institution|Paper|Computer|Desk|Risk|Needs|Strengths|Asset|Values|Science|Research|Policy|Problem|Project|Programme|Performance|Competency|Skills|Inquiry|Arts|Land|Camp|Village|Clinic|Centre|Center|Team|Group|Office|Region|District|Country|Gene|Plant|Water|Text|Data|Model|Theory|Game|Play|Task|Case|Practice|Trauma|Love|Gift)$/;

/** Phone-like strings in text: [{index, length}]. Years, ranges, page numbers and all-same-digit fakes are not phones. */
export function phoneLike(text) {
  const out = [];
  const res = [
    /(?<![\w+])\+\s?\d{1,3}(?:[\s().-]*\d){7,}/g, // not U+0152-0153 (unicode-range)
    /(?<![\d.,/:\w-])0\d{2,4}[\s.-]?\d{3}[\s.-]?\d{3,4}(?![\d.,/-]?\d)/g,
    /(?<![\d.,/:\w-])\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\d-])/g,
  ];
  for (const re of res) {
    for (const m of text.matchAll(re)) {
      const s = m[0];
      const digits = s.replace(/\D/g, '');
      if (digits.length < 8 || digits.length > 15) continue;
      if (/^(\d)\1+$/.test(digits)) continue; // +000 000 000 000: an obvious fake
      const groups = s.split(/\D+/).filter(Boolean);
      if (groups.slice(1).every((g) => /^(19|20)\d\d$/.test(g))) continue; // +3 (2019–2021)
      if (out.some((o) => m.index < o.index + o.length && o.index < m.index + s.length)) continue;
      out.push({ index: m.index, length: s.length });
    }
  }
  return out;
}

const lineStart = (text, index) => text.lastIndexOf('\n', index - 1) + 1;
const lineOf = (text, index) => {
  const end = text.indexOf('\n', index);
  return text.slice(lineStart(text, index), end < 0 ? text.length : end);
};
const sentenceOf = (text, index) => {
  const before = text.slice(0, index);
  const a = Math.max(before.lastIndexOf('. '), before.lastIndexOf('! '), before.lastIndexOf('? '), before.lastIndexOf('\n')) + 1;
  const rest = text.slice(index).search(/[.!?](?:\s|$)|\n/);
  return text.slice(a, rest < 0 ? text.length : index + rest + 1);
};

function exemptAccount(text, index, length, c) {
  const before = text.slice(Math.max(0, index - 16), index).toLowerCase();
  if (before.endsWith('linkedin.com/in/')) return true;
  if (c.email) {
    const from = Math.max(0, index - c.email.length);
    if (text.slice(from, index + length + c.email.length).toLowerCase().includes(c.email)) return true;
  }
  return false;
}

/**
  Findings in one unit of text (a paragraph, an HTML block, an attribute):
  [{rule, label, index, length, line?}].
  opts.allowTown: [start, end] ranges where the town is allowed;
  opts.scopeText: the whole entry or section, for terms scoped "entry";
  opts.pragma: honour the allow pragma (test and fixture files only);
  opts.onPragma(rule, index): told of each finding the pragma allowed;
  opts.flagRules === false: skip the flag-gated rules (tooling, fonts);
  opts.generic === false: skip the generic patterns (fonts);
  opts.approved: {acknowledged: Set} for an approved document: generic
    patterns and flags skipped, private values kept unless acknowledged,
    and the email address checked too.
*/
export function scanText(text, c, opts = {}) {
  const out = [];
  const approved = opts.approved;
  const push = (rule, index, length, label) => {
    if (approved) {
      if (GENERIC_RULES.has(rule) || rule.startsWith('flag:')) return;
      if (VALUE_KINDS[rule] && approved.acknowledged?.has(VALUE_KINDS[rule])) return;
    }
    if (!PRIVATE_RULES.has(rule) && opts.pragma && lineOf(text, index).includes(PRAGMA)) {
      opts.onPragma?.(rule, index);
      return;
    }
    if (opts.flagRules === false && rule.startsWith('flag:')) return;
    if (opts.generic === false && !PRIVATE_RULES.has(rule) && rule !== 'local-path') return;
    out.push({ rule, label: label ?? RULES[rule] ?? rule, index, length });
  };
  for (const r of c.privateRes) {
    if (r.approvedOnly && !approved) continue;
    for (const m of text.matchAll(r.re)) {
      if (r.town && (opts.allowTown ?? []).some(([a, b]) => m.index >= a && m.index + m[0].length <= b)) continue;
      if (r.account && exemptAccount(text, m.index, m[0].length, c)) continue;
      push(r.rule, m.index, m[0].length);
    }
  }
  for (const t of c.termRes) {
    const allowedRanges = t.allowed.flatMap((a) => [...text.matchAll(a)].map((m) => [m.index, m.index + m[0].length]));
    for (const m of text.matchAll(t.re)) {
      if (!m[0]) continue;
      if (allowedRanges.some(([a, b]) => m.index >= a && m.index + m[0].length <= b)) continue;
      if (t.requires) {
        const scope = t.scope === 'sentence' ? sentenceOf(text, m.index) : t.scope === 'entry' ? (opts.scopeText ?? text) : text;
        if (!t.requires.test(scope)) continue;
      }
      push('private-term', m.index, m[0].length, t.label);
    }
  }
  // one finding per place: the phone's several digit forms overlap, keep the union
  out.sort((a, b) => a.index - b.index || b.length - a.length);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const [p, q] = [out[i - 1], out[i]];
    if (p.rule === q.rule && q.index < p.index + p.length) {
      if (q.index + q.length > p.index + p.length) p.length = q.index + q.length - p.index;
      out.splice(i, 1);
    }
  }
  for (const p of phoneLike(text)) {
    const over = out.find((o) => o.rule === 'phone' && o.index < p.index + p.length && p.index < o.index + o.length);
    if (over) {
      // the real number: report it once, over the whole phone-like run, so all of it is masked
      const end = Math.max(over.index + over.length, p.index + p.length);
      over.index = Math.min(over.index, p.index);
      over.length = end - over.index;
      continue;
    }
    push('phone-like', p.index, p.length);
  }
  for (const r of c.patternRes) {
    if (r.needs && !r.needs.test(text)) continue;
    for (const m of text.matchAll(r.re)) {
      const before = text.slice(Math.max(0, m.index - 80), m.index);
      if (r.notAfter && [].concat(r.notAfter).some((x) => (typeof x === 'function' ? x(before) : x.test(before)))) continue;
      if (r.notBefore && r.notBefore.test(text.slice(m.index + m[0].length, m.index + m[0].length + 40))) continue;
      if (r.notWord && r.notWord.test((m[0].match(/(\p{Lu}[\p{L}]+)[- ]based/u) ?? [])[1] ?? '')) continue;
      const skip = m[0].length - m[0].trimStart().length;
      push(r.rule, m.index + skip, m[0].length - skip, r.label);
    }
  }
  return out;
}

/* ---------- a second look: decoded text ---------- */

const ZERO_WIDTH = /[​-‏⁠-⁤﻿­]/g;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', middot: '·', plus: '+', lpar: '(', rpar: ')', period: '.', comma: ',', hyphen: '-', dash: '‐', sol: '/', num: '#', commat: '@', shy: '\u00AD', zwj: '\u200D', zwnj: '\u200C', lrm: '\u200E', rlm: '\u200F', zerowidthspace: '\u200B', nobreak: '\u2060', invisibletimes: '\u2062', invisiblecomma: '\u2063', it: '\u2062', ic: '\u2063', af: '\u2061', applyfunction: '\u2061', ensp: ' ', emsp: ' ', thinsp: ' ', hairsp: ' ', puncsp: ' ', numsp: ' ', negativeverythinspace: '\u200B', negativethinspace: '\u200B', negativemediumspace: '\u200B', negativethickspace: '\u200B' };

/**
  Text as a reader sees it: NFKC (full-width digits), no zero-width
  characters, no escaping backslash before punctuation. markup === true (a
  markup file): each tag is replaced by its quoted attribute values, then
  entities and %xx are decoded; markup === 'attr' (one attribute value of a
  built page, entities already decoded by the parser): entities and %xx.
*/
export function decodeText(text, markup = false) {
  // also as written inside a string or a regular expression: "a\\.b" reads "a.b"
  let s = text.normalize('NFKC').replace(ZERO_WIDTH, '').replace(/\\+(?=[.\-/()[\]@+])/g, '');
  if (markup) {
    if (markup !== 'attr') {
      s = s.replace(/<!--|-->/g, ' ').replace(/<[^>]*>/g, (tag) => {
        const values = [...tag.matchAll(/=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)].map((m) => m[1] ?? m[2] ?? m[3]);
        return values.length ? ` ${values.join(' ')} ` : '';
      });
    }
    s = s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));?/gi, (all, d, h, n) => {
      if (d) return String.fromCodePoint(Number(d));
      if (h) return String.fromCodePoint(parseInt(h, 16));
      return ENTITIES[n.toLowerCase()] ?? all;
    });
    // twice: a double encoding (%252B is %2B is +)
    for (let pass = 0; pass < 2; pass += 1) {
      s = s.replace(/(?:%[0-9a-f]{2})+/gi, (all) => {
        try {
          return decodeURIComponent(all);
        } catch {
          return all;
        }
      });
    }
    s = s.normalize('NFKC').replace(ZERO_WIDTH, '');
  }
  return s;
}

const DECODED_RULES = new Set(['phone', 'contact-line', 'town', 'account-name', 'host-name', 'vault-name', 'private-term', 'phone-like', 'local-path', 'email']);
/** Rules looked for again in the split forms (words joined by _, digits or case changes). */
const SPLIT_RULES = new Set(['town', 'private-term', 'vault-name']);

/**
  Words joined by an underscore, a digit or (camel) a lower-to-upper case
  change, pulled apart with spaces: {text, pos} where pos[i] is where
  character i of the input went (pos[length] the end).
*/
export function splitJoined(text, camel) {
  let out = '';
  const pos = new Array(text.length + 1);
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const prev = text[i - 1] ?? '';
    const letter = (x) => /\p{L}/u.test(x);
    const digit = (x) => /\p{N}/u.test(x);
    if ((letter(prev) && digit(ch)) || (digit(prev) && letter(ch)) || (camel && /\p{Ll}/u.test(prev) && /\p{Lu}/u.test(ch))) out += ' ';
    pos[i] = out.length;
    out += ch === '_' ? ' ' : ch;
  }
  pos[text.length] = out.length;
  return { text: out, pos };
}

/** The text without the characters at `drop`: {text, pos} as splitJoined gives. */
function dropChars(text, drop) {
  let out = '';
  const pos = new Array(text.length + 1);
  for (let i = 0; i < text.length; i += 1) {
    pos[i] = out.length;
    if (!drop.has(i)) out += text[i];
  }
  pos[text.length] = out.length;
  return { text: out, pos };
}

/** A word broken at a line end ("Fake-" then "ville" on the next line, as PDF text comes out): the hyphen and line break removed. */
export function joinHyphenated(text) {
  const drop = new Set();
  for (const m of text.matchAll(/(?<=\p{L})[-\u00AD‐](?:\r?\n)[ \t]*(?=\p{L})/gu)) for (let i = 0; i < m[0].length; i += 1) drop.add(m.index + i);
  return dropChars(text, drop);
}

/** A kerning gap inside a capitalised word ("Fake ville"): the single space between a capitalised word and a lower-case fragment removed. */
export function joinKerning(text) {
  const drop = new Set();
  for (const m of text.matchAll(/\p{Lu}\p{Ll}*( )(?=\p{Ll}+)/gu)) drop.add(m.index + m[0].length - 1);
  return dropChars(text, drop);
}

/** The forms a value can hide in: joined words pulled apart, a line-end hyphen joined, a kerning gap closed. */
const FORMS = [(t) => splitJoined(t, false), (t) => splitJoined(t, true), joinHyphenated, joinKerning];

/**
  scanText on the text, then on its decoded form, then on the decoded form
  with joined words pulled apart (underscores and digits; and case changes):
  for each rule, the form that shows the most (more findings, or a longer
  one) is reported, with that form as the excerpt source (`decoded`), so an
  excerpt is masked as a reader would see the text.
*/
export function scanBoth(text, c, opts = {}, markup = false) {
  const raw = scanText(text, c, opts).map((f) => ({ ...f, source: text }));
  const decoded = decodeText(text, markup);
  const baseAllow = decoded === text ? (opts.allowTown ?? []) : (opts.decodedAllowTown ?? []);
  const forms = [];
  if (decoded !== text) forms.push({ text: decoded, allow: baseAllow, rules: DECODED_RULES });
  for (const form of FORMS) {
    const sp = form(decoded);
    if (sp.text !== decoded && !forms.some((f) => f.text === sp.text)) forms.push({ text: sp.text, allow: baseAllow.map(([a, b]) => [sp.pos[a], sp.pos[b]]), rules: SPLIT_RULES });
  }
  if (!forms.length) return raw;
  const found = forms.map((f) => ({ ...f, list: scanText(f.text, c, { ...opts, allowTown: f.allow, decodedAllowTown: undefined, onPragma: undefined }).filter((x) => f.rules.has(x.rule)) }));
  const stat = (list, rule) => list.filter((f) => f.rule === rule).reduce((m, f) => [m[0] + 1, Math.max(m[1], f.length)], [0, 0]);
  const out = [];
  const rules = new Set([...raw.map((f) => f.rule), ...found.flatMap((f) => f.list.map((x) => x.rule))]);
  for (const rule of rules) {
    let best = null;
    let [n, len] = stat(raw, rule);
    for (const f of found) {
      const [dn, dlen] = stat(f.list, rule);
      if (dn > n || dlen > len) [best, n, len] = [f, dn, dlen];
    }
    if (best) out.push(...best.list.filter((x) => x.rule === rule).map((x) => ({ ...x, source: best.text, decoded: true })));
    else out.push(...raw.filter((x) => x.rule === rule));
  }
  return out.sort((a, b) => (a.source === b.source ? a.index - b.index : 0));
}

/* ---------- masking ---------- */

/** "F•••••••• [9 chars]": the first character, then dots. */
export function mask(value) {
  const s = String(value);
  return `${s.slice(0, 1)}${'•'.repeat(Math.min(Math.max(s.length - 1, 1), 12))} [${s.length} chars]`;
}

/** Ranges of text to mask: every finding, every phone-like run, and every private value even where a rule allows it. */
function maskRanges(text, c) {
  const hits = scanText(text, c, { approved: { acknowledged: new Set() } }).concat(scanText(text, c)).map((h) => [h.index, h.index + h.length]);
  for (const p of phoneLike(text)) hits.push([p.index, p.index + p.length]);
  for (const r of c.privateRes) for (const m of text.matchAll(r.re)) if (m[0]) hits.push([m.index, m.index + m[0].length]);
  for (const t of c.termRes) if (!t.requires) for (const m of text.matchAll(t.re)) if (m[0]) hits.push([m.index, m.index + m[0].length]);
  // joined, hyphen-broken and kerned forms: found in the transformed text, masked in this one
  for (const form of FORMS) {
    const sp = form(text);
    if (sp.text === text) continue;
    const back = (x) => {
      let lo = 0;
      let hi = text.length;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (sp.pos[mid] <= x) lo = mid;
        else hi = mid - 1;
      }
      return Math.min(lo, Math.max(text.length - 1, 0));
    };
    const res = [...c.privateRes.map((r) => r.re), ...c.termRes.filter((t) => !t.requires).map((t) => t.re)];
    for (const re of res) for (const m of sp.text.matchAll(re)) if (m[0]) hits.push([back(m.index), Math.max(back(m.index + m[0].length - 1) + 1, back(m.index) + 1)]);
  }
  hits.sort((x, y) => x[0] - y[0] || y[1] - x[1]);
  const merged = [];
  for (const h of hits) {
    const last = merged[merged.length - 1];
    if (last && h[0] < last[1]) last[1] = Math.max(last[1], h[1]);
    else merged.push([...h]);
  }
  return merged;
}

function render(text, a, b, ranges, mark) {
  let out = '';
  let i = a;
  for (const [x, y] of ranges) {
    if (y <= a || x >= b) continue;
    out += text.slice(i, x);
    const m = mask(text.slice(x, y));
    out += mark && x === mark[0] && y === mark[1] ? `«${m}»` : m;
    i = y;
  }
  return out + text.slice(i, b);
}

/** text with every private value and every pattern finding masked. */
export function sanitize(text, c) {
  const s = String(text ?? '');
  return render(s, 0, s.length, maskRanges(s, c));
}

/** A short one-line excerpt around a finding, with the finding and anything else private masked. */
export function excerpt(text, f, c, width = 40) {
  const ranges = maskRanges(text, c);
  let [x, y] = [f.index, f.index + f.length];
  let grew = true;
  while (grew) {
    grew = false;
    for (const [p, q] of ranges) {
      if (p < y && x < q && (p < x || q > y)) {
        [x, y] = [Math.min(x, p), Math.max(y, q)];
        grew = true;
      }
    }
  }
  const merged = ranges.filter(([p, q]) => q <= x || p >= y).concat([[x, y]]).sort((u, v) => u[0] - v[0]);
  let a = Math.max(0, x - width);
  let b = Math.min(text.length, y + width);
  for (const [p, q] of merged) {
    if (p < a && a < q) a = p; // never cut a masked value in two
    if (p < b && b < q) b = q;
  }
  const body = render(text, a, b, merged, [x, y]).replace(/\s+/g, ' ');
  return `${a > 0 ? '…' : ''}${body}${b < text.length ? '…' : ''}`;
}

/** A context with no private values: masks phone-like runs and paths in messages printed before the context exists. */
export const BARE = makeContext({ flags: {} });
