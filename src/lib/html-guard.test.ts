// Run with `npm test` (node:test; Node strips the types).
// The build's last check on a post's rendered HTML (src/content.config.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageScriptHazards, prefixHeadingIds, unsafeHtml } from './html-guard.ts';

test('ordinary rendered Markdown passes', () => {
  const html = [
    '<h2 id="a">A</h2><p>Text <em>e</em> <strong>s</strong> <del>d</del> <code>c</code> <a href="https://x.org">x</a> <a href="/writing/">w</a> <a href="#a">a</a> <a href="mailto:a@b.org">m</a><br></p>',
    '<figure><img src="/posts/p/p-1.png" alt="A" width="16" height="8" loading="lazy" decoding="async"><figcaption>F</figcaption></figure>',
    '<blockquote><p>q</p></blockquote><ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" checked disabled> t</li></ul>',
    '<table><thead><tr><th style="text-align: left">a</th></tr></thead><tbody><tr><td style="text-align: right">1</td></tr></tbody></table>',
    '<pre><code class="language-text">x</code></pre><hr>',
    '<p><sup><a href="#user-content-fn-1" id="user-content-fnref-1" data-footnote-ref aria-describedby="footnote-label">1</a></sup></p>',
    '<section data-footnotes class="footnotes"><h2 class="sr-only" id="footnote-label">Footnotes</h2><ol><li id="user-content-fn-1"><p>n <a href="#user-content-fnref-1" data-footnote-backref="" aria-label="Back to reference 1" class="data-footnote-backref">↩</a></p></li></ol></section>',
  ].join('\n');
  assert.equal(unsafeHtml(html), null);
});

test('script-capable tags are refused', () => {
  for (const tag of ['<script>x</script>', '<iframe src="/"></iframe>', '<style>p{}</style>', '<object data="x"></object>', '<form></form>', '<svg><a href="/">x</a></svg>', '<math></math>']) {
    assert.match(unsafeHtml(`<p>a</p>${tag}`) ?? '', /tag|element/, tag);
  }
});

test('event handler attributes are refused, with or without whitespace before them', () => {
  assert.match(unsafeHtml('<p><img src="/posts/p/p-1.png"/onerror=alert(1)></p>') ?? '', /attribute/);
  assert.match(unsafeHtml('<p onclick="x()">a</p>') ?? '', /attribute/);
  assert.match(unsafeHtml('<p><a href="/" onmouseover="x()">a</a></p>') ?? '', /attribute/);
});

test('javascript:, vbscript: and data: URLs are refused, also entity- or tab-encoded', () => {
  for (const url of ['javascript:alert(1)', '&#106;avascript:alert(1)', 'java&#x09;script:alert(1)', ' JAVASCRIPT:x', 'vbscript:x', 'data:text/html,x']) {
    assert.match(unsafeHtml(`<p><a href="${url}">a</a></p>`) ?? '', /URL/, url);
    assert.match(unsafeHtml(`<p><img src="${url}" alt=""></p>`) ?? '', /URL/, url);
  }
});

test('a style other than table alignment is refused', () => {
  assert.match(unsafeHtml('<p style="background:url(x)">a</p>') ?? '', /attribute/);
  assert.match(unsafeHtml('<td style="text-align: left; color: red">a</td>') ?? '', /attribute/);
});

test('heading ids get a prefix, and links to them follow', () => {
  const html = '<p><a href="#main">to</a> <a href="#user-content-fn-1">fn</a></p><h2 id="main">Main</h2><h3 id="page-title">Page title</h3><h2 id="footnote-label">Footnote label</h2><h2 class="sr-only" id="footnote-label">Footnotes</h2>';
  assert.equal(
    prefixHeadingIds(html),
    '<p><a href="#section-main">to</a> <a href="#user-content-fn-1">fn</a></p><h2 id="section-main">Main</h2><h3 id="section-page-title">Page title</h3><h2 id="section-footnote-label">Footnote label</h2><h2 class="sr-only" id="footnote-label">Footnotes</h2>',
  );
});

test('an img src outside /posts/ is refused (protocol-relative, absolute or elsewhere on the site)', () => {
  for (const src of ['//example.org/x.png', 'https://example.org/x.png', '/fonts/x.png', 'x.png']) {
    assert.match(unsafeHtml(`<p><img src="${src}" alt=""></p>`) ?? '', /img/, src);
  }
  assert.equal(unsafeHtml('<p><img src="/posts/p/p-1.png" alt=""></p>'), null);
});

test('a whole page: inline scripts and ordinary links pass, handlers and script URLs are listed', () => {
  const ok = '<!doctype html><html lang="en"><head><script>var a = 1;</script><link rel="icon" href="/favicon.svg"></head><body><a href="https://x.org">x</a><a href="/cv/#top">c</a><a href="mailto:a@b.org">m</a></body></html>';
  assert.deepEqual(pageScriptHazards(ok), []);
  const bad = '<!doctype html><html lang="en"><body onload="x()"><a href="java&#x09;script:x">a</a><form action="javascript:y"></form><img src="/a.png" onerror="z()" alt=""></body></html>';
  const found = pageScriptHazards(bad);
  assert.equal(found.length, 4);
  assert.match(found.join('\n'), /onLoad/);
  assert.match(found.join('\n'), /onError/);
  assert.equal(found.filter((f) => /javascript:/.test(f)).length, 2);
});

test('an img src that leaves /posts/ by dot segments, encoded or not, is refused', () => {
  for (const src of ['/posts/../fonts/x.png', '/posts/%2e%2e/fonts/x.png', '/posts/%2E%2E/x.png', '/posts/.%2e/x.png', '/posts/..\\fonts\\x.png', '/posts/p/../../x.png']) {
    assert.match(unsafeHtml(`<p><img src="${src}" alt=""></p>`) ?? '', /img/, src);
  }
  assert.equal(unsafeHtml('<p><img src="/posts/p/./p-1.png" alt=""></p>'), null);
});
