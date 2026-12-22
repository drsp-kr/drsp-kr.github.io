# Publishing

For a maintainer or an assistant. The client's own how-to, in Korean, is kept with his private notes, outside this repository (it names his local folders).

## Two repositories

- **This repository is the private source. It is never pushed and never gets a remote.** This repository's history is never published. `npm run check` (full history) fails on it by design. `npm run publish` refuses to run while this repository has any remote, and `npm run publish:init` installs a pre-push hook here that refuses every push. Never run `gh repo create --source .`, `git remote add` or `git push` in this folder.
- **The publishing checkout** is a second local repository (`publishDir` in `site.local.json`, required: there is no default; by convention a sibling of this folder named `<this folder's name>-publish`). It holds only the publishable files of this repository's HEAD (exported with `git archive`), with its own history: one clean root commit, then one commit per publication, all made with the neutral identity `publishIdentity`. It is the only repository that is ever pushed, to the public repository `drsp-kr/drsp-kr.github.io`. It is marked by `.git/drsp-publish-checkout.json`; the tools refuse to sync into, or delete from, a folder without that marker, the home folder, this repository, anything inside it or any folder that contains it. Its `node_modules` is a link to this repository's (git-excluded), used only for the local build of the full check.

## Local settings (`site.local.json`, git-ignored)

| Key | Meaning |
|---|---|
| `cvSource`, `postsDir`, `attachDir` | the private CV source folder, the posts folder and the attachments folder of the notes (read only) |
| `cvPython` | the Python interpreter of the CV tools (with pymupdf and python-docx); `$CV_PYTHON` overrides it. Required for the CV PDF, its check, the PDF text in the gate and `npm run test:py`; there is no default path |
| `dissertationPdf` | the dissertation source PDF the committed PDF was built from. Without it, refresh says "학위논문 PDF: 원본 위치(dissertationPdf)가 site.local.json에 없어 확인하지 못했습니다" (freshness not checked; publishing is not blocked) |
| `publishDir` | the publishing checkout (required; absolute path) |
| `publishIdentity` | `{ "name": "Sinmyung Park", "email": "<id>+<login>@users.noreply.github.com" }` |

The email must be the account's GitHub noreply address: GitHub, Settings, Emails, with "Keep my email addresses private" on, shows it. The tools refuse an address that is not of that form, that equals this machine's git identity, or that contains the computer's account or host name. Never put the real id or login in a tracked file.

## Commands

