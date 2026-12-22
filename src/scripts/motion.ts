/*
  Motion layer and in-page behaviour (DESIGN.md, Motion).

  Always (also with reduced motion): the publication filter on /writing/
  and moving focus to the target of an in-page link.

  With motion allowed: one IntersectionObserver for section reveals, list
  cascades, the timeline fallback, the figures count-up on /practice/ and
  the sticky bar's condensed state; the filter's relayout.

  Nothing is hidden by CSS alone. This script hides only what is below the
  fold and has never been seen, and never on landing at a #fragment (see
  markWhen). Anything it hides is revealed by the observer, by focus (CSS),
  before printing, when reduced motion is switched on, on any error, or by
  a safety timer if the observer never reports.
*/
import { countText, filterSearch, parseFilter } from '../lib/filter.ts';

/** Ease-out cubic on [0, 1]; 0 at 0, 1 at 1, clamped outside. */
export function ease(t: number): number {
  const x = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return 1 - (1 - x) ** 3;
}

const FIGURE = /^(\D*)(\d+)(\D*)$/;

/**
 * Text of a counting figure at progress p (0 to 1): whole numbers only, any
 * prefix or suffix ("%") kept attached, and from p = 1 the final string
 * exactly as rendered. Null when the text is not a whole number.
 */
export function frame(final: string, p: number): string | null {
  const m = FIGURE.exec(final);
  if (!m) return null;
  if (p >= 1) return final;
  return m[1] + Math.round(Number(m[2]) * ease(p)) + m[3];
}

/** Duration token in milliseconds; the CSS minifier may write 900ms as .9s. */
export function toMs(value: string): number {
  const v = value.trim();
  return (parseFloat(v) || 0) * (v.endsWith('ms') ? 1 : 1000);
}

/**
 * When to decide what to hide for the reveals:
 * - 'never' on landing at a #fragment: the page opens mid-way and stays still;
 * - 'settled' on a reload or a back/forward return: the browser restores the
 *   scroll position late, so decide after `load` plus one frame, from where
 *   the page then is (at the top this is the same as a first visit);
 * - 'now' on any other arrival, before anything is painted.
 */
export type MarkWhen = 'never' | 'now' | 'settled';
export function markWhen(hash: string, navType?: string): MarkWhen {
  if (hash) return 'never';
  return navType === 'reload' || navType === 'back_forward' ? 'settled' : 'now';
}

/** Something may be hidden for a reveal only while its top is below the window. */
export function hideable(top: number, viewport: number): boolean {
  return top > viewport;
}

/**
 * Scroll distance (px) over which a view-timeline reveal completes: `maxSpan`
 * when the page has room below `docTop`, else the room left before max scroll.
 */
export function scrubSpan(docTop: number, docHeight: number, maxSpan: number): number {
  return Math.min(maxSpan, Math.max(1, Math.floor(docHeight - docTop - 4)));
}

/**
 * The figures may start from zero when they are below the window, or, on a
 * first visit, when nothing has been painted yet. Figures that are or were
 * on screen are never reset.
 */
export function resettable(below: boolean, unpainted: boolean, when: MarkWhen): boolean {
  if (when === 'never') return false;
  return below || (when === 'now' && unpainted);
}

/**
 * When the masthead entrance ends (ms on the document's clock), 0 if none
 * runs. A scroll-linked animation (the home hero's depth) reports its times
 * as percentages, not numbers: it is not part of the entrance.
 */
export function entranceEnd(running: { animationName?: string; startTime: unknown; endTime: unknown }[]): number {
  return Math.max(
    0,
    ...running.map(({ animationName, startTime, endTime }) =>
      animationName?.startsWith('mast-') && typeof startTime === 'number' && typeof endTime === 'number' ? startTime + endTime : 0,
    ),
  );
}

const $$ = (s: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>(s)];
const rect = (el: Element) => el.getBoundingClientRect();
const drop = (el: Element | null | undefined, ...cls: string[]) => el?.classList.remove(...cls);
const has = (el: Element | null | undefined, cls: string) => !!el?.classList.contains(cls);
const tokenMs = (name: string) => toMs(getComputedStyle(document.documentElement).getPropertyValue(name));

