/*
  The light/dark button on the bar (DESIGN.md, Colour tokens). The page
  follows the system setting until the visitor presses the button; the
  choice is then kept in localStorage ('theme') and set as data-theme on
  <html> by the inline script in Base.astro before first paint, on every
  page. Pure helpers are tested in theme.test.ts.
*/
export type Theme = 'light' | 'dark';

export const parseStored = (v: unknown): Theme | null => (v === 'light' || v === 'dark' ? v : null);

/** The theme in effect: the stored choice, else the system setting. */
export const effective = (stored: Theme | null, prefersDark: boolean): Theme => stored ?? (prefersDark ? 'dark' : 'light');

export const flip = (t: Theme): Theme => (t === 'dark' ? 'light' : 'dark');

export function initThemeToggle(): void {
  const button = document.querySelector<HTMLButtonElement>('.theme-toggle');
  if (!button) return;
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const now = () => effective(parseStored(root.dataset.theme), system.matches);

  const sync = () => {
    button.setAttribute('aria-pressed', String(now() === 'dark'));
    /* a chosen theme may differ from the system's: the browser chrome follows the bar */
    if (root.dataset.theme) {
      const bar = getComputedStyle(root).getPropertyValue('--bar-ground').trim();
      if (bar) document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', bar));
    }
  };

  button.addEventListener('click', () => {
    const next = flip(now());
    root.dataset.theme = next;
    try {
      localStorage.setItem('theme', next);
    } catch {
      /* storage blocked: the choice lasts for this page only */
    }
    sync();
  });
  system.addEventListener('change', sync);
  sync();
}
