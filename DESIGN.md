# DESIGN.md: Dossier, editorial layout

The rulebook for every page. Structure: **Dossier** (a labelled record: label column, hairline rules, typed tables). Visual language: the **editorial layout** (adopted 2026-11-29): a slim light bar with the name in serif capitals and a descriptor beneath; on home a deep-blue split hero (kicker, name, a very large serif claim, a serif introduction, two buttons; the portrait in a pale mat at right) over a stats strip of four key facts; deep-blue inner mastheads with large serif titles; large serif section titles in sentence case; Open Sans for reading and, in small uppercase with moderate tracking, for labels. Two palettes follow the system setting (light: a pale grey-blue page, deep UN blue bands; dark: the original grey page, near-black bar and bands, brass accent), with a light/dark button on the bar. Reference implementation: `src/pages/index.astro`.

## Files

| file | holds |
|---|---|
| `src/styles/tokens.css` | the Open Sans `@font-face` rules, every colour and font-family literal, tracking, duration and easing tokens, layout tokens, the `.dark` re-scoping block and the light-band blocks. The only file with literals. |
| `src/styles/base.css` | reset, body type, links, focus, skip link, `.wrap`, `.sec`, `.split`, `.indent`, `.entries`, `.tbl` (and `.tbl--stacked`), `.status`, `.btn`, `.note`, `.figs`, `.band`; shared motion |
| `src/styles/post.css` | long-form prose of a post (`.post`), imported by `src/pages/writing/[slug].astro` only |
| component `<style>` | styles used by one component only (bar, masthead, portrait and its entrance, key facts, figures band and count-up holder, contact, timeline) |
| `src/lib/portrait.ts` | whether `public/portrait.jpg` exists at build time, and its pixel size (tested in `portrait.test.ts`) |
| `scripts/portrait.mjs` / `scripts/image-meta.mjs` | `npm run portrait` / image kinds, metadata detection and JPEG metadata removal, also used by the gate (tested in `portrait.test.mjs`, `image-meta.test.mjs`) |
| `src/scripts/motion.ts` | the motion script and the in-page behaviour (see Motion); pure helpers tested in `motion.test.ts` |
| `src/scripts/theme.ts` | the light/dark button (tested in `theme.test.ts`) |
| `src/lib/filter.ts` / `src/lib/caps.ts` | the /writing/ filter's helpers (slug, parse, serialise, count text) / the long-title threshold; tested in `filter.test.ts` |
| `src/lib/cv.ts` | typed helpers over `src/data/cv.json` (generated; never hand-edit) and the build-time checks |
| `src/data/home.ts` / `src/data/figures.ts` | the hero's claim (`homeClaim`) and the hand-curated home selections (the home Practice section shows the three most recent roles, `HOME_PRACTICE` in `src/pages/index.astro`) / the programme figures on /practice/, each checked against `cv.json` at build time |

## Colour tokens

**Two palettes, following the visitor's system setting** until the bar's button fixes one (`data-theme` on `<html>`, kept in `localStorage`): light is a UN-style palette in the editorial layout (a pale grey-blue page with dark grey text and UN-blue section titles, a light bar, a deep UN-blue home hero, inner mastheads and footer, pale-blue figures and contact bands); dark is the site's original grey-and-brass palette (near-black bar and bands). No orange, terracotta or cream. `tokens.css` declares light on `:root` (`color-scheme: light dark`) and dark in `@media (prefers-color-scheme: dark)` (and again under `[data-theme='dark']`); `<meta name="color-scheme" content="light dark">` and two `<meta name="theme-color">` with `media`: each palette's `--bar-ground`, read from `tokens.css` at build time (the first is light's, the second dark's); `theme.ts` rewrites them to the chosen palette's `--bar-ground`. The accent token is called `--brass` in both palettes. `html` carries the page ground as its background. Print has its own block (see Print). The accessibility check runs every page in both schemes.

| token | light | dark (original) | use |
|---|---|---|---|
| `--paper` | `#f6f7fb` | `#232323` | page ground |
| `--ink` | `#3a3a3a` | `#ececec` | text |
| `--ink-2` | `#666666` | `#ababab` | secondary text: dates, labels, cells, captions |
| `--heading` | `#156097` | `= --ink` | section titles (`.sec__title`); `= --on-dark` inside bands |
| `--rule` | `#dfe3ea` | `#363636` | hairlines between rows, the bar's and the stats strip's rule (decorative) |
| `--rule-strong` | `#156097` | `#8c8c8c` | the rule under a section title |
| `--link-underline` | `#8fb3d6` | `#6e6e6e` | resting underline (decorative) |
| `--foot-bg` | `#1d4a81` | `#111111` | footer band |
| `--bar-ground` / `--bar-bg` | `#f6f7fb` | `#111111` | the bar (opaque); `theme-color` |
| `--bar-accent` | `#156097` | `#dcae5a` | the reading-progress line and the skip link's ring, over the bar |
| `--dark` / `--dark-2` | `#1c4980` / `#2a5a93` | `#111111` / `#252525` | band ground / masthead bottom rule |
| `--on-dark` / `--on-dark-2` | `#ffffff` / `#d3e1f0` | `#f2f2f2` / `#b0b0b0` | text / secondary text on bands |
| `--dark-rule` / `--dark-rule-strong` | `#2f5d93` / `#4f7aab` | `#363636` / `#5a5a5a` | hairlines / title rule on bands |
| `--dark-underline` | `#8fb0d6` | `#777777` | resting link underline on bands |
| `--brass` (the accent) | `#bfe3fb` (pale sky blue) | `#dcae5a` (brass) | the one accent on bands (see below) |
| `--hero-centre` / `--hero-edge` | `#1a4f87` / `#143a66` | `#1c1c1c` / `#0c0c0c` | the hero's soft diagonal gradient (through `--dark`) |
| `--frame` / `--frame-ink` | `#dce6f4` / `#1c3a5e` | `#2e2e2e` / `#ececec` | the portrait's mat / its caption labels |
| `--row-tint` | `#eceff5` | 5% ink over paper | row hover and focus-within |