/** Show everything at once: on error, and as the end state. */
function revealAll() {
  for (const el of $$('.pending, .scrub, [data-final]')) {
    drop(el, 'pending', 'scrub');
    if (el.dataset.final) el.textContent = el.dataset.final;
  }
}

/** Apply a state change with no transition (the next frames restore them). */
function instantly(el: Element | null) {
  el?.classList.add('instant');
  requestAnimationFrame(() => requestAnimationFrame(() => drop(el, 'instant')));
}

if (typeof document !== 'undefined') {
  let reduce: MediaQueryList | undefined;
  try {
    reduce = matchMedia('(prefers-reduced-motion: reduce)');
    initFocus(initFilter(() => !reduce!.matches));
  } catch {
    // the filter failed: show every group and drop the controls (the inline
    // script on /writing/ does the same at `load` if this module never ran)
    for (const el of $$('section[data-group]')) el.hidden = false;
    for (const el of $$('.filter')) el.hidden = true;
  }
  try {
    if (reduce && !reduce.matches) initMotion(reduce);
  } catch {
    revealAll();
  }
}

/**
 * Focus follows in-page links (the skip link's target is focusable already),
 * also on a second click of the same link. A target inside a group the
 * filter hides is shown first (`unhide`), then reached.
 */
function initFocus(unhide?: (t: Element) => boolean) {
  const target = () => document.getElementById(decodeURIComponent(location.hash.slice(1)));
  const go = () => {
    const t = target();
    if (!t) return;
    if (unhide?.(t)) t.scrollIntoView();
    if (t === document.activeElement || t.contains(document.activeElement)) return;
    if (!t.matches('a[href], button, input, select, textarea, [tabindex]')) t.setAttribute('tabindex', '-1');
    t.focus({ preventScroll: true });
  };
  addEventListener('hashchange', go);
  document.addEventListener('click', (e) => {
    const a = (e.target as Element).closest?.<HTMLAnchorElement>('a[href^="#"]');
    if (a && a.hash === location.hash) setTimeout(go);
  });
  const t = target();
  if (t && unhide?.(t)) t.scrollIntoView();
}

/**
 * The publication filter on /writing/: buttons with aria-pressed, the state
 * in ?group=. Returns `unhide`, which shows every group when an element sits
 * in a hidden one. Sets data-filter="ready" on <html>, which the inline
 * script on the page checks at `load`.
 */
function initFilter(moving: () => boolean) {
  const root = document.documentElement;
  const box = document.querySelector<HTMLElement>('.filter');
  if (!box) return;
  const buttons = $$('button[data-filter]', box);
  const groups = $$('section[data-group]');
  const live = box.querySelector<HTMLElement>('[aria-live]');
  const slugs = groups.map((g) => g.dataset.group!);
  const announce = () => {
    if (live) live.textContent = countText($$('section[data-group]:not([hidden]) tbody > tr').length);
  };

  const apply = (value: string | null, user: boolean) => {
    for (const b of buttons) b.setAttribute('aria-pressed', String((b.dataset.filter || null) === value));
    const shown = groups.filter((g) => {
      g.hidden = !!value && g.dataset.group !== value;
      return !g.hidden;
    });
    if (root.dataset.filter) {
      for (const g of shown) {
        for (const el of [g, ...$$('.pending, .scrub', g)]) {
          instantly(el);
          drop(el, 'pending', 'scrub');
        }
      }
    }
    if (!user) return;
    history.replaceState(history.state, '', location.pathname + filterSearch(location.search, value) + location.hash);
    announce();
    if (!moving()) return;
    // The shown groups settle into place: their own reveal is spent, the
    // titles and rows fade up 8px, rows one --cascade apart.
    const dur = tokenMs('--dur-3');
    const step = tokenMs('--cascade');
    const cap = tokenMs('--dur-2');
    const easing = getComputedStyle(root).getPropertyValue('--ease').trim() || 'ease-out';
    const items = shown.flatMap((g) => [...$$('.sec__head', g), ...$$('tbody > tr', g)]);
    items.forEach((el, i) =>
      el.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], {
        duration: dur,
        delay: Math.min(i * step, cap),
        easing,
        fill: 'backwards',
      }),
    );
  };

  const restored = parseFilter(location.search, slugs);
  apply(restored, false);
  // Back and Forward (after a jump into a hidden group showed All, say): the view follows the URL
  addEventListener('popstate', () => {
    apply(parseFilter(location.search, slugs), false);
    announce();
  });
  // a linked filter shows part of the list: say so once the page has loaded
  if (restored) addEventListener('load', announce, { once: true });
  box.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('button[data-filter]');
    if (b) apply(b.dataset.filter || null, true);
  });
  root.dataset.filter = 'ready';
  return (t: Element) => !!t.closest('section[data-group][hidden]') && (apply(null, true), true);
}

