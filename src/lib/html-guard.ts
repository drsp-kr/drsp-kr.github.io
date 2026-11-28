/*
  The build's last check on a post's rendered HTML (src/content.config.ts),
  after scripts/sync-posts.mjs has already escaped raw HTML and checked URLs.
  The HTML is parsed (satteri's HTML parser, so entities and tabs are decoded
  as a browser would) and walked: only the elements and attributes rendered
  Markdown produces are allowed, no on* handler, and every href or src must
  resolve to http:, https: or mailto:; an img src must be under /posts/.
  Tested in html-guard.test.ts.
*/
import { htmlToHast } from 'satteri';

interface HNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HNode[];
}

const TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'em', 'strong', 'del', 'code', 'pre',
  'a', 'img', 'figure', 'figcaption', 'hr', 'br', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'sup', 'section', 'input',
]);
const ATTRS = new Set([
  'id', 'className', 'href', 'src', 'alt', 'title', 'width', 'height', 'loading', 'decoding', 'start',
  'ariaDescribedBy', 'ariaLabel', 'dataFootnoteRef', 'dataFootnoteBackref', 'dataFootnotes',
  'type', 'checked', 'disabled', 'style',
]);
const URL_ATTRS = new Set(['href', 'src']);
const PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/**
  The two ways an attribute can run script, shared by the post check below and
  the pre-publish check of whole pages (scripts/check-dist.mjs): an on* event
  handler, or a URL attribute whose scheme is not http:, https: or mailto:
  (javascript:, vbscript:, data:), as a browser would decode it. Null when safe.
*/
export function attributeHazard(tag: string, name: string, value: unknown, urlAttrs: Set<string> = URL_ATTRS): string | null {
  if (/^on/i.test(name)) return `attribute ${name} on <${tag}> is not allowed`;
  if (urlAttrs.has(name)) {
    let protocol: string;
    try {
      protocol = new URL(String(value), 'https://x/').protocol;
    } catch {
      return `URL "${value}" on <${tag}> does not parse`;
    }
    if (!PROTOCOLS.has(protocol)) return `URL "${value}" on <${tag}> uses ${protocol}`;
  }
  return null;
}

/** True when src is a same-site path that stays under /posts/ once resolved (dot segments, encoded or not, and backslashes included). */
function underPosts(src: string): boolean {
  if (!src.startsWith('/posts/')) return false;
  try {
    const url = new URL(src, 'https://x/');
    return url.origin === 'https://x' && url.pathname.startsWith('/posts/');
  } catch {
    return false;
  }
}

function check(node: HNode): string | null {
  if (node.type === 'element') {
    const tag = node.tagName ?? '';
    if (!TAGS.has(tag)) return `element <${tag}> is not allowed`;
    for (const [name, value] of Object.entries(node.properties ?? {})) {
      if (/^on/i.test(name) || !ATTRS.has(name)) return `attribute ${name} on <${tag}> is not allowed`;
      if (name === 'style' && !/^text-align:\s*(left|right|center);?$/.test(String(value).trim())) {
        return `attribute style="${value}" on <${tag}> is not allowed`;
      }
      if (name === 'type' && !(tag === 'input' && value === 'checkbox')) return `attribute type on <${tag}> is not allowed`;
      const hazard = attributeHazard(tag, name, value);
      if (hazard) return hazard;
      if (tag === 'img' && name === 'src' && !underPosts(String(value))) return `img src "${value}" is not under /posts/`;
    }
  } else if (node.type !== 'root' && node.type !== 'text' && node.type !== 'comment') {
    return `node ${node.type} is not allowed`;
  }
  for (const child of node.children ?? []) {
    const problem = check(child);
    if (problem) return problem;
  }
  return null;
}

/** A reason the HTML could run script or load something unexpected, or null when it is safe. */
export function unsafeHtml(html: string): string | null {
  return check(htmlToHast(html, { fragment: true }) as HNode);
}

/** URL attributes of a whole page that a browser may follow or load. */
const PAGE_URL_ATTRS = new Set([...URL_ATTRS, 'action', 'formAction', 'poster', 'data', 'cite', 'background', 'xLinkHref']);

/**
  Every on* handler and script URL in a whole built page (any element is
  allowed there; inline <script> elements are the site's own). An empty list
  when there is none. Used by scripts/check-dist.mjs.
*/
export function pageScriptHazards(html: string): string[] {
  const out: string[] = [];
  const walk = (node: HNode) => {
    if (node.type === 'element') {
      for (const [name, value] of Object.entries(node.properties ?? {})) {
        const hazard = attributeHazard(node.tagName ?? '', name, value, PAGE_URL_ATTRS);
        if (hazard) out.push(hazard);
      }
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(htmlToHast(html, { fragment: false }) as HNode);
  return out;
}

/**
  Post headings get ids from their text, which could equal an id the page
  itself uses ("main", "page-title", or "footnote-label" for a heading
  "Footnote label"). Prefix them with "section-" and follow the post's own
  links to them. Only the footnotes heading GFM adds (class sr-only) keeps its id.
*/
export function prefixHeadingIds(html: string): string {
  const ids = new Set<string>();
  const out = html.replace(/<(h[1-6])((?: [^>]*?)?) id="([^"]+)"/g, (all, tag, before, id) => {
    if (id === 'footnote-label' && /class="sr-only"/.test(before)) return all;
    ids.add(id);
    return `<${tag}${before} id="section-${id}"`;
  });
  return out.replace(/href="#([^"]+)"/g, (all, id) => (ids.has(id) ? `href="#section-${id}"` : all));
}