**The light bar (light only, screen only)**: `.bar` keeps the class `dark` (so it re-scopes like a band) and, in light, re-declares the band tokens to light values: `--dark` `#f6f7fb`, `--dark-2` `#e6e9ef`, `--on-dark` `#262b33`, `--on-dark-2` `#5b6370`, `--dark-rule` `#dfe3ea`, `--dark-rule-strong`, `--brass` and `--heading` `#156097`, `--dark-underline` `#8fb0d6`. In dark it is a near-black band like the others.

**Pale-blue bands (light only, screen only)**: the figures band (`.numbers`) and the contact band (`.contact-band`) re-declare the band tokens to a pale blue: `--dark` `#eef4fb`, `--dark-2` `#dbe7f4`, `--on-dark` `#1c3a5e`, `--on-dark-2` `#4a5d73`, `--dark-rule` `#d3e0ee`, `--dark-rule-strong`, `--brass` and `--heading` `#156097`, `--dark-underline` `#8fb0d6`. Both light blocks sit in `tokens.css` under `@media screen and (prefers-color-scheme: light)` for `:root:not([data-theme='dark'])` and `@media screen` for `:root[data-theme='light']`. The home hero, the inner mastheads and the footer stay deep UN blue.

Derived in both: `--focus`, `--button-bg`, `--status-border`, `--marker` `= --ink`; `--button-fg` `= --paper`.

**Bands** (bar, hero, inner mastheads, figures band, contact band, footer) carry a rule on their bottom edge. `.dark` (in `tokens.css`) re-scopes the page tokens to the band values (`--paper: var(--dark)`, `--ink: var(--on-dark)`, `--focus: var(--brass)`, `--marker: var(--brass)` and so on), so any component inside a band just works; derived tokens are re-declared there because a `var()` resolves where it is declared. On a deep-blue band the solid button is white with deep-blue text (`--button-bg` `= --on-dark`, `--button-fg` `= --dark`), the outlined one white on blue: one solid style.

**The accent** appears only on the bands and the bar: the current nav item and its 1px marker (UN blue on the light bar, brass on the dark one), the figures on /practice/, the reading-progress line, focus rings and the row marker inside bands. Never on the page ground.

## Print

The bands print badly, so `@media print` in `tokens.css` swaps every colour token (page and band tokens alike) for the print palette: `--paper`, `--dark`, `--dark-2`, `--foot-bg`, `--bar-ground`, `--bar-bg`, `--hero-centre`, `--hero-edge`, `--frame` `#ffffff`; `--ink`, `--on-dark`, `--rule-strong`, `--dark-rule-strong`, `--brass`, `--bar-accent`, `--frame-ink` `#111111`; `--ink-2` / `--on-dark-2` `#4d4d4d` (8.45:1); `--rule` / `--dark-rule` `#dcdcdc`; underlines `#9a9a9a`. The print rules at the end of `base.css` hide the bar's navigation, the progress line and the skip link, drop the portrait's shadow and the hero's gradient and most of its padding, keep links underlined in ink, set `--sec-space` to 48px, and avoid breaks inside entries, table rows, key-fact cells and contact rows (and after section titles). Checked on `/` and `/cv/` (A4).

## Required contrast pairs (WCAG 2.1 AA)

4.5:1 for text under 24px; 3:1 for larger text and for focus rings. Computed (sRGB relative luminance). The accessibility check also measures both schemes in the browser (`Themes: light and dark`).

**Light**

| ground | foreground on background | min | ratio |
|---|---|---|---|
| page (`#f6f7fb`) | `--ink` / `--ink-2` / `--heading` (ink also both buttons, pressed filter, ring) | 4.5 | 10.62 / 5.36 / 6.22 |
| page | `--rule-strong` (non-text) | 3 | 6.22 |
| page | `--ink` / `--ink-2` / `--heading` on `--row-tint` (`#eceff5`) | 4.5 | 9.88 / 4.98 / 5.78 |
| bar (`#f6f7fb`) | name and nav `#262b33` / descriptor and button `#5b6370` / current item, ring `#156097` | 4.5 | 13.29 / 5.66 / 6.22 |
| deep-blue bands (hero, inner mastheads), footer | `--on-dark` / `--on-dark-2` / accent on `--dark` | 4.5 | 9.07 / 6.83 / 6.74 |
| deep-blue bands | the same on the band `--row-tint` (`#2a5488`) | 4.5 | 7.71 / 5.80 / 5.73 |
| hero gradient | the same on `--hero-centre` (lightest point) / on `--hero-edge` | 4.5 | 8.36 / 6.29 / 6.21; 11.50 / 8.65 / 8.54 |
| hero | the solid button: `--dark` on `--on-dark` | 4.5 | 9.07 |
| portrait mat | `--frame-ink` on `--frame` (caption labels) | 4.5 | 9.18 |
| pale bands | `--on-dark` / `--on-dark-2` / accent and title on `#eef4fb` | 4.5 | 10.44 / 6.11 / 6.02 |

**Dark (original)**

| ground | foreground on background | min | ratio |
|---|---|---|---|
| page | `--ink` / `--ink-2` on `--paper` | 4.5 | 13.30 / 6.84 |
| page | `--ink` / `--ink-2` on `--row-tint` (`#2d2d2d`) | 4.5 | 11.66 / 6.00 |
| bar, bands, footer | `--on-dark` / `--on-dark-2` / accent on `--dark` (`#111111`) | 4.5 | 16.87 / 8.71 / 9.21 |
| bands | the same on the band `--row-tint` (`#1e1e1e`) | 4.5 | 14.89 / 7.69 / 8.13 |
| hero gradient | the same on `--hero-centre` (lightest point) | 4.5 | 15.22 / 7.86 / 8.31 |
| hero | the solid button: `--dark` on `--on-dark` | 4.5 | 16.87 |
| portrait mat | `--frame-ink` on `--frame` | 4.5 | 11.49 |

**Print**: `#111` / `#4d4d4d` on white, 18.88 / 8.45.

