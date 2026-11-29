# DESIGN.md: Dossier x Rhythm

The rulebook for every page. Structure: **Dossier** (a labelled record: label column, hairline rules, typed tables). Visual language: **Rhythm** (two palettes that follow the system setting: light, a UN-style palette: white reading sections with UN-blue titles, a deep UN-blue bar, hero and footer, pale-blue inner bands; dark, the original grey page with near-black bands and a brass accent; wide-tracked Dosis capitals for short labels, Open Sans for reading). Approved reference: `mockups/12-rhythm-hybrid/`. Reference implementation: `src/pages/index.astro`.

## Files

| file | holds |
|---|---|
| `src/styles/tokens.css` | `@font-face`, every colour and font-family literal, tracking, duration and easing tokens, layout tokens, the `.dark` re-scoping block. The only file with literals. |
| `src/styles/base.css` | reset, body type, links, focus, skip link, `.wrap`, `.sec`, `.split`, `.indent`, `.entries`, `.tbl`, `.status`, `.btn`, `.note`, `.figs`, `.band`; shared motion |
| `src/styles/post.css` | long-form prose of a post (`.post`), imported by `src/pages/writing/[slug].astro` only |
| component `<style>` | styles used by one component only (bar, masthead and its entrance, key facts, figures band and count-up holder, contact, timeline) |
| `src/lib/texture.ts` | the hero's contour lines as SVG path data, generated at build time |
| `src/scripts/motion.ts` | the motion script and the in-page behaviour (see Motion); pure helpers tested in `motion.test.ts` |
| `src/lib/filter.ts` / `src/lib/caps.ts` | the /writing/ filter's helpers (slug, parse, serialise, count text) / the long-title threshold; tested in `filter.test.ts` |
| `src/lib/cv.ts` | typed helpers over `src/data/cv.json` (generated; never hand-edit) and the build-time checks |
| `src/data/home.ts` / `src/data/figures.ts` | hand-curated home selections / the programme figures on /practice/, each checked against `cv.json` at build time |

## Colour tokens