function initMotion(reduce: MediaQueryList) {
  const root = document.documentElement;
  if (!('IntersectionObserver' in window)) return;
  const css = getComputedStyle(root);
  const prop = (name: string) => css.getPropertyValue(name).trim();
  const ms = (name: string) => toMs(prop(name));
  const countFor = ms('--dur-count');
  const stagger = ms('--stagger');
  const countFrom = parseFloat(prop('--count-from')) || 0;
  const nav = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
  const when = markWhen(location.hash, nav?.type);
  // Paint Timing says whether anything has been painted yet; without it, assume it has.
  const unpainted =
    !!PerformanceObserver.supportedEntryTypes?.includes('paint') && !performance.getEntriesByType('paint').length;
  const below = (el: Element) => hideable(rect(el).top, innerHeight);

  const band = document.querySelector<HTMLElement>('.numbers');
  const figsEl = band?.querySelector<HTMLElement>('.figs');
  const figures = band ? $$('[data-count]', band) : [];
  const captions = band ? $$('.fig__cap', band) : [];
  const marked: HTMLElement[] = [];
  const mark = (el: HTMLElement, cls?: string) => {
    el.classList.add('pending', ...(cls ? [cls] : []));
    marked.push(el);
  };

  const hasView = CSS.supports('animation-timeline: view()');
  const maxScrub = parseFloat(prop('--scrub-range')) || 240;
  const scrubs: [HTMLElement, Element, number][] = [];
  const addScrub = (el: HTMLElement, anchor: Element, docH: number) => {
    const span = scrubSpan(rect(anchor).top + scrollY, docH, maxScrub);
    el.classList.add('scrub');
    if (span < maxScrub) el.style.setProperty('--scrub', `${span}px`);
    scrubs.push([el, anchor, span]);
  };

  let ticking = false;
  let stopped = false;
  const sweep = () => {
    ticking = false;
    if (stopped) return;
    if (figsEl && has(band, 'pending') && rect(figsEl).bottom <= 0) {
      io.unobserve(figsEl);
      drop(band, 'pending');
      for (const f of figures) if (f.dataset.final) f.textContent = f.dataset.final;
      for (const c of captions) {
        instantly(c);
        drop(c, 'pending');
      }
    }
    for (const m of marked) {
      if (has(m, 'pending') && rect(m).top <= 0) {
        instantly(m);
        drop(m, 'pending');
        io.unobserve(m);
      }
    }
    const vh = innerHeight;
    const atEnd = scrollY + vh >= root.scrollHeight - 2;
    for (let i = scrubs.length - 1; i >= 0; i--) {
      const [el, anchor, span] = scrubs[i];
      const top = rect(anchor).top;
      if (!has(el, 'scrub') || top <= vh - span || (atEnd && top < vh)) {
        drop(el, 'scrub');
        scrubs.splice(i, 1);
      }
    }
    if (!scrubs.length && !has(band, 'pending') && !marked.some((m) => has(m, 'pending'))) {
      removeEventListener('scroll', onScroll);
    }
  };
  const onScroll = () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(sweep);
    }
  };

  const finish = () => {
    stopped = true;
    removeEventListener('scroll', onScroll);
    scrubs.length = 0;
    revealAll();
  };

  // The count waits for the masthead entrance, so the two do not overlap.
  const entrance = () =>
    entranceEnd(
      document.getAnimations().map((a) => ({
        animationName: (a as CSSAnimation).animationName,
        startTime: a.startTime,
        endTime: a.effect?.getComputedTiming().endTime,
      })),
    );

  const startBand = () => {
    if (reduce.matches) return finish();
    drop(band, 'pending');
    const start = Math.max(performance.now(), entrance());
    figures.forEach((el, i) => {
      const final = el.dataset.final!;
      const from = start + i * stagger;
      const step = (now: number) => {
        try {
          if (stopped) return;
          const p = (now - from) / countFor;
          if (p >= 0) el.textContent = frame(final, p);
          if (p < 1) requestAnimationFrame(step);
          else drop(captions[i], 'pending');
        } catch {
          finish();
        }
      };
      requestAnimationFrame(step);
    });
  };

  const seen = new Set<Element>();
  const mast = document.querySelector('.mast');
  const io = new IntersectionObserver(
    (entries) => {
      try {
        for (const e of entries) {
          const el = e.target as HTMLElement;
          const first = !seen.has(el);
          seen.add(el);
          if (el === mast) {
            // Landing already past the masthead: the bar starts condensed, not condensing.
            if (first) instantly(document.querySelector('.bar'));
            root.classList.toggle('condensed', !e.isIntersecting && e.boundingClientRect.top < 0);
            continue;
          }
          if (el === figsEl) {
            if (!e.isIntersecting || e.intersectionRatio < countFrom) continue;
            startBand();
          } else {
            if (!e.isIntersecting) continue;
            // Already in view when first observed: show at once, no transition.
            if (first) instantly(el);
            drop(el, 'pending');
          }
          io.unobserve(el);
        }
      } catch {
        finish();
      }
    },
    { rootMargin: `0px 0px ${prop('--reveal-ahead') || '0px'} 0px`, threshold: [0, countFrom] },
  );
  if (mast) io.observe(mast);

  // Hide what is below the fold, then watch it come into view. Nothing inside
  // [data-still] (the dissertation page) is ever hidden, so a renderer that
  // never scrolls still sees all of it.
  const markPass = () => {
    const docH = root.scrollHeight;
    for (const sec of $$('main .sec:not([hidden], [data-still] *)')) {
      if (!below(sec)) continue;
      mark(sec, 'reveal');
      if (hasView) {
        const anchor = sec.querySelector('.sec__body:not(:has(.cascade))') ?? sec.querySelector('.sec__head') ?? sec;
        addScrub(sec, anchor, docH);
      }
    }
    for (const list of $$('main :is(.entries, .plain, .tbl tbody):not([hidden] *, [data-still] *)')) {
      if (!below(list)) continue;
      if (!hasView) mark(list, 'cascade');
      else list.classList.add('cascade');
      [...list.children].forEach((c, i) => {
        const row = c as HTMLElement;
        row.style.setProperty('--i', String(i));
        if (hasView) addScrub(row, row, docH);
      });
    }
    if (!hasView) {
      for (const tl of $$('.timeline')) {
        if (!below(tl)) continue;
        if (!marked.includes(tl)) mark(tl);
        for (const li of $$(':scope > li', tl)) li.style.setProperty('--t', String(li.offsetTop / tl.offsetHeight));
      }
    }
    if (
      band &&
      figsEl &&
      resettable(below(figsEl), unpainted, when) &&
      figures.every((f) => frame(f.textContent ?? '', 0) !== null)
    ) {
      band.classList.add('pending');
      for (const f of figures) {
        f.dataset.final = f.textContent ?? '';
        f.textContent = frame(f.dataset.final, 0);
      }
      for (const c of captions) c.classList.add('pending');
      io.observe(figsEl);
    }
    for (const el of marked) io.observe(el);
    if (scrubs.length || marked.length || has(band, 'pending')) {
      addEventListener('scroll', onScroll, { passive: true });
    }
    setTimeout(() => seen.size || finish(), ms('--reveal-safety'));
  };
  const safely = () => {
    try {
      if (!reduce.matches) markPass();
    } catch {
      finish();
    }
  };
  if (when === 'now') safely();
  else if (when === 'settled') {
    const later = () => requestAnimationFrame(safely);
    if (document.readyState === 'complete') later();
    else addEventListener('load', later, { once: true });
  }

  // In-page links glide (CSS), from the visitor's first press of a key or
  // pointer: the browser's own jump to a #fragment on arrival stays instant.
  const glide = () => root.classList.add('glide');
  for (const t of ['pointerdown', 'keydown']) addEventListener(t, glide, { once: true, capture: true });

  addEventListener('beforeprint', finish);
  reduce.addEventListener('change', () => {
    if (!reduce.matches) return;
    finish();
    io.disconnect();
    drop(root, 'condensed', 'glide');
  });
}