| Command | What it does |
|---|---|
| `npm run refresh` | `export_cv.py` (CV source to `src/data/cv.json`), then `sync-posts.mjs` (public posts from the vault), then reports whether the CV PDF and the dissertation PDF are older than their sources. Prints what changed against the last commit (posts added, updated, taken down by title; CV data changed, by field name only). Commits nothing. |
| `npm run preview:site` | builds and serves the site on `127.0.0.1` on a free port from 4400 (4321 is left alone) and prints the address. Ctrl+C stops it. |
| `npm run publish` | refresh, the day-to-day check, then the summary of what will change on the live site; stops there. |
| `npm run publish -- --yes` | the same, then commits the refreshed generated files here, updates the publishing checkout, commits there with the neutral identity, runs the full check there (must print `PASSED FOR PUBLISHING`) and pushes. Without a remote in the checkout it stops after the check and says the site is not published yet. |
| `npm run publish -- --dry-run` | refresh, check and summary only; never commits or pushes. |
| `--allow-stale-pdf` | publish although a PDF is older than its source (otherwise a stale PDF stops `--yes`). |
| `npm run publish:init` | once: creates the publishing checkout with one clean root commit of HEAD, installs its pre-push hook (and the refusing hook here) and runs the full check on it. Never pushes. Refuses until `publishIdentity` is real, and refuses uncommitted changes here. If the check fails, it deletes the checkout it made. Once the site has been published (a record in this repository's `.git/drsp-published.json`, written after every successful push), it refuses unless given `-- --new-history` (only for the leak procedure below). |
| `npm run publish:recover` | after a publication, when the publishing checkout is gone: clones the public repository (the recorded remote) into `publishDir`, writes the marker, sets identity, ignore list and hooks, refuses a history with another identity or extra headers, and runs the full check. Never pushes or commits. |
| `npm run portrait -- <image> [--crop x,y,w,h]` | makes `public/portrait.jpg`, the portrait in the home hero (see below). |
| `npm run approved:hash` | for each document in `site.approved-documents.json`: still the registered file, or its new SHA-256 and what to edit. Changes nothing. |
| `npm run og:image` | redraws `public/og-image.jpg` (the link-preview image, 1200x630) from the home hero's parts: the claim in `src/data/home.ts`, the current role in `src/data/cv.json`, the portrait. Run it after changing any of them and commit the JPEG (and remove an old `og-image.png`). |
| `npm run share-images` | draws the link-preview image of each post whose image is missing or out of date (`public/posts/<slug>/share-<hash>.jpg`). `npm run refresh` and `npm run publish` run it by themselves; the publishing check accepts only the image that the published post's text gives. |
| `npm run cv:pdf` | rebuilds `public/cv/Sinmyung-Park-CV.pdf` (needs Microsoft Word) and records its sources' hashes in `site.pdf-sources.json`. |
| `npm run dissertation:pdf` | rebuilds the dissertation PDF and `src/data/dissertation.json`, and records the source's hash. |
| `node scripts/pdf-sources.mjs status` / `record cv\|dissertation` | shows PDF freshness / records the current sources as those of the committed PDF (only when you know it is current). |

## The portrait

The home hero shows `public/portrait.jpg` when the file exists at build time (and no portrait when it does not: the text then takes the full width). Make or replace it only with:

```
npm run portrait -- <image> [--crop x,y,w,h]
```

It reads a JPEG, PNG, HEIC, WebP, TIFF or GIF (anything else is refused and nothing is written), applies the photo's EXIF orientation, cuts the optional crop box (left, top, width, height, in pixels of the upright image), scales to at most 1200px on the long edge (never up), converts to sRGB, writes JPEG quality 85 and then removes every metadata block (EXIF, GPS, XMP, IPTC, ICC, comments). The re-encoding uses macOS's built-in `sips`; nothing is installed. The pre-publish gate fails a `public/portrait.*` (and `portrait.*` in the built site) that carries any metadata, so a photo copied in by hand is caught. Aim for a portrait frame of about 4:5, centred on the person; look at the result before committing it, and check that nothing else in the frame (a label, a watermark, other people) is left in. The current portrait was made with `--crop 270,190,640,800` from the supplied 1064x1064 image (640x800).

## What `npm run publish -- --yes` does

1. Stops if this repository has a remote, if `publishDir` is not set, if the publishing checkout is missing although a publication is on record (a distinct message pointing to `npm run publish:recover`), or if there are uncommitted changes other than generated files (`src/data/cv.json`, `src/content/posts/`, `public/posts/`, the PDFs, `src/data/dissertation.json`, `site.pdf-sources.json`).
2. `npm run refresh`. A failed CV export, posts that cannot be fetched, missing packages, or a post that could not be taken down stop the run, each with its own message. **A post that fails validation (date, slug, title, summary, a missing or unsafe image, an unsafe link) is skipped**, named with a Korean hint, and the rest proceeds, as the sync already treats it as not published (a published post that becomes invalid is taken down, and the summary shows that). A post whose `draft` is missing or not the plain `false` is named with the hint "`draft: false`라고 적어야 올라갑니다". A stale PDF stops `--yes` unless `--allow-stale-pdf`.
3. `npm run check -- --head-only` (build, built site, working tree and index, hygiene, accessibility). Any error stops the run; the Korean message says which kind: packages not installed (`npm ci`), the build failed, no Chromium for the accessibility pass (`npx playwright-core install chromium`), an approved document changed (`npm run approved:hash`), or anything else the check found. A post the sync took down (deleted from the working tree, still in the index) is not an error.
4. The summary against what is published: the checkout's `origin/main` (fetched first) when it has a remote; before the first push, the checkout's last commit (or nothing). If `origin/main` is not the last commit pushed from the checkout (recorded in its `.git/drsp-publish/pushed`; without that record, if it is not in the checkout's history), the remote was changed elsewhere: the run stops before committing anything (see below). Pages are compared by the hash of each built HTML page (recorded in the checkout's `.git/drsp-publish/` at each publication); posts by title; CV data by changed field names, never values; PDFs as changed or not. Nothing changed: it says so and exits 0.
5. Stops here without `--yes`.
6. Commits the generated files in this repository (`git add -A` on the generated folders and files, so a deletion already staged or already gone cannot fail it).
7. Exports HEAD into the checkout (adds, updates and deletes files; `.git`, `node_modules`, `dist`, `.astro` untouched). The export refuses a tracked `.gitattributes` with `export-subst`, `ident` or `filter`, and checks every exported file's hash against its committed blob (so no attribute, from anywhere, can write the source commit's identity into a file). The commit is made by plumbing, so that **the published commit's tree is the source commit's tree (the same tree id)**: the source tree and its blobs (never a source commit or ref) are copied into the checkout's object store, `git commit-tree` makes the commit with the neutral identity (no hooks, no templates, no attributes, ignore rules or index involved; `--no-gpg-sign`; UTF-8, so no `encoding` header), and the commit object is checked before the branch moves: only the `tree`, `parent`, `author` and `committer` headers, the expected tree, parent and identity, and the message byte for byte. Then `HEAD^{tree}` must equal the source tree and every file on disk must equal its blob (content and executable bit, no extra file). The checkout is made with an empty template (`git init --template=`), and every run removes every hook in it except the tool's `pre-push`. Before any of this the tool removes from its own environment, and from every child process's, each `GIT_*` variable except `GIT_SSH`, `GIT_SSH_COMMAND`, `GIT_SSH_VARIANT`, `GIT_ASKPASS`, `GIT_TERMINAL_PROMPT`, `GIT_TRACE*` and `GIT_CURL_VERBOSE` (so `GIT_DIR`, `GIT_COMMON_DIR`, `GIT_WORK_TREE` and the like cannot point it at this repository), checks that the checkout's git directory is its own `.git` (not this repository's, no alternates), and checks (and if missing, reinstalls) the refuse-all pre-push hook here. Every git command the tools run, and the checkout's hook, sets `GIT_NO_REPLACE_OBJECTS=1` and `GIT_GRAFT_FILE=/dev/null/no-grafts` (a path that can never exist: no grafts are read, and git prints no deprecation hint), so replace refs and grafts cannot change what is read. The checkout's commits carry UTC dates (`+0000`), never this computer's time zone. Then it builds in the checkout (its `node_modules` link is replaced if it points elsewhere, as after moving this folder) and runs `scripts/check.mjs` on it with every check: the gate's full mode scans every local branch and tag of the repository it runs on (blobs, messages, identities, tag objects), so here all of the checkout's history. The run passes only when the exit status is 0 and the last line is `RESULT: PASSED FOR PUBLISHING`. A failure, or a check that stops with an error, undoes a commit made in that run and returns the checkout to `origin/main` when one exists; the message says whether this run made a commit. Every commit in the checkout must carry the neutral identity and only the four headers, or nothing is pushed.
8. `git push origin HEAD:refs/heads/main` from the checkout. Its pre-push hook refuses anything but a commit pushed to a branch (tags, annotated or not, so an annotated tag's tagger never leaves; other refs; branch deletions), commits whose author or committer is not the neutral identity, commits with any header but `tree`, `parent`, `author` and `committer` (a signature, `mergetag`, `encoding` or anything unknown), and runs `scripts/check.mjs --repo --range` on the rest (`--ref` on the whole pushed history for a new branch or when the remote holds a commit the checkout does not, as after a replaced history). The checkout's `core.hooksPath` is the relative `.git/hooks` (set locally, so a global setting cannot skip it, and it survives moving the folder); the hook finds the checkout where git runs it and refuses to run in a folder without the marker. The hook is the last safeguard: **never use `git push --no-verify`, `git -c core.hooksPath=…`, or a GUI git client with hooks turned off in the publishing checkout.** To delete a branch on GitHub (the hook refuses deletions), use the repository's Branches page on github.com. Then it records the publication (remote address and dates in this repository's `.git/drsp-published.json`; the pushed commit in the checkout's `.git/drsp-publish/pushed`) and prints the site address; GitHub takes a minute or two to deploy. A push the remote rejects (`[rejected]`, `fetch first`, `non-fast-forward`) gets the "changed elsewhere" message, not the network one.

When the client says "글 올려줘": run `npm run publish`, tell him the Korean summary, and run `npm run publish -- --yes` if it shows only what he asked for. If it shows anything else (another post taken down, CV changes, site code), ask him first.

## Generated files that are committed

So that GitHub can build the site with no private input: `src/data/cv.json`, `public/cv/Sinmyung-Park-CV.pdf`, `public/research/dissertation/*.pdf`, `src/data/dissertation.json`, the synced posts in `src/content/posts/` and `public/posts/`, and `site.pdf-sources.json` (hashes only).

## The deploy workflow

`.github/workflows/deploy.yml` builds with `npm ci && npm run build` on Node 26 and deploys with `actions/upload-pages-artifact` and `actions/deploy-pages`, on a push to `main` or by hand. The build job has `contents: read` only; the deploy job `pages: write` and `id-token: write`. The gate is not run there: its strongest checks need the private inputs, and anything it could catch would already be public when it runs. The protection is local: the full check on the checkout before every push, and its pre-push hook.

## First publication (run once, only after the client's explicit instruction)

Before asking, remind the client that a public site can be copied by search engines and archive sites and is hard to take back. Do not start without his clear "공개해".

1. In `site.local.json` here, set `publishIdentity.email` to the real noreply address (`<id>+<login>@users.noreply.github.com`) of the `drsp-kr` account, and check that `publishDir`, `cvPython` and (if known) `dissertationPdf` are set. If `dissertationPdf` is set and the committed PDF is current, `node scripts/pdf-sources.mjs record dissertation` records it: that modifies the tracked `site.pdf-sources.json`, so commit it before step 2.
2. Here: `git remote -v` prints nothing; `git status` is clean (`site.local.json` is git-ignored and may change freely; anything tracked is committed first); `npm test` and `npm run test:py` pass.
3. `npm run publish -- --dry-run`, read the summary, then `npm run publish -- --yes`: with no checkout yet it commits any refreshed generated files here and stops, saying the site is not published.
4. `npm run publish:init`. Expect `RESULT: PASSED FOR PUBLISHING` and the Korean line saying the checkout was made. Check, with `P` set to the checkout:
   `git -C "$P" rev-list --count HEAD` prints `1`;
   `git -C "$P" log --format='%an <%ae> | %cn <%ce>'` prints one line with the neutral identity on both sides.
5. `gh auth status` shows the `drsp-kr` account. Create the public repository **empty** (no README, licence or .gitignore: those would be commits this tool did not make, and the first push would be refused), without pushing: `gh repo create drsp-kr/drsp-kr.github.io --public --description "Personal website of Sinmyung Park, PhD"` (no `--source`, no `--push`, no `--add-readme`, `--license` or `--gitignore`).
6. Set the Pages source to GitHub Actions: `gh api -X POST repos/drsp-kr/drsp-kr.github.io/pages -f build_type=workflow` (if Pages already exists: `gh api -X PUT repos/drsp-kr/drsp-kr.github.io/pages -f build_type=workflow`; or Settings, Pages, Source: GitHub Actions).
7. Add the remote in the checkout only: `git -C "$P" remote add origin https://github.com/drsp-kr/drsp-kr.github.io.git`. Then `git remote -v` here still prints nothing. If git needs credentials: `gh auth setup-git`.
8. Check that Pages is set to Actions: `gh api repos/drsp-kr/drsp-kr.github.io/pages --jq .build_type` prints `workflow`. The push includes `.github/workflows/deploy.yml`, which GitHub accepts over HTTPS only from a token with the `workflow` scope. Check: `gh auth status --hostname github.com --json hosts --jq '.hosts["github.com"][] | select(.active) | "\(.login): \(.scopes)"'` must print `drsp-kr:` followed by a scope list that includes `workflow`. If `workflow` is missing: `gh auth refresh --hostname github.com --scopes workflow`, then check again. (A fine-grained token shows no scopes; it needs the repository permission "Workflows: Read and write" instead.)
9. `npm run publish -- --yes`. It runs everything again, then the pre-push hook, then pushes. Expect `올렸습니다. 사이트 주소: https://drsp-kr.github.io/`.
10. Verify the identities on GitHub itself: `gh api --paginate repos/drsp-kr/drsp-kr.github.io/commits --jq '.[] | "\(.commit.author.name) <\(.commit.author.email)> | \(.commit.committer.name) <\(.commit.committer.email)>"' | sort -u` prints one line, the neutral identity on both sides; `gh api repos/drsp-kr/drsp-kr.github.io/tags --jq length` prints `0`; `gh api repos/drsp-kr/drsp-kr.github.io/branches --jq '.[].name'` prints only `main`.
11. `gh run watch --repo drsp-kr/drsp-kr.github.io` until the deploy succeeds, then open every page of the site (https://sinmyungpark.com/) and both PDFs.

## When something goes wrong

- The push failed (network, login): run `npm run publish -- --yes` again; the prepared commit is pushed then.
- **The remote was changed elsewhere** ("GitHub 저장소가 다른 곳에서 바뀌었습니다"): someone edited a file or added a README on github.com, or the repository was not created empty. Never edit anything on github.com. Do not retry. Look at what changed there (`git -C "$P" log origin/main --not HEAD` and `git -C "$P" show origin/main`); if nothing there must be kept, overwrite it from the checkout: `git -C "$P" push --force origin HEAD:refs/heads/main` (the pre-push hook checks every commit the remote does not have; the commits the remote already had were checked when they were first pushed; the next `npm run publish` records the force-pushed commit as pushed). Then `npm run publish -- --yes` as usual. If something there must be kept, bring that change into this repository by hand first, then force-push as above.
- The full check failed on the checkout: a commit made in that run was undone, and the checkout went back to `origin/main` if it had one. If the message says no commit was made in this run and no remote exists yet, the checkout's last commit stays unchecked: the next run's full check and the pre-push hook keep it from being pushed. Fix the cause here and publish again.
- **The checkout was lost after the first publication** ("공개용 폴더가 없어졌습니다"): if it was moved, move it back or set `publishDir` to where it is now (the next run sets its hook and links again). If it was deleted: `npm run publish:recover` clones the public repository into `publishDir`, sets it up and runs the full check; then publish as usual. Do not re-run `publish:init` (a new root commit would not fast-forward; it refuses anyway). Without a publication record (`.git/drsp-published.json` here), recover by hand: `git clone https://github.com/drsp-kr/drsp-kr.github.io.git "$P"`, write the marker `{"createdBy": "scripts/publish-checkout.mjs"}` to `"$P/.git/drsp-publish-checkout.json"`, run `npm run publish`.
- **The site or the publishing folder was moved or renamed**: set `publishDir` to the new place; the next `npm run publish -- --yes` replaces the checkout's `node_modules` link and rewrites its hook with the new paths.
- **The dissertation PDF was rebuilt** (`npm run dissertation:pdf`): its hash no longer matches `site.approved-documents.json`, so the check fails (rule `approved-hash`, and its text is scanned with the generic patterns again). `npm run approved:hash` prints the new hash. Either restore the registered file: `git checkout -- public/research/dissertation/park-2026-justice-that-does-not-travel.pdf src/data/dissertation.json`; or, only after the client confirms again (his decision was for the file with the registered hash), put the new SHA-256 into `site.approved-documents.json` and commit it by hand with the new PDF. Any PDF-library warning on the new file still blocks it.
- **Packages missing** ("필요한 꾸러미(node_modules)가 설치되어 있지 않습니다"): `npm ci` here.
- `scripts/install-hooks.sh` (the gate's pre-push hook for this repository) is superseded: this repository is never pushed, and `publish:init` (and every `npm run publish -- --yes`) replaces that hook with one that refuses every push, after pinning this repository's own `core.hooksPath` (relative `.git/hooks`) so a global setting cannot redirect it. The full check here says so ("Pre-push hook: installed, refuses every push").

## If something private is found after publication

A published value cannot be fully recalled: forks, clones, GitHub's own caches and views of old commits, search engines and archive sites may keep it. Act at once, in this order.

1. Remove the value at its source (the CV source, the vault post, or this repository), then `npm run publish -- --yes`, so the live site stops showing it within minutes.
2. Change the value itself where possible (for example a phone number or an email address) and tell the client which ones cannot be changed.
3. Replace the public history, because the old commits still hold the value. Never bypass the hook for this (no `--no-verify`).
   1. Move the old checkout aside: `mv "$P" "$P.leaked"`.
   2. `npm run publish:init -- --new-history`: a new checkout with one clean root commit of the fixed HEAD, fully checked (`PASSED FOR PUBLISHING`).
   3. Either replace the history in place: `git -C "$P" remote add origin https://github.com/drsp-kr/drsp-kr.github.io.git`, then `git -C "$P" push --force origin HEAD:refs/heads/main` (the hook sees that the remote's commit is not in the new checkout and checks the whole new history, which the clean root passes);
   4. or delete and recreate the repository: `gh repo delete drsp-kr/drsp-kr.github.io` (needs the `delete_repo` scope: `gh auth refresh --hostname github.com --scopes delete_repo`), then the first-publication steps 5 to 11 with the new checkout.
   5. Check with step 10 of the first publication, then delete `"$P.leaked"`.
4. Ask GitHub Support to purge cached views and unreachable commits of the repository (old commit URLs stay reachable by id until they do), and check that no fork exists (`gh api repos/drsp-kr/drsp-kr.github.io/forks --jq length`).
5. Request removal from search engines (Google Search Console, "Removals" and "Refresh outdated content"; Bing Webmaster Tools, "Content Removal") and from the Internet Archive (an exclusion request to the Wayback Machine).
6. Write down, with the client's private notes, what leaked, when, and what was done.

## The domain and Cloudflare

- **Address and redirects**: the site is served at the apex `https://sinmyungpark.com/` (`site` in `astro.config.mjs` is already set to this value). `http://sinmyungpark.com/`, `https://www.sinmyungpark.com/` and `https://drsp-kr.github.io/` all redirect (`301`) to `https://sinmyungpark.com/`.
- **Cloudflare**: Cloudflare is the registrar and DNS provider, with proxying (orange cloud) on in front of GitHub Pages as the origin. Active settings: SSL mode `Full`, Always Use HTTPS on, Minimum TLS `1.2`, DNSSEC on, and Email Address Obfuscation off.
- **Security headers**: GitHub Pages cannot set custom response headers, so Cloudflare attaches six headers to all requests through **Rules → Transform Rules → Modify Response Header**, rule `Security headers`:
  - `Strict-Transport-Security: max-age=31536000`
  - `Content-Security-Policy`: `default-src 'self'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://cloudflareinsights.com; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests`
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- **Inline scripts and styles**: `'unsafe-inline'` in the CSP is required for the site's inline scripts (theme switching and the filter's pre-paint script) and inline styles.
- **Web Analytics**: Cloudflare Web Analytics (RUM) is on with automatic setup (2026-11-30, at the client's instruction). Cloudflare injects `static.cloudflareinsights.com/beacon.min.js` into response HTML; the script is not in this repository or `dist/`, and it uses no cookies.
- **CSP updates and HSTS caution**: any new external resource will be blocked by the CSP until `Content-Security-Policy` is updated in the `Security headers` rule; if a change causes problems, turn that rule off to revert. HSTS stays cached in browsers for one year (`max-age=31536000`), so never turn HTTPS off.
- **Reconfiguring the domain (reference)**: if the domain must be set up again, the client sets the DNS records at the registrar (check GitHub's current "Managing a custom domain for your GitHub Pages site" page first): for the apex, `A` records to `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` and `AAAA` to `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153`; for `www`, a `CNAME` to `drsp-kr.github.io`. With deployment by GitHub Actions, GitHub ignores `public/CNAME`: set the domain in Settings, Pages (or `gh api -X PUT repos/drsp-kr/drsp-kr.github.io/pages -f cname=sinmyungpark.com`), tick "Enforce HTTPS", and keep the domain verified on the account (Settings, Pages, verified domains) to prevent takeover.

## A taken-down post

Taking a post down removes it from the live site within minutes, but it stays in the public repository's history (every old commit is public on GitHub) until the history is replaced, and search engines or archive sites may keep copies. If the post must disappear completely, follow "If something private is found after publication", steps 3 to 5.

## Updating dependencies

1. `npm install <package>@<version>` (or `npm update`), then commit `package.json` and `package-lock.json` together; the deploy workflow installs exactly the lockfile (`npm ci`).
2. After a `playwright-core` update, install the Chromium revision it expects: `npx playwright-core install chromium` (the full check notes when it uses another cached revision).
3. Run `npm test`, `npm run test:py` and `npm run check -- --head-only`, then publish as usual.