**Two palettes, following the visitor's system setting** (chosen by the client on 2026-11-29): light is a UN-style palette (a white page with grey text and UN-blue section titles, a deep UN-blue bar, home hero and footer, and pale-blue inner bands, so white is mixed through the page); dark is the site's original grey-and-brass palette. Not the cream-and-terracotta of generic generated sites. `tokens.css` declares light on `:root` (`color-scheme: light dark`) and dark in `@media (prefers-color-scheme: dark)`; `<meta name="color-scheme" content="light dark">` and two `<meta name="theme-color">` with `media` (each palette's `--dark`, read from `tokens.css` at build time: the first `--dark` is light's, the second dark's). The accent token is called `--brass` in both palettes. `html` carries the page ground as its background. Print has its own block (see Print). The accessibility check runs every page in both schemes.

| token | light (UN) | dark (original) | use |
|---|---|---|---|
| `--paper` | `#ffffff` | `#232323` | page ground |
| `--ink` | `#3a3a3a` | `#ececec` | text |
| `--ink-2` | `#666666` | `#ababab` | secondary text: dates, labels, cells, captions |
| `--heading` | `#156097` | `= --ink` | section titles (`.sec__title`); `= --on-dark` inside bands |
| `--rule` | `#e5e5e5` | `#363636` | hairlines between rows (decorative) |
| `--rule-strong` | `#156097` | `#8c8c8c` | the rule under a section title |
| `--link-underline` | `#8fb3d6` | `#6e6e6e` | resting underline (decorative) |
| `--foot-bg` | `#1d4a81` | `#111111` | footer band |
| `--dark` / `--dark-2` | `#1c4980` / `#2a5a93` | `#111111` / `#252525` | band ground; `theme-color` / masthead bottom rule |
| `--on-dark` / `--on-dark-2` | `#ffffff` / `#d3e1f0` | `#f2f2f2` / `#b0b0b0` | text / secondary text on bands |
| `--dark-rule` / `--dark-rule-strong` | `#2f5d93` / `#4f7aab` | `#363636` / `#5a5a5a` | hairlines / title rule and facts rule on bands |
| `--dark-underline` | `#8fb0d6` | `#777777` | resting link underline on bands |
| `--brass` (the accent) | `#bfe3fb` (pale sky blue) | `#dcae5a` (brass) | the one accent (see below) |
| `--bar-bg` | `#1c4980` at 96% | `#111` at 96% | the bar |
| `--hero-centre` / `--hero-edge` | `#1a4f87` / `#143a66` | `#1c1c1c` / `#0c0c0c` | the hero's soft radial ground |
| `--texture` / `--texture-alpha` | `#ffffff` / `0.035` | `#ffffff` / `0.075` | contour lines |
| `--row-tint` | `#f2f6fb` | 5% ink over paper | row hover and focus-within |

**Pale-blue bands (light only, screen only)**: the inner mastheads (`.mast--page`), the figures band (`.numbers`) and the contact band (`.contact-band`) re-declare the band tokens to a pale blue: `--dark` `#eef4fb`, `--dark-2` `#dbe7f4`, `--on-dark` `#1c3a5e`, `--on-dark-2` `#4a5d73`, `--dark-rule` `#d3e0ee`, `--dark-rule-strong`, `--brass` and `--heading` `#156097`, `--dark-underline` `#8fb0d6` (in `tokens.css`, under `@media screen and (prefers-color-scheme: light)` for `:root:not([data-theme='dark'])` and `@media screen` for `:root[data-theme='light']`). The bar, the home hero and the footer stay deep UN blue.

Derived in both: `--focus`, `--button-bg`, `--status-border`, `--marker` `= --ink`; `--button-fg` `= --paper`.

**Bands** (bar, hero, inner mastheads, figures band, contact band, footer) carry a rule on every edge. `.dark` (in `tokens.css`) re-scopes the page tokens to the band values (`--paper: var(--dark)`, `--ink: var(--on-dark)`, `--focus: var(--brass)`, `--marker: var(--brass)` and so on), so any component inside a band just works; derived tokens are re-declared there because a `var()` resolves where it is declared.

**The accent** appears only on the bands: the current nav item and its 1px marker, the hairline under the h1, the figures on /practice/, the reading-progress line on the bar, focus rings and the row marker inside bands. Never on the page ground.

## Print

The bands print badly, so `@media print` in `tokens.css` swaps every colour token (page and band tokens alike) for the print palette: `--paper`, `--dark`, `--dark-2`, `--foot-bg`, `--bar-bg`, `--hero-centre`, `--hero-edge` `#ffffff`; `--ink`, `--on-dark`, `--rule-strong`, `--dark-rule-strong` and `--brass` `#111111`; `--ink-2` / `--on-dark-2` `#4d4d4d` (8.45:1); `--rule` / `--dark-rule` `#dcdcdc`; underlines `#9a9a9a`. The print rules at the end of `base.css` hide the bar's navigation, the progress line, the skip link, the hero texture and the scroll cue, drop the hero's full-screen height, keep links underlined in ink, set `--sec-space` to 48px, and avoid breaks inside entries, table rows, key-fact cells and contact rows (and after section titles). Checked on `/` and `/cv/` (A4).

## Required contrast pairs (WCAG 2.1 AA)

4.5:1 for text under 24px; 3:1 for larger text and for focus rings. Computed (sRGB relative luminance). The accessibility check also measures both schemes in the browser (`Themes: light and dark`).

**Light (UN)**

| ground | foreground on background | min | ratio |
|---|---|---|---|
| page | `--ink` / `--ink-2` / `--heading` on `--paper` (ink also both buttons, pressed filter, ring) | 4.5 | 11.37 / 5.74 / 6.66 |
| page | `--rule-strong` on `--paper` (non-text) | 3 | 6.66 |
| page | `--ink` / `--ink-2` on `--row-tint` (`#f2f6fb`) | 4.5 | 10.48 / 5.29 |
| deep-blue bands, footer | `--on-dark` / `--on-dark-2` / accent on `--dark` | 4.5 | 9.07 / 6.83 / 6.74 |
| deep-blue bands | the same on the band `--row-tint` (`#2a5488`) | 4.5 | 7.71 / 5.80 / 5.73 |
| bar over the page | the same on the bar over `--paper` (`#255085`) | 4.5 | 8.19 / 6.16 / 6.08 |
| hero | the same on `--hero-centre` / two crossing lines (`#2a5b8f`, worst case) | 4.5 | 8.36 / 6.29 / 6.21; 7.02 / 5.28 / 5.21 |
| pale bands | `--on-dark` / `--on-dark-2` / accent and title on `#eef4fb`; text on its row tint (`#e1e9f2`) | 4.5 | 10.44 / 6.11 / 6.02; 9.44 / 5.52 |

**Dark (original)**

| ground | foreground on background | min | ratio |
|---|---|---|---|
| page | `--ink` / `--ink-2` on `--paper` | 4.5 | 13.30 / 6.84 |
| page | `--ink` / `--ink-2` on `--row-tint` (`#2d2d2d`) | 4.5 | 11.66 / 6.00 |
| bands, footer | `--on-dark` / `--on-dark-2` / accent on `--dark` | 4.5 | 16.87 / 8.71 / 9.21 |
| bands | `--on-dark` / `--on-dark-2` on the band `--row-tint` (`#1e1e1e`) | 4.5 | 14.89 / 7.69 |
| bar over the page | the same on the bar over `--paper` (`#121212`) | 4.5 | 16.73 / 8.64 / 9.14 |
| hero | `--on-dark` / `--on-dark-2` on `--hero-centre`; on a texture line (`#2d2d2d`); `--on-dark-2` where two lines cross (`#3d3d3d`, worst case) | 4.5 | 15.22 / 7.86; 12.30 / 6.35; 5.01 |

**Print**: `#111` / `#4d4d4d` on white, 18.88 / 8.45.

Lowest text pair: 5.01 (dark, `--on-dark-2` on two crossing texture lines); in light, 5.21 (the accent on two crossing lines). Any new text colour on any ground needs a row here first, in both palettes.

## Typefaces

Self-hosted from `public/fonts/` (latin and latin-ext subsets, `unicode-range`, `font-display: swap`, OFL licences beside them). Preloaded: Dosis latin and Open Sans roman latin (both on the first screen). **Budget**: fonts 220KB per page (cached across pages); the italic is fetched only by pages that set something in italics (outlet names in publication tables and entries, citations, prose emphasis: home, About, Research, CV, Writing and the dissertation page); the full check prints the page that fetches the most. The latin-ext files are kept: no page text needs them today, so no browser fetches them, but a post or a name with such a letter would. HTML + CSS + JS per page under 200KB; JS under 10KB.

| token | face | used for |
|---|---|---|
| `--font-display` | Dosis, variable 200 to 800 | tracked uppercase, short strings only: the bar name, nav, the home h1, section-page h1, section titles, "more" links, table column heads, dates, key-fact and contact labels, reference line, buttons, status tag; the figures (weight 300, untracked) |
| `--font-text` | Open Sans, variable 300 to 800, roman and italic | everything read: body, lede, descriptor, entry and row titles (sentence case), cells, captions, notes, post titles and prose |
| `--font-text-ko` | Open Sans, then Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic | any `lang="ko"` text (`:lang(ko)`, `word-break: keep-all`); system Hangul faces, nothing downloaded |
| `--font-mono` | platform monospace stack | code in posts and the BibTeX citation on the dissertation page; nothing downloaded |

## Tracking

Always `text-transform: uppercase` with letter-spacing from the scale and a `word-spacing` of 0.1 to 0.3em, so words stay apart.

| role | size | letter-spacing | word-spacing | under 1100 / 900 / 720px |
|---|---|---|---|---|
| home h1 (`--track-name`) | clamp(30, 4.4vw, 60) | 0.5em | 0.3em | 720: 30px, 0.2em, 0.1em |
| home tagline (`--track-title`) | 15/24 | 0.42em | 0.2em | 720: 13px, 0.3em, 0.15em |
| page h1 | 40/52 | 0.42em | 0.2em | 1000: 34/44; 720: 26/36, 0.3em |
| section title (`--track-title`) | 22/32 | 0.42em | 0.2em | 720: 18px, 0.3em |
| bar name | 13/24 | 0.34em | 0.2em | 900: 0.24em; 720: 12px, 0.3em |
| nav | 12/24 | 0.26em | | 1100: 0.2em; 900: 0.14em; 720: 11px, 0.12em; under 360: 0.06em, 3px side padding (one row at 320) |
| labels, buttons, "more", dates (`--track-label`) | 12/24 (buttons 12/20) | 0.24em (dates 0.2em) | 0.15em | buttons 720: 0.18em |
| small: column heads, fact labels (`--track-small`) | 11/20 | 0.26em | 0.15em | facts 720: 0.2em |
| status tag | 11/16 | 0.2em | 0.12em | |

**Long titles**: a string in Dosis capitals longer than 20 characters (`src/lib/caps.ts`, `LONG_TITLE`), such as a publication group, takes the label tracking: section titles `.sec__title--long` 0.24em, word-spacing 0.15em (720: 16/28, 0.2em); filter buttons 0.14em (720: 0.12em). Every section title has `text-wrap: balance`, so a wrap never leaves one word alone.

Trailing tracking is balanced where text is centred: the home h1 and the tagline have `padding-left` equal to their tracking; nav links carry the same extra left padding, and their marker starts after it.

## Type scale (px, size/line-height)

Sizes are written here in px at the default text size; in the CSS every `font-size` and `line-height` is in `rem` (1rem = 16px, the same rendering at the default), so a visitor's larger browser text size scales the text. Spacing, rules and breakpoints stay in px.

| role | size | weight |
|---|---|---|
| lede (Summary) | 28/44; 21/32 under 720 | 300 |
| descriptor | 19/32; 17/28 under 720 | 350 |
| post title (h1) | 36/48; 26/36 under 720 | 400 |
| prose (`.prose`, `.post`) | 17/30, max 38em, 18px between paragraphs | 400 |
| contact value | 26/40; 19/30 under 720 | 300 |
| figures | 120/1 (96 under 1000, 72 under 720), unit 0.42em raised | 300 Dosis |
| entry title, table row header | 18/28 and 17/28 (minor 17, 500) | 600 |
| body | 16/28 | 400 |
| secondary, cells, captions, fact values | 15/24 or 15/28 | 400 (facts 500) |
| footer, notes, fact subs | 13/24, 13/20 | 400 |

## Spacing and grid

- Baseline 8px (`--b`); 4px only inside small parts (status tag, offsets).
- `.wrap`: max 1216px, gutter 40px (16px under 720px).
- **Section rhythm**: `--sec-space` 120px above each section (80px under 720px) and below the last in a run; the Summary after the hero takes 136px (72px). Title row: 20px to the rule, 40px from the rule to the body (14 / 28 under 720px). Dark bands: 112px top, 120px bottom (80 / 88).
- **Grid**: label column `--label-w` 232px (168px under 1000px) + gap 32px + content. Entries use it (date, then body); `.indent` sets prose and the lede in the content column; two-column tables (skills, languages) give the row header the label column. Under 720px everything stacks.

## Components

- **Top bar** (`Header.astro`, class `bar dark`): 64px, `--bar-bg`, a `--dark-rule` hairline beneath. Name left, nav right; the nav's last label ends on the content edge (the links' right padding hangs into the gutter, `.bar__end` `margin-right: -8px`, -6px under 900px). Current item: brass text and a 1px brass marker on the bar's bottom edge, `aria-current="page"`; hover draws an `--on-dark-2` marker. Sticky from 721px; under 720px a two-row bar (name, then nav) in the flow. On home (`.bar--hero`, from 721px) the hero starts under the bar and the bar is clear (no ground, no hairline) at the top, filling in over the first `--bar-solid-at` (96px) of scroll; solid without JavaScript and with reduced motion. Nav rings are inset (`outline-offset: -8px` from 721px, -4px below), so they stay whole on the bar condensed or not; bar controls carry a negative `scroll-margin`, so focusing one never scrolls the page.
- **Home hero** (`Masthead.astro`, `variant="name"`): full viewport less the bar (`100svh - --bar-h`; natural height under 720px), radial ground, the contour texture (64 lines, inline SVG, about 18KB, `currentColor` at `--texture-alpha`, `aria-hidden`). Reference line at top, then centred: the h1 in tracked Dosis (wraps only between words, `text-wrap: balance`; never overflows at 320px), a 72px brass hairline (a 1px border, so it snaps to whole pixels), the tagline, the descriptor. The tagline (`tagline` prop, home only) is a `<p class="mast__tag">`, not a heading: "A Life of Praxis" in normal case in the source, Dosis 500 capitals by CSS, 15/24 at `--track-title` (13px, 0.3em under 720px; one line from 320px), in `--on-dark-2` so the hairline stays the one brass mark; 24px below the hairline, the descriptor 16px below it (20 / 12 under 720px). A decorative chevron (`.mast__cue`, `aria-hidden`, not a link, out of the flow) sits centred in the gap between the descriptor and the key facts, which are ruled along the bottom edge.
- **Inner masthead** (`variant="page"` / `"post"`; the part of the reference line that repeats the h1 is `aria-hidden`): the same dark language, low: reference line, h1 at left (tracked Dosis for short page titles; Open Sans sentence case for post titles), brass hairline, descriptor in `--on-dark-2`, then the slot (CV: key facts and the download button). Content starts within about 400px.
- **Key facts** (`KeyFacts.astro`): `<dl>` of four cells (home: Role, Organisation, Workplace (the current role's place as written in `cv.json`,, labelled Workplace: the place of the work), Degree; /cv/: Role, Organisation, Degree, Nationality, three when `cv.json` has no nationality), one equal column each, `--rule-strong` above, `--rule` between; 2 columns under 1000px (the first cell of each row, `div + div:nth-child(odd)`, has no left rule or padding; written so it outranks `div + div` after Astro's scoping), label/value rows under 720px. Values from `cv.json` only; a space before each `.facts__sub`.
- **Section** (`Section.astro`): `<section class="sec" aria-labelledby>`; `.sec__head` holds the tracked h2 at left and the optional "more" link (tracked, underlined by a 1px border) at right, over a 1px `--rule-strong` rule; `.sec__body` below. `indent` moves the body to the content column.
- **Entries**: `<ol class="entries">`, label column for the date (tracked Dosis, `--ink-2`, `<time datetime>`, ranges read "Aug 2026 to present", never a dash), body for title (Open Sans 600, sentence case as in the CV), org, lead or bullets. `.entry--minor` for one-line items. `Entry`, `ExperienceEntry`, `ReviewEntries`, `DissertationEntry` render rows.
- **Typed table** (`DataTable.astro`, `.tbl`): separate borders with no spacing (pixel-identical to collapsed ones), so each rule belongs to its row; real `<caption>` (usually visually hidden), tracked Dosis column heads, `<th scope="row">` first cell in Open Sans, explicit ARIA roles (`table`, `rowgroup`, `row`, `columnheader`, `rowheader`, `cell`) because it reflows. `.col-meta` 320px (200px under 1000px), `.num` right-aligned tracked Dosis. Under 720px each row reflows: row header on its own line, the rest beneath. An empty meta cell (an honour with no awarding body) shows nothing and is announced as "not stated" (visually hidden).
- **Status tag** (`.status`): tracked Dosis 11px, 1px `--status-border`; text from data, never colour alone.
- **Notes** (`.note`): data text, any length: Open Sans 13px `--ink-2`, never tracked. A link to a Wayback Machine snapshot (a piece whose page is gone) is followed by a small "(archived)" in the same style (`.archived`).
- **Dates**: one display form everywhere: "Jul 2026" for a month (entries, tables), "27 Nov 2026" for a day (posts), "2026" for a year (`displayDate` in `src/lib/order.ts`). Outlet names in publication tables are set in italics (`<cite>`), as in the entries; publishers of books are not. Honours are listed newest first on every page (equal years in CV order).
- **Buttons**: `.btn` thin 1px outlined rectangle, tracked label; on hover and focus the ink fills in from the left and the label turns paper. `.btn--solid` is filled and empties the other way. At most one solid per group, inside `<p class="actions">`.
- **Filter** (/writing/ only): a `role="group"` labelled "Filter" in the label column, small `.btn` toggles ("All" and each cv.json group title, long titles at the long tracking) with `aria-pressed`; only the pressed one is filled (ink, 11.66 against the others' grounds); hover and focus on the others show the row tint and a 2px border, never the fill; in forced colours the pressed one is underlined with a 2px border, and hover and focus on the others take a 1px inner outline instead of the underline. Shown only with JavaScript (`.js`); if `motion.ts` has not marked `<html data-filter="ready">` by `load`, the inline script shows every group and hides the controls. A link to a publication in a hidden group shows All first. A restored filter is announced after `load`. A polite live region announces "N publications shown"; the state is `?group=<slug>` (replaceState), applied before first paint by an inline script after the tables; Back and Forward re-apply the filter the URL names and announce the count.
- **Figures** (`ProgrammeFigures.astro`, /practice/ only): a full-bleed dark band after the Overview paragraph that holds the first two figures (the account of the KOICA-funded programme; the rest of the Overview follows the band as a continuation, 64px below it, 48px under 720px), title "By the numbers" over a rule with the context line at right in Open Sans; four figures in brass Dosis with Open Sans captions, `--rule` between (2 columns under 1000px). Each figure in `src/data/figures.ts` quotes its exact `cv.json` bullet in `source`; the build fails if the bullet changes or no longer contains the figure. Captions and the context line only restate their source.
- **Contact** (home): a dark band; tracked labels, values in Open Sans 300 26px, then the actions.
- **Posts**: `PostList.astro` is always in the page (hidden while empty). Post page: the post masthead, then a section "Post" (with "All posts" at right) whose label column holds Published and Language and whose body is `<article class="post" lang>`. Post headings are Open Sans (their length is unknown); code in the platform monospace face on `--row-tint`. Raw HTML is escaped by the sync script and the build walks each post's HTML (`src/lib/html-guard.ts`: allowlisted elements and attributes, URL protocols checked, `img src` only under `/posts/`, heading ids prefixed `section-`). Post images are rebuilt from an allowlist without re-encoding (no location or other metadata), renamed `<slug>-N.ext`, and set as `<img width height loading="lazy" decoding="async">`; an image alone on its line is a block of its own. Smart punctuation is off (`smartypants: false`): posts publish exactly as typed; the site's own prose carries its curly quotes as characters.
- **Links**: inherit colour, 1px underline in `--link-underline`; hover draws a `currentColor` line over it.
- **Focus ring**: `outline: 2px solid var(--focus); outline-offset: 4px` everywhere (ink on the page, brass on dark grounds). Never removed, never transitioned. `scroll-padding-top` clears the sticky bar; `scroll-padding-bottom: 24px` keeps a ring at the window's foot whole.
- **Footer**: `--foot-bg` band, Open Sans 13px `--on-dark-2`: "© 2026 Sinmyung Park", email, LinkedIn, then the scholarly profiles set in `src/data/links.ts` (ORCID, Google Scholar, ResearchGate; `rel="me"`). ORCID shows its full https iD as the text, with the accessible name "ORCID iD: https://orcid.org/…"; the green iD icon is not drawn (it would be a second accent).
- **About timeline**: a hairline in the gap after the date column with a 7px `--marker` square at each title (ink on the page); a hovered row shows the tint only.
- **Plain lists** (`.plain`): the rule runs the full width; the text keeps a 52em measure.

## Behaviour

- JavaScript: the inline head script in `Base.astro` (`.js`, `.still`, transition names), `src/scripts/motion.ts` (inline, `assetsInlineLimit`), and on /writing/ the filter's pre-paint script. 7.2KB per page, 8.0KB on /writing/ (uncompressed; 8.4KB and 9.2KB before the toggle went); budget 10KB. Notes on the inline scripts live in Astro comments beside them, not in the shipped code.
- `Base.astro` props are fixed: `{ title: string; description: string; lang?: 'en' | 'ko' }`; page-specific head metadata goes into its named slot `head` (see Search and scholarly metadata). Every page: skip link to `#main`, one `h1` (its accessible name the plain title), `lang` on `<html>`, `nav aria-label="Main"`.

## Motion

**Principles.** Motion serves the content and is never needed to read anything. Reduced motion turns all of it off (a global rule in `base.css`, and `motion.ts` hides nothing). With JavaScript off or failed, everything is visible from first paint and figures show final values; anything hidden is hidden only by a class `motion.ts` adds while motion is allowed, under `@media screen`, with nets (try/catch around every pass and callback, `beforeprint`, `--reveal-safety`, `:focus-within`, `:target`, reduced motion switched on mid-visit: reveal, disconnect, drop `.condensed`, `.bar-clear`, `.glide`). Only `opacity`, `transform` (`translate`, `scale`), background size and colour animate: no layout shift (CLS 0 measured). Finite: nothing loops; the longest run is the 10s texture scale-up, once. One dominant motion at a time. CSS first; no libraries; JavaScript 10KB per page at most. Focus rings are never transitioned or covered.

**Tokens** (`tokens.css`): `--dur-1` 150ms, `--dur-2` 250ms, `--dur-3` 450ms, `--dur-count` 900ms, `--dur-cue` 900ms, `--dur-hero` 10s, `--stagger` 80ms, `--cascade` 40ms; `--ease` (quart out), `--ease-pop` (timeline markers), `--ease-slow` (texture), `--ease-nudge` (cue); `--hero-zoom` 1.04, `--hero-drift` 24px, `--cue-travel` 6px; `--reveal-ahead` 32px, `--reveal-safety` 1500ms, `--count-from` 0.2, `--timeline-tip` 160px; `--bar-h` 64px, `--bar-tuck` 8px, `--bar-solid-at` 96px.

| effect | values | without support / JS / with reduced motion |
|---|---|---|
| Masthead entrance (every page) | words rise out of their masks one `--stagger` apart (index set at build time; from the fourth word together), hairline draws at 240ms, descriptor at 320ms (home: the tagline at 320ms, the descriptor and cue one `--cascade` later at 360ms), key-facts cells from 400ms one `--cascade` apart; done by about 970ms | static; skipped under `.still` (landing at a #fragment, arrival by view transition); a reload plays it |
| Hero texture (home) | scales 1 to `--hero-zoom` over `--dur-hero` once (`--ease-slow`), then still; lags the hero by up to `--hero-drift` as it scrolls away (`view()` exit range, `translate`); the text never moves | no parallax without scroll timelines; static otherwise |
| Scroll cue (home) | fades up with the descriptor, then nudges `--cue-travel` down three times, `--dur-cue` each (2.7s), then still | still |
| Bar over the hero (home, 721px up) | clear to solid over the first `--bar-solid-at` of scroll (scroll-driven); else `.bar-clear` below half of it, 250ms | solid |
| Condensed bar (721px up) | past the masthead it tucks up `--bar-tuck`, contents re-centre, a second hairline; `--dur-2` | full height |
| Section reveal | below the fold only: the title rule draws, the title (and the body, unless it holds a cascading list) rises 8px over `--dur-3` after `--dur-1` | visible |
| Row cascade, tint and marker | rows fade one `--cascade` apart from `--dur-1`, capped at `--dur-2`; hover and focus tint, a 2px marker (ink on the page, brass on dark) slides in 4px | visible; tint without motion |
| Figures (/practice/) | at 20% in view: rules draw, figures count up over `--dur-count` one `--stagger` apart (after the entrance), captions follow; screen readers get the final values | final values |
| About timeline | grows with scroll (`view()`), its tip `--timeline-tip` above the window's foot; markers pop; else a one-time draw | drawn |
| Reading progress | 2px brass line on the bar, `scroll()` timeline | absent |
| Buttons | fill from the left and invert over `--dur-2` on hover and focus; solid empties | instant |
| "More" links | nudge 3px on hover (at once on focus) | none |
| Filter relayout (/writing/) | shown groups' titles and rows fade up 8px over `--dur-3`, one `--cascade` apart, capped at `--dur-2` (Web Animations) | instant; the filter itself always works |
| In-page links | `scroll-behavior: smooth` from the first key or pointer press (`.glide`; a #fragment on arrival jumps); focus moves to the target, also on a second click of the same link; titles land 8px below the bar | instant jump, focus still moves |
| Page | cross-document view transition, `--dur-2`; title morphs over `--dur-3`, hairline carried; the root's page ground shows between snapshots | plain navigation |

**When reveals are decided** (`markWhen`, tested): on landing at a #fragment, never; on a reload or back/forward return, after `load` plus one frame, from the settled scroll position (at the top this equals a first visit; mid-page, what is in view stays still and only what is below the fold is hidden); otherwise at once, before first paint. Only what is below the window may be hidden (`hideable`); figures that are or were on screen are never reset (`resettable`); things already in view at the first observation show with no transition (`.instant`).

**Do not** add: a loading curtain, wheel-hijacking or script-driven smooth scroll, autoplaying sliders or carousels, background video, text rotators, cursor-following effects, anything that loops for more than 5 seconds, a pointer glow, a second accent.

## Content rules

- British spelling; no em dashes in English prose.
- Facts come from `cv.json` through `src/lib/cv.ts`. Hand-written text is limited to labels and neutral connectives.
- Never on the site: personal contact details, place of residence, family details, and anything on the local private-terms list.
- Every link to the CV PDF carries a visible `.note` beside it ("PDF, not tagged for screen readers. …"), referenced by `aria-describedby`.
- `npm run check` is the publishing gate (it also checks all history of every branch, tag and other ref, annotated tag objects included, so it passes only on a repository whose every ref is clean, such as one clean root commit); `npm run check -- --head-only` and `npm run check:repo` are day-to-day checks and say so. PDFs are checked by their extracted text in the working tree and in history; an archive or office file is never allowed in the repository. The accessibility pass runs each theme the built CSS has (one run for the single dark palette) and, when the site has print styles, a print-media contrast run of home and /cv/.
- The local private-terms list (`site.private-terms.json`, git-ignored; see the `.example` file) names its groups freely: the check reports a group only by its number.
- The gate reads history with replace refs and grafts ignored, and fails on replace refs, a grafts file or a shallow clone. In a PDF it reads page text, link targets, annotations, bookmarks, form fields and metadata; a PDF with embedded files, or one the library had to repair, fails. Values split by an underscore, a digit, a case change, a line-end hyphen or a kerning gap are caught.
- Known limits of the gate (accepted, not checked): a value glued to other lower-case letters with no separator; text inside images, glyphs remapped by a font's ToUnicode map, PNG zTXt and iTXt chunks and the contents of `.woff2` files; commits reachable only from the reflog (they cannot be pushed); a private CV module that deliberately returns well-formed fake values. A human look before the first publication covers these.
- Shown as decided on 2026-11-28 (`site.privacy.json`): nationality (/cv/ only), military service, AI-tool mentions as written in the CV.

## Search and scholarly metadata

What is emitted where (helpers in `src/lib/scholar.ts` and `src/lib/sitemap.ts`, tested in `scholar.test.ts` and `sitemap.test.ts`; `npm run verify:seo` checks the built site):

| where | what |
|---|---|
| every page | `<title>` ("Subject \| Sinmyung Park, PhD"), a meta description of 120 to 160 characters, `<link rel="canonical">` from `site` with the trailing slash GitHub Pages serves (none on the 404 page), `lang="en-GB"` on `<html>` (`ko` for a Korean post; the dissertation abstract keeps `en-US`), Open Graph with the share image `/og-image.png` (1200x630, made from the hero: dark ground, the name in tracked Dosis, brass hairline, the tagline; `og:image:alt`, `twitter:card` `summary_large_image`) |
| icons | `/favicon.svg` (the `#111111` ground with "SP" drawn as brass strokes in the spirit of Dosis, no font needed), `/favicon.ico` (the same at 32px), `/apple-touch-icon.png` (180px) |
| `/404.html` | the page GitHub Pages serves for an unknown address: inner masthead and links home, to Writing and the CV; `noindex`, not in the sitemap |
| `/` | JSON-LD `WebSite` and `Person` (name, PhD, current role and organisation, universities, `knowsAbout`, `sameAs` from the set profiles and LinkedIn) |
| `/research/dissertation/` | Google Scholar tags (`citation_title`, `citation_author`, `citation_publication_date`, `citation_dissertation_institution`, `citation_pdf_url`, `citation_abstract_html_url`, `citation_language`), Dublin Core (`DC.title`, `DC.creator`, `DC.issued`, `DC.publisher`), JSON-LD `Thesis` (with `sameAs` for copies elsewhere). No `citation_` tag on any other page. |
| `/writing/` | JSON-LD `ItemList` of `Article`s from `cv.json`'s published groups; work under review is never listed |
| `/sitemap.xml`, `/robots.txt` | every page (from the page files and the posts; never a 404 or 500 page) and the dissertation PDF, no `lastmod`; robots allows all and names the sitemap |

- **JSON-LD repeats only visible facts.** Every string in it (other than `@id`, URLs that the site links to, dates the site shows as `Jul 2026`, and the codes `inLanguage` and `encodingFormat`) must occur in the visible text of the site. Nothing personal beyond what the pages show: no address, phone or email. It is serialised by `serializeJsonLd` (`<`, `>`, `&`, U+2028 and U+2029 as `\u` escapes), in `<script is:inline type="application/ld+json">`, which is data, not script: it counts towards neither the JavaScript budget nor the script allowlist.
- **The dissertation page** (`src/pages/research/dissertation/index.astro`): the post masthead (the title is long), Abstract (`.prose`, `lang="en-US"`, exactly as the author wrote it), Full text (the PDF on this site, then copies elsewhere, then a DOI when one is set), How to cite (APA 7, Chicago author-date, BibTeX, one click selects a whole citation; no JavaScript). The PDF sits in the same folder as the page, as Google Scholar requires. Its content is wrapped in `[data-still]`, which `motion.ts` never marks for a reveal or cascade, so a renderer that runs JavaScript but never scrolls sees everything. The `<title>` is the short title plus "(PhD dissertation)"; `citation_title` carries the full title. The Research and home entries link their dissertation title here (`DissertationEntry`).
- **The PDF** (`public/research/dissertation/park-2026-justice-that-does-not-travel.pdf`) is committed. Rebuild it with `npm run dissertation:pdf` (`dissertationPdf` in `site.local.json`): pages unchanged, metadata set (Title, Author, Subject, `/Lang en-US`, no producer or creator), verified, and `src/data/dissertation.json` (size, pages, SHA-256, title page facts, abstract) regenerated. Never edit that JSON by hand. The PDF is not tagged, so its link carries the "not tagged" note.
- **Adding or removing links later**: edit `src/data/links.ts` only. `profiles` (ORCID, Google Scholar, ResearchGate) appear in the footer, in a Profiles section on `/research/` and in the `Person` `sameAs`; `dissertationCopies` appear under Full text and in the `Thesis` `sameAs`; `dissertationDoi` appears under Full text when set. Set a URL to `null` and it disappears everywhere, with no placeholder.

## Public CV PDF

`public/cv/Sinmyung-Park-CV.pdf` (the "Download CV (PDF, 2 pages, 157 KB)" link: page count and size read from the committed file at build time, `src/lib/pdf-facts.ts`; its note links "The CV page" to /cv/, the accessible version) is committed; the Astro build only copies it and never needs Word. Rebuild it by hand after the CV changes: `npm run cv:pdf` (python-docx, pymupdf and Microsoft Word on macOS; Python from `$CV_PYTHON`, else `cvPython` in `site.local.json`, with no default path; the scripts' usage lines write it `<cv python>`), then `npm run cv:check` (re-runs the checks and renders the pages to `.superpowers/shots-cv/` to look at).

- `scripts/build_public_cv.py` imports the private CV source (`cvSource` in `site.local.json`, or `--cvsrc`) read only, changes a copy in memory, runs its `build_cv.build("standard", ...)` (the two-page version) inside Word's sandbox folder, converts with its `topdf.applescript`, and rewrites the PDF metadata. The `.docx` never enters `public/`; the source folder is compared before and after.
- Always removed: the phone number, and the private place name in the contact line (places in workplace fields are kept as written). The first contact line becomes `Country  ·  email  ·  linkedin` from the CV's own line, so a new email flows through; any other shape of that line stops the build.
- Removed only when its `site.privacy.json` flag is false: the nationality line, military service, AI-tool mentions (the rules in `scripts/cv_privacy.py`, shared with `export_cv.py`). All three are shown as of 2026-11-28.
- Metadata: Title "Sinmyung Park, PhD: Curriculum Vitae", Author "Sinmyung Park", `/Lang en-GB`, title shown in the title bar; no subject, keywords, creator, producer or XMP. The build fails if the PDF is not two pages, or has a fragment of the CV's phone number anywhere in the file or any phone-like string (`+` and digits) in its text, the town in a contact line, an account name or path, attachments, layers or annotations.
- Accessibility: real text in Garamond, but not tagged. Word's AppleScript `save as ... format PDF` prints through macOS Quartz and has no option for a tagged export; Word's "Best for electronic distribution and accessibility" is a dialog-only choice that sends the document to a Microsoft online service.

## Do not

- Do not set long strings (publication, dissertation or programme titles, notes, post headings, context lines) in tracked capitals; tracked capitals are for short labels only, always with `word-spacing`.
- Do not fade text below AA: every text colour has a row in the contrast table.
- Do not add a second accent; do not use brass on the page ground, only on dark grounds.
- Do not write colour, font, duration or easing literals outside `src/styles/tokens.css`.
- Do not make external requests (fonts, scripts, analytics, embeds, images from other hosts).
- Do not add JavaScript beyond the head script, `src/scripts/motion.ts` and the filter's pre-paint script.
- Do not bring back a light theme or a theme toggle; light colours exist only in the print block.
- Do not use colour as the only signal of state.