Lowest text pair: 4.98 (light, `--ink-2` on the page's row tint). The hero has no texture any more, so no text sits on a mixed ground; the accessibility check reported no contrast-review warning on 2026-11-29. Any new text colour on any ground needs a row here first, in both palettes.

## Typefaces

Open Sans is self-hosted from `public/fonts/` (latin and latin-ext subsets, `unicode-range`, `font-display: swap`, OFL licence beside them). The serif is Georgia, a system face (then Times New Roman): nothing is downloaded for it. The Korean name 박신명 is set in Gowun Batang from a 5KB subset of only its three syllables (`public/fonts/gowun-batang-name.woff2`, `unicode-range` limited to them, OFL licence beside it; client's choice, 2026-12-15). Dosis is no longer used (its files and licence were removed on 2026-11-29). Preloaded: Open Sans roman latin (bar labels, kicker and facts labels on the first screen). **Budget**: fonts 220KB per page (cached across pages); the italic is fetched only by pages that set something in italics (outlet names in publication tables and entries, citations, prose emphasis); the full check prints the page that fetches the most (96KB on /about/ on 2026-11-29). The latin-ext files are kept: no page text needs them today, so no browser fetches them, but a post or a name with such a letter would. HTML + CSS + JS per page under 200KB; JS under 10KB.

| token | face | used for |
|---|---|---|
| `--font-display` | Georgia, "Times New Roman", serif (system) | sentence case, never tracked: the bar name (capitals, the one exception, lightly tracked), the hero's name line and claim, page and post titles, section titles, key-fact values, the figures, the hero introduction and masthead leads, the home lede, entry titles, table row headers, publication titles, the contact values |
| `--font-text` | Open Sans, variable 300 to 800, roman and italic | everything read: body, entry details, cells, captions, notes, post prose and headings |
| `--font-label` | `= --font-text`, uppercase, weight 500 to 700 | short labels: nav, the bar descriptor, the reference line, buttons, "more" links, dates, column heads, key-fact and contact labels, the portrait's caption labels, the status tag, the filter label |
| `--font-text-ko` | Open Sans, then Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic | any `lang="ko"` text (`:lang(ko)`, `word-break: keep-all`); system Hangul faces, nothing downloaded |
| `--font-mono` | platform monospace stack | code in posts and the BibTeX citation on the dissertation page; nothing downloaded |

## Tracking

**Labels over titles** (client's decision, 2026-12-30): a small label directly above a title or statement is `.over` (`base.css`): the serif in italics, sentence case, 17/26, `--ink-2`, as in "On paper" and "In life". It serves the hero's kicker, "What stops it" and "What would carry it", the lines under the worn words, and the areas in The work. Uppercase sans is for controls, dates and data labels, never above a title (the inner masthead's reference line, a row of its own, is the exception). The drawn share images keep their uppercase kicker.

Uppercase sans labels only: `text-transform: uppercase`, letter-spacing from the scale, a small `word-spacing` (0.05 to 0.1em). Serif text is never uppercase (except the bar name) and never tracked; large serif takes a small negative tracking.

| role | size | letter-spacing | under 1100 / 900 / 720 / 360px |
|---|---|---|---|
| bar name (serif capitals, `--track-name`) | 20/26 | 0.13em | 900: 17px; 720: 18/24 |
| bar descriptor | 11/16, weight 500 | 0.16em | 900: 10px, 0.12em; 720: 10/14, wraps |
| nav | 12/24, weight 500 (current 700) | 0.12em (`--track-label`) | 1100: 0.1em; 900: 11px, 0.08em; 720: 11px, 0.08em; under 360: 0.04em, 3px side padding (one row at 320) |
| labels, buttons, "more", dates | 12/24 (buttons 12/20), weight 600 | 0.12em (dates 0.1em) | buttons 720: 0.1em |
| small: column heads, fact labels, caption labels (`--track-small`) | 11 to 12 / 18 to 20, weight 600 to 700 | 0.14em | |
| status tag | 11/16 | 0.1em | |
| filter buttons | 11/20 | 0.12em (long titles 0.08em) | 720: 0.1em (long 0.06em) |
| claim | clamp(48, 7.2vw, 100) / 0.95 | -0.03em | |
| page title | 72/76 | -0.025em | 1000: 56/62; 720: 42/48 |
| section title | 36/44 | -0.015em | 720: 28/36 |

**Long titles**: a section title longer than 20 characters (`src/lib/caps.ts`, `LONG_TITLE`), such as a publication group, is a step smaller (`.sec__title--long`, 30/38; 24/32 under 720px); a filter button with such a label takes the tighter tracking. Every h1 to h3 and every title in a table's first column has `text-wrap: balance` (`base.css`), so a wrapped title keeps even lines and does not leave one word alone.

## Type scale (px, size/line-height)

Sizes are written here in px at the default text size; in the CSS every `font-size` and `line-height` is in `rem` (1rem = 16px, the same rendering at the default), so a visitor's larger browser text size scales the text. Spacing, rules and breakpoints stay in px.

| role | size | face, weight |
|---|---|---|
| claim (home hero, a `<p>`) | clamp(48, 7.2vw, 100) / 0.95 | serif 400 |
| page title (h1) | 72/76 (56/62 under 1000, 42/48 under 720) | serif 400 |
| post title (h1) | 48/56 (40/48 under 1000, 30/38 under 720) | serif 400 (Korean: the Hangul face) |
| section title (h2) | 36/44 (28/36 under 720); long 30/38 (24/32) | serif 400 |
| hero name line (h1 on home) | 24/32; 20/28 under 720 | serif 400 |
| hero introduction, masthead lead | 20/34; 18/30 under 720 | serif 400 |
| key-fact value | 22/28; 20/26 under 560 | serif 400 |
| contact value | 26/40; 19/30 under 720 | serif 400 |
| figures | 120/1 (96 under 1000, 72 under 720), unit 0.42em raised | serif 400 |
| entry title, publication title | 21/30 (minor 19/28; publication rows 21/30) | serif 400 |
| table row header | 19/28 | serif 400 |
| body, prose (`.prose`, `.post`) | 17/30, the reading measure 34em (`--measure`: posts and what lines up with them, entry text and bullets, `.plain` lists, the programme case, the Overview on /practice/, the Profile on /cv/ and the text of the dissertation page; about 80 characters a line at most; client's decision, 2026-12-30); prose on /about/ and /research/ keeps 38em, 18px between paragraphs | Open Sans 400 |
| secondary, cells, captions | 15/24 or 15/28 | Open Sans 400 |
| footer, notes, fact subs | 13/24, 13/20 | Open Sans 400 |

## Spacing and grid

- Baseline 8px (`--b`); 4px only inside small parts (status tag, offsets).
- `.wrap`: max 1216px, gutter 40px (16px under 720px).
- **Section rhythm**: `--sec-space` 64px above each section (48px under 720px; tightened from 120/80 on 2026-11-30) and below the last in a run. Title row: 14px to the rule, 28px from the rule to the body (10 / 20 under 720px). Dark bands: 64px top, 72px bottom (48 / 56).
- **Home hero**: 104px top, 112px bottom (56 / 64 under 720px); from 1000px two columns (1.55fr text, 1fr portrait, 72px apart), text vertically centred against the portrait.
- **Grid**: label column `--label-w` 232px (168px under 1000px) + gap 32px + content. Entries use it (date, then body); `.indent` sets prose and the lede in the content column; two-column tables (skills, languages) give the row header the label column and keep the detail to 36em of its 15px (`.tbl__text`), as an entry's organisation line does. Under 720px everything stacks.

## Components

- **Top bar** (`Header.astro`, class `bar dark`): 76px (`--bar-h`), `--bar-bg` (opaque), a `--rule` hairline beneath; light in the light palette, near-black in dark (see Colour tokens). At left a link home holding the name ("Sinmyung Park", serif capitals) over the descriptor "Development practitioner · Human rights researcher" (the CV profile's own first words; small uppercase sans, `--on-dark-2`). At right the nav (uppercase sans in ink), its last label ending on the content edge (`.bar__end` `margin-right: -10px`, -8px under 1100, -6px under 900px), then the light/dark button (44px wide, a half-filled circle, `aria-pressed`, only with JavaScript). Current item: the accent, bold, and a 1px accent marker on the bar's bottom edge, `aria-current="page"`; hover turns a link the accent and draws an `--ink-2` marker. The same bar on every page, home included (it sits above the hero, never over it). Sticky from 721px; under 720px a two-row bar in the flow: the name and descriptor (the descriptor wraps when it must), the toggle at the right of that row (44px target), then the nav row (one row at 320px). Nav rings are inset (`outline-offset: -8px` from 721px, -4px below), so they stay whole on the bar condensed or not; bar controls carry a negative `scroll-margin`, so focusing one never scrolls the page.
- **Home hero** (`Masthead.astro`, `variant="name"`): a deep-blue band (`--dark`, a soft diagonal gradient from `--hero-centre` to `--hero-edge`), natural height. Left column: the kicker (the current role and the organisation's short name from `cv.json`, "Head of Programme · IDI Uganda", `.over`, `--on-dark-2`); the **h1**, the name "Sinmyung Park, PhD" as a 24px serif line, followed by the Korean name "박신명" (`.mast__ko`, `lang="ko"`, `--font-display-ko`: Georgia, then a self-hosted Gowun Batang subset of the three syllables (`public/fonts/gowun-batang-name.woff2`, OFL), then the platform Hangul serif, in `--on-dark-2`), which is also in the home `<title>` and description so a search in Korean finds the site; the **claim** (`homeClaim` in `src/data/home.ts`, now "A Life of Praxis"), a `<p>` in the serif at up to 100px, so the document outline stays "name, then sections" while the claim is the visual statement; the introduction (`homeDescriptor` in `src/data/home.ts`, which the share image also shows) in the serif at 20px; the actions (the CV download, solid, and "Read the writing", outlined) and the CV PDF note. Right column, from 1000px: the portrait (below). Under 1000px one column, the portrait after the text (on phones too: the claim stays on the first screen). No texture and no scroll cue.
- **Portrait** (home hero): shown only when `public/portrait.jpg` exists at build time (`src/lib/portrait.ts` reads its pixel size for `width` and `height`, so nothing shifts); otherwise the text takes the full width and nothing is left empty. A `<figure>` with a 20px pale mat (`--frame`; 14px under 720px), a soft shadow, at most 420px wide (360px under 1000px); `alt="Portrait of Sinmyung Park"`; a caption strip with one uppercase label in `--frame-ink`: the organisation's short name (`Masthead.astro` still takes an optional second label, a `cv.json` place in a `data-cv-field="place"` span). The file is made only with `npm run portrait` (PUBLISHING.md): EXIF orientation applied, optional crop, at most 1200px, sRGB, JPEG quality 85, every metadata block removed; the gate fails a `portrait.*` that carries EXIF, GPS, XMP, IPTC, ICC or a comment.
- **Home, in order** (client's choice, 2026-12-22: the argument first, not a shorter CV): hero, On paper and in life, Where justice stops, the praxis quote, The work, By the numbers, the latest posts, Contact. Lists of roles, honours, degrees and work under review are not repeated here; they are on /practice/, /research/, /writing/ and /cv/.
- **On paper and in life** (`PaperAndLife.astro`, home only; wording in `src/data/home.ts`; client's request, 2026-12-26): the step between the hero's question and the dissertation's argument, so the argument does not arrive unannounced. A `<dl>` of two (a small serif italic label in `--heading`, one serif sentence at 24px, 20px under 1000px): where rights are written, where they are lived; then one paragraph in Open Sans that leads on. No heading, rule or band of its own. It names no one country's law. One column under 720px.
- **Where justice stops** (`WhereJusticeStops.astro`, home only; content in `src/data/stops.ts`): the dissertation's argument in one drawing. **The argument is not tied to one region** (client's request, 2026-12-26): the claim is the dissertation's general statement (p. 196); the line under it names Western Uganda as the case and quotes p. 193 on the reach. Keep that split elsewhere too: the place belongs to the case, the programme and the dissertation's title, not to the question. A serif sentence (its own words, p. 196), the scope line, then an `<ol>` of three levels (international, national, community) between hairlines: the word "Justice" at 112px (88px under 720px) in `--heading`, whole at the first level and more worn at each, then "What stops it" and "What would carry it" with a term and its definition. The wear is a CSS mask (`--wear-1`, `--wear-2` in `tokens.css`: uneven, slightly tilted bands, never even stripes); the words are `aria-hidden`, the level's name and text say the same. Terms and definitions come from `concepts.ts` (tested); the levels follow the dissertation, pp. 124-125, 183-185 and 189-190, named in the note below. The Skills Trap is left out (the author's decision). Two columns under 1000px (the word on its own row), one under 720px. Static: no motion of its own beyond the section reveal.
- **The work** (`Ways.astro`, home only): Practice, Research and Writing side by side between hairlines, one item each (`.over` label, serif title, one line, the "more" link level at the foot); one column under 860px. From `cv.json`; the piece shown is the first of `selectedWriting`, the others there give the outlets named beside it.
- **Latest posts** (home): the three newest as entries with their summaries. While all three belong to one series (a summary opening "<series>, part N.", `src/lib/series.ts`) the series names the section and the part heads each date; otherwise "Recent posts".
- **Inner masthead** (`variant="page"` / `"post"`; the part of the reference line that repeats the h1 is `aria-hidden`): a deep-blue band in both palettes (no longer pale blue in light): the reference line (small uppercase sans), the title in the serif, sentence case (72px for page titles; posts 48px), the lead in the serif (`--on-dark-2`), then the slot (CV: key facts and the download button). Content starts within about 400px.
- **Key facts** (`KeyFacts.astro`): `<dl>` of four cells (/cv/ only: Role, Organisation, Degree, Nationality, three when `cv.json` has no nationality, with their small sub lines), one equal column each, divided by `--rule` vertical hairlines; each cell shows the value large in the serif with the label beneath in small uppercase sans (the `<dt>` comes first in the source). 2 columns under 1000px (the first cell of each row, `div + div:nth-child(odd)`, has no left rule or padding), one column under 560px. Values from `cv.json` only; a space before each `.facts__sub`.
- **Section** (`Section.astro`): `<section class="sec" aria-labelledby>`; `.sec__head` holds the serif h2 at left (sentence case, `--heading`) and the optional "more" link (uppercase sans, underlined by a 1px border) at right, over a 1px `--rule-strong` rule; `.sec__body` below. `indent` moves the body to the content column.
- **Entries**: `<ol class="entries">`, label column for the date (uppercase sans, `--ink-2`, `<time datetime>`, ranges read "Aug 2026 to present", never a dash), body for title (serif, sentence case as in the CV), org, lead or bullets (Open Sans). `.entry--minor` for one-line items. `Entry`, `ExperienceEntry`, `ReviewEntries`, `DissertationEntry` render rows.
- **Typed table** (`DataTable.astro`, `.tbl`): separate borders with no spacing (pixel-identical to collapsed ones), so each rule belongs to its row; real `<caption>` (usually visually hidden), uppercase sans column heads, `<th scope="row">` first cell in the serif, explicit ARIA roles (`table`, `rowgroup`, `row`, `columnheader`, `rowheader`, `cell`) because it reflows. `.col-meta` 320px (200px under 1000px), `.num` right-aligned uppercase sans. Under 720px each row reflows: row header on its own line, the rest beneath. An empty meta cell (an honour with no awarding body) shows nothing and is announced as "not stated" (visually hidden).
- **Publication rows** (`.tbl--stacked`: the publication tables on /writing/, /research/ and /cv/): still tables, but at every width each row shows a small meta line (the date in uppercase sans, or the status tag, then the outlet in italics) above the serif title (21/30, max 36em); the column heads are visually hidden.
- **Status tag** (`.status`): uppercase sans 11px, 1px `--status-border`; text from data, never colour alone.
- **Notes** (`.note`): data text, any length: Open Sans 13px `--ink-2`, never uppercase. A link to a Wayback Machine snapshot (a piece whose page is gone) is followed by a small "(archived)" in the same style (`.archived`).
- **Dates**: one display form everywhere: "Jul 2026" for a month (entries, tables), "27 Nov 2026" for a day (posts), "2026" for a year (`displayDate` in `src/lib/order.ts`). Outlet names in publication tables are set in italics (`<cite>`), as in the entries; publishers of books are not. Honours are listed newest first on every page (equal years in CV order).
- **Buttons**: `.btn` thin 1px outlined rectangle, uppercase sans label; on hover and focus the ink fills in from the left and the label turns paper. `.btn--solid` is filled and empties the other way. At most one solid per group, inside `<p class="actions">`.
- **Filter** (/writing/ only): a `role="group"` labelled "Filter" in the label column, small `.btn` toggles ("All" and each cv.json group title, long titles at the tighter tracking) with `aria-pressed`; only the pressed one is filled; hover and focus on the others show the row tint and a 2px border, never the fill; in forced colours the pressed one is underlined with a 2px border, and hover and focus on the others take a 1px inner outline instead of the underline. Shown only with JavaScript (`.js`); if `motion.ts` has not marked `<html data-filter="ready">` by `load`, the inline script shows every group and hides the controls. A link to a publication in a hidden group shows All first. A restored filter is announced after `load`. A polite live region announces "N publications shown"; the state is `?group=<slug>` (replaceState), applied before first paint by an inline script after the tables; Back and Forward re-apply the filter the URL names and announce the count.
- **Programme case** (`ProgrammeCase.astro`, /practice/ only; client's request, 2026-12-22): the KOICA-funded programme told once, as The problem, What we did, What changed (serif labels in the label column, prose at the reading measure, hairlines between). /practice/ in order: Overview (the current role only), the case, By the numbers, Recognition, Experience (the IDI Uganda roles by name only, since the Overview and the case tell them; earlier roles with their first line; the rest on /cv/), Tools built with AI, Skills. Do not retell the programme or the awards elsewhere on the page. Its statements restate `cv.json` bullets; the problem restates the dissertation.
- **Figures** (`ProgrammeFigures.astro`, /practice/ and home): a full-bleed band (pale blue in light, near-black in dark); on /practice/ right after the programme case, which leaves the numbers to it, title "By the numbers" over a rule with the context line at right in Open Sans; four figures in the serif in the accent, with Open Sans captions, `--rule` between (2 columns under 1000px). Each figure in `src/data/figures.ts` quotes its exact `cv.json` bullet in `source`; the build fails if the bullet changes or no longer contains the figure. Captions and the context line only restate their source.
- **Contact** (home): a band (pale blue in light); uppercase sans labels, values in the serif at 26px, then the actions.
- **Praxis quote** (`PraxisQuote.astro`, home only): a full-bleed band after Where justice stops, in the figures band's colours (pale blue in light, near-black in dark; `.praxis` joins `.numbers` and `.contact-band` in `tokens.css`). Label "On praxis" in the label column; a compact band (24px above, 28px below; 20/24 under 720px); the quote in the serif (1.125rem, 1.0625rem under 1000px, 1rem under 720px) with a decorative opening mark in the accent hung in the gutter; the closing sentence that names praxis on its own line, italic, in the accent; "Sinmyung Park, About" under it, no rule. The words are the About prose's own; the build fails if they no longer appear there. No JavaScript.
- **Subscribe** (`/writing/subscribe/`, the "Subscribe (RSS)" link on `/writing/`): browsers print a feed as raw XML or download it (and XSLT styling is being removed from browsers), so the link goes to a page with the feed address to copy (`--row-tint`, selects on one click), "Add to Feedly" and "Add to Inoreader" links and the raw `/rss.xml`. A post may not take the slug `subscribe`.
- **Posts**: `PostList.astro` is always in the page (hidden while empty). Post page: the post masthead, then a section "Post" (with "All posts" at right) whose label column holds Published and Language and whose body is `<article class="post" lang>`. Above the article, `PostFold.astro` sets one folded line each (a native `<details>`, no JavaScript, printed open) for "How to cite", on a post with `cite: dissertation` in its frontmatter (the dissertation in APA 7, Chicago author-date and Harvard, Cite Them Right, from the same record and functions as the dissertation page; one click selects a whole citation; a link to the dissertation page for the full text, BibTeX and RIS), and "Series", on a post whose summary opens with "<series>, part N." (`src/lib/series.ts`: every published part in order, the current one marked). After the article: the posts before and after (by part in a series, else by date), then a two-line note on the author with the current role from `cv.json`. Posts therefore do not name the next part in their own text, except one not yet published. Post headings are Open Sans (their length is unknown); code in the platform monospace face on `--row-tint`. Raw HTML is escaped by the sync script and the build walks each post's HTML (`src/lib/html-guard.ts`: allowlisted elements and attributes, URL protocols checked, `img src` only under `/posts/`, heading ids prefixed `section-`). Post images are rebuilt from an allowlist without re-encoding (no location or other metadata), renamed `<slug>-N.ext`, and set as `<img width height loading="lazy" decoding="async">`; an image alone on its line is a block of its own. Smart punctuation is off (`smartPunctuation: false`): posts publish exactly as typed; the site's own prose carries its curly quotes as characters.
- **Touch**: at 1000px and under, a link that stands alone in the bar or footer is 44px high to a finger. From 721 to 960px the bar's descriptor wraps, so it never runs under the links. The layout pass of the check (`LAYOUT_WIDTHS`, 320 to 1280px) fails a page wider than the window and bar text over a link.
- **Links**: inherit colour, 1px underline in `--link-underline`; hover draws a `currentColor` line over it.
- **Focus ring**: `outline: 2px solid var(--focus); outline-offset: 4px` everywhere (ink on the page, the accent on bands and the bar). Never removed, never transitioned. `scroll-padding-top` clears the sticky bar; `scroll-padding-bottom: 24px` keeps a ring at the window's foot whole.
- **Footer**: `--foot-bg` band, Open Sans 13px `--on-dark-2`: "© 2026 Sinmyung Park (박신명)" (the Korean name in `lang="ko"`, from `KOREAN_NAME` in `scholar.ts`, which also gives the home Person JSON-LD its `alternateName`, so a search in Korean finds the site), email, LinkedIn, then the scholarly profiles set in `src/data/links.ts` (ORCID, Google Scholar, ResearchGate; `rel="me"`). ORCID shows its full https iD as the text, with the accessible name "ORCID iD: https://orcid.org/…"; the green iD icon is not drawn (it would be a second accent).
- **About timeline**: a hairline in the gap after the date column with a 7px `--marker` square at each title (ink on the page); a hovered row shows the tint only.
- **Plain lists** (`.plain`): the rule runs the full width; the text keeps the reading measure (`--measure`). `.plain--records` (Training on /cv/) is for one-line records: 52em, so each stays on its line.
- **Tools built with AI** (/practice/ only, between Experience and Skills): one intro sentence (`.tools__intro`) over a `.plain` list, each item a bold name and one or two lines, optionally a screenshot (`.shot`: the `--frame` mat of the About and Research photos, a `--rule` border on the image, a `--font-label` caption in `--frame-ink`, 52em wide). Capability, not a showcase: screenshots only from test mode with test accounts (made with `npm run portrait`, metadata stripped), no real staff, supplier or data names, modest status words ("tested"). The items live in `practice.astro`; the Overview no longer repeats them. The monitoring portal shows its approved 2027 mockup, with sample numbers and no indicator names.

## Behaviour

- JavaScript: the inline head script in `Base.astro` (`.js`, `.still`, transition names), `src/scripts/theme.ts` (from `Header.astro`) and `src/scripts/motion.ts` (both inline, `assetsInlineLimit`), and on /writing/ the filter's pre-paint script; budget 10KB. Notes on the inline scripts live in Astro comments beside them, not in the shipped code.
- `Base.astro` props are fixed: `{ title: string; description: string; lang?: 'en' | 'ko' }`; page-specific head metadata goes into its named slot `head` (see Search and scholarly metadata). Every page: skip link to `#main`, one `h1` (its accessible name the plain title), `lang` on `<html>`, `nav aria-label="Main"`.

## Motion

**Principles.** Motion serves the content and is never needed to read anything. Reduced motion turns all of it off (a global rule in `base.css`, and `motion.ts` hides nothing). With JavaScript off or failed, everything is visible from first paint and figures show final values; anything hidden is hidden only by a class `motion.ts` adds while motion is allowed, under `@media screen`, with nets (try/catch around every pass and callback, `beforeprint`, `--reveal-safety`, `:focus-within`, `:target`, reduced motion switched on mid-visit: reveal, disconnect, drop `.condensed`, `.glide`). Only `opacity`, `transform` (`translate`, `scale`), background size and colour animate: no layout shift (CLS 0 measured). Finite: nothing loops; the longest run is the masthead entrance, about 1s, once. One dominant motion at a time. CSS first; no libraries; JavaScript 10KB per page at most. Focus rings are never transitioned or covered.

**Tokens** (`tokens.css`): `--dur-1` 150ms, `--dur-2` 250ms, `--dur-3` 450ms, `--dur-count` 900ms, `--stagger` 80ms, `--cascade` 40ms; `--ease` (quart out), `--ease-pop` (timeline markers); `--dur-reveal` 900ms and `--ease-reveal` (gentle start, soft landing: timed reveals), `--ease-scrub` (ease-in-out, Apple's `0.4, 0, 0.6, 1`: scroll-linked reveals), `--rise` 24px; `--reveal-ahead` 32px, `--scrub-range` 240px, `--reveal-safety` 1500ms, `--count-from` 0.2, `--timeline-tip` 120px; `--bar-h` 76px, `--bar-tuck` 8px.

| effect | values | without support / JS / with reduced motion |
|---|---|---|
| Masthead entrance (every page) | the kicker or reference line (home: and the name line) fade up 8px; the words of the title (home: of the claim) rise out of their masks one `--stagger` apart (index set at build time; from the fourth word together); the lead at 320ms; the portrait at 400ms; key-facts cells from 400ms one `--cascade` apart, then the actions; done by about 970ms | static; skipped under `.still` (landing at a #fragment, arrival by view transition); a reload plays it |
| Condensed bar (721px up) | past the masthead it tucks up `--bar-tuck`, contents re-centre, a second hairline; `--dur-2` | full height |
| Section reveal | below the fold only. With view timelines (Chrome, Edge, Safari 26): the title's parts and the body (unless it holds a cascading list) fade and rise `--rise` with the scroll itself, over the first `--scrub-range` each travels up the window (shortened near the foot of the page so the end is always reachable; `--ease-scrub`, fill both), then stay shown once finished; the title rule draws when the section is reached. Without: the rule draws, the title rises `--rise` over `--dur-reveal` (`--ease-reveal`) after `--dur-1`, the body one `--stagger` later | visible |
| Row cascade, tint and marker | with view timelines each row fades and rises 12px with the scroll over its first `--scrub-range`, then stays shown; without, rows fade over `--dur-reveal` one `--cascade` apart from `--dur-1`, the step capped at `--dur-3`; hover and focus tint, a 2px marker (ink on the page, brass on dark) slides in 4px | visible; tint without motion |
| Figures (/practice/, home) | at 20% in view: rules draw, figures count up over `--dur-count` one `--stagger` apart (after the entrance), captions follow; screen readers get the final values | final values |
| About timeline | grows with scroll (`view()`), its tip `--timeline-tip` above the window's foot; markers pop; else a one-time draw | drawn |
| Reading progress | 2px line in `--bar-accent` along the top of the bar, `scroll()` timeline | absent |
| Buttons | fill from the left and invert over `--dur-2` on hover and focus; solid empties | instant |
| "More" links | nudge 3px on hover (at once on focus) | none |
| Filter relayout (/writing/) | shown groups' titles and rows fade up 8px over `--dur-3`, one `--cascade` apart, capped at `--dur-2` (Web Animations) | instant; the filter itself always works |
| In-page links | `scroll-behavior: smooth` from the first key or pointer press (`.glide`; a #fragment on arrival jumps); focus moves to the target, also on a second click of the same link; titles land 8px below the bar | instant jump, focus still moves |
| Page | cross-document view transition, `--dur-2`; the bar holds still, the title morphs over `--dur-3`; the root's page ground shows between snapshots | plain navigation |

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
| every page | `<title>` ("Subject \| Sinmyung Park, PhD"), a meta description of 120 to 160 characters, `<link rel="canonical">` from `site` with the trailing slash GitHub Pages serves (none on the 404 page), `lang="en-GB"` on `<html>` (`ko` for a Korean post; the dissertation abstract keeps `en-US`), Open Graph with the share image `/og-image.jpg` (1200x630, drawn by `npm run og:image` from the home hero's parts: deep-blue ground, kicker, name, claim, descriptor, the portrait in its mat with the organisation and place; re-run it after changing any of those; `og:image:alt`, `twitter:card` `summary_large_image`) |
| icons | `/favicon.svg` (the `#111111` ground with "SP" drawn as brass strokes, no font needed), `/favicon.ico` (the same at 32px), `/apple-touch-icon.png` (180px) |
| `/404.html` | the page GitHub Pages serves for an unknown address: inner masthead and links home, to Writing and the CV; `noindex`, not in the sitemap |
| `/` | JSON-LD `WebSite` and `Person` (name, PhD, current role and organisation, universities, `knowsAbout`, `sameAs` from the set profiles and LinkedIn) |
| `/research/dissertation/` | Google Scholar tags (`citation_title`, `citation_author`, `citation_publication_date`, `citation_dissertation_institution`, `citation_pdf_url`, `citation_abstract_html_url`, `citation_language`, `citation_doi`, `citation_author_orcid`, `citation_keywords` from `src/data/concepts.ts`), Dublin Core (`DC.title`, `DC.creator`, `DC.issued`, `DC.publisher`), JSON-LD `Thesis` (with `sameAs` for copies elsewhere and `keywords`, the concept terms the page shows). No `citation_` tag on any other page. Beside it, `park-2026-justice-that-does-not-travel.ris` (built by the page's `.ris.ts` endpoint from the same record). |
| `/writing/` | JSON-LD `ItemList` of `Article`s from `cv.json`'s published groups; work under review is never listed |
| `/writing/<slug>/` | `<title>` from the post's `searchTitle` when set (what people search for; the page and `og:title` keep `title`), `og:type` `article` with `article:published_time`, the post's own share image (`/posts/<slug>/share-<hash>.jpg`, drawn by `scripts/share-images.mjs` during `npm run refresh`: deep-blue ground, series and part, title, portrait, name; `/og-image.jpg` when there is none), JSON-LD `BlogPosting` (headline, description, author, date, language, image, and the series and part) |
| `/sitemap.xml`, `/robots.txt` | every page (from the page files and the posts; never a 404 or 500 page) and the dissertation PDF, no `lastmod`; robots allows all and names the sitemap |

- **JSON-LD repeats only visible facts.** Every string in it (other than `@id`, URLs that the site links to, dates the site shows as `Jul 2026`, and the codes `inLanguage` and `encodingFormat`) must occur in the visible text of the site. Nothing personal beyond what the pages show: no address, phone or email. It is serialised by `serializeJsonLd` (`<`, `>`, `&`, U+2028 and U+2029 as `\u` escapes), in `<script is:inline type="application/ld+json">`, which is data, not script: it counts towards neither the JavaScript budget nor the script allowlist.
- **The dissertation page** (`src/pages/research/dissertation/index.astro`): the post masthead (the title is long), Abstract (`.prose`, `lang="en-US"`, exactly as the author wrote it), Full text (the PDF on this site, then copies elsewhere, then a DOI when one is set), Key concepts (the seven original analytic terms of `src/data/concepts.ts`, each the author's own definition from Chapter 1, pp. 18-19, with the page of its definition and the chapter and pages that develop it; a `<dl>`), How to cite (APA 7, Chicago author-date, BibTeX, one click selects a whole citation; no JavaScript; then a link to the RIS file). The CV's education entry links the doctoral dissertation's title here; the About page's Profile section has a "The dissertation" link. The PDF sits in the same folder as the page, as Google Scholar requires. Its content is wrapped in `[data-still]`, which `motion.ts` never marks for a reveal or cascade, so a renderer that runs JavaScript but never scrolls sees everything. The `<title>` is the short title plus "(PhD dissertation)"; `citation_title` carries the full title. The Research and home entries link their dissertation title here (`DissertationEntry`).
- **The PDF** (`public/research/dissertation/park-2026-justice-that-does-not-travel.pdf`) is committed. Rebuild it with `npm run dissertation:pdf` (`dissertationPdf` in `site.local.json`): pages unchanged, metadata set (Title, Author, Subject, `/Lang en-US`, no producer or creator), verified, and `src/data/dissertation.json` (size, pages, SHA-256, title page facts, abstract) regenerated. Never edit that JSON by hand. The PDF is not tagged, so its link carries the "not tagged" note.
- **Adding or removing links later**: edit `src/data/links.ts` only. `profiles` (ORCID, Google Scholar, ResearchGate) appear in the footer, in a Profiles section on `/research/` and in the `Person` `sameAs`; `dissertationCopies` appear under Full text and in the `Thesis` `sameAs`; `dissertationDoi` appears under Full text when set. Set a URL to `null` and it disappears everywhere, with no placeholder.

## Public CV PDF

`public/cv/Sinmyung-Park-CV.pdf` (the "Download CV (PDF, 3 pages, …)" link: page count and size read from the committed file at build time, `src/lib/pdf-facts.ts`; its note links "The CV page" to /cv/, the accessible version) is committed; the Astro build only copies it and never needs Word. Rebuild it by hand after the CV changes: `npm run cv:pdf` (python-docx, pymupdf and Microsoft Word on macOS; Python from `$CV_PYTHON`, else `cvPython` in `site.local.json`, with no default path; the scripts' usage lines write it `<cv python>`), then `npm run cv:check` (re-runs the checks and renders the pages to `.superpowers/shots-cv/` to look at).

- `scripts/build_public_cv.py` imports the private CV source (`cvSource` in `site.local.json`, or `--cvsrc`) read only, changes a copy in memory, runs its `build_cv.build("detailed", ...)` (the long version: full publication list, training, volunteer work; its References line is only "Available on request."; chosen by the client on 2026-11-30) inside Word's sandbox folder, converts with its `topdf.applescript`, and rewrites the PDF metadata. The `.docx` never enters `public/`; the source folder is compared before and after.
- Always removed: the phone number, and the private place name in the contact line (places in workplace fields are kept as written). The first contact line becomes `Country  ·  email  ·  linkedin` from the CV's own line, so a new email flows through; any other shape of that line stops the build.
- Removed only when its `site.privacy.json` flag is false: the nationality line, military service, AI-tool mentions (the rules in `scripts/cv_privacy.py`, shared with `export_cv.py`). All three are shown as of 2026-11-28.
- Metadata: Title "Sinmyung Park, PhD: Curriculum Vitae", Author "Sinmyung Park", `/Lang en-GB`, title shown in the title bar; no subject, keywords, creator, producer or XMP. The build fails if the PDF is not 2 to 4 pages, or has a fragment of the CV's phone number anywhere in the file or any phone-like string (`+` and digits) in its text, the town in a contact line, an account name or path, attachments, layers or annotations.
- Accessibility: real text in Garamond, but not tagged. Word's AppleScript `save as ... format PDF` prints through macOS Quartz and has no option for a tagged export; Word's "Best for electronic distribution and accessibility" is a dialog-only choice that sends the document to a Microsoft online service.

## Do not

- Do not set long strings (publication, dissertation or programme titles, notes, post headings, context lines) in uppercase; uppercase sans is for short labels only. Do not set serif text in uppercase (the bar name is the one exception) or track it.
- Do not add font files: the serif is a system face; Open Sans is the only download.
- Do not show a portrait that was not made by `npm run portrait`.
- Do not fade text below AA: every text colour has a row in the contrast table.
- Do not add a second accent (no orange, terracotta or cream); do not use the accent on the page ground, only on the bar and the bands.
- Do not write colour, font, duration or easing literals outside `src/styles/tokens.css`.
- Do not make external requests from site code or built output (fonts, scripts, analytics, embeds, images from other hosts). The sole exception is the Cloudflare Web Analytics beacon injected by Cloudflare at the edge (see `PUBLISHING.md`, "The domain and Cloudflare").
- Do not add JavaScript beyond the head script, `src/scripts/theme.ts`, `src/scripts/motion.ts` and the filter's pre-paint script.
- Do not use colour as the only signal of state.
