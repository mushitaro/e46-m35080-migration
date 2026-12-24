import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/*
 * Where the header's parts stand. Read from the source, as previewNotice.test.ts reads it: the
 * header is one block of JSX in app/page.tsx, and what is checked here is its order, not a render.
 *
 * The family's header (tsunagi-m-design 5.11, tsunagi-m-chrome section 2):
 *   [ TITLE /// ROLE · ACW | identity readouts ] <-> [ icon links ]
 * ACW - the assistant's switch - stood at the right end, after CREDITS, until 2026-12-24 (operator:
 * "the ACW is in the wrong place"). The left of the header is what stays on screen at every width.
 */
const page = readFileSync(join(__dirname, '..', 'app', 'page.tsx'), 'utf8');
const header = (() => {
  const from = page.indexOf('<header');
  const to = page.indexOf('</header>', from);
  expect(from, 'a <header> in app/page.tsx').toBeGreaterThan(-1);
  expect(to, 'its </header>').toBeGreaterThan(from);
  return page.slice(from, to);
})();
/** The right-hand group: the `ml-auto` box, to the end of the header. */
const right = header.slice(header.indexOf('ml-auto'));

describe('the header - ACW beside the title', () => {
  it('puts ACW once, right after the wordmark', () => {
    expect(header.match(/<AiSwitch\b/g)?.length, 'one ACW in the header').toBe(1);
    const h1End = header.indexOf('</h1>');
    const acw = header.indexOf('<AiSwitch');
    expect(h1End).toBeGreaterThan(-1);
    expect(acw, 'ACW after the wordmark').toBeGreaterThan(h1End);
    // Nothing that draws stands between them: only a comment may.
    const between = header.slice(h1End + '</h1>'.length, acw).replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
    expect(between.trim(), 'nothing between the wordmark and ACW').toBe('');
  });

  it('keeps ACW out of the right-hand group, which holds the icon links only', () => {
    expect(header).toContain('ml-auto');
    expect(right).not.toMatch(/<AiSwitch\b/);
    expect(right).toMatch(/<PrivacyLink\b[\s\S]*<CreditsButton\b/);
    // And not in the readouts that hide below 900px.
    expect(header.indexOf('<AiSwitch')).toBeLessThan(header.indexOf('min-[900px]:flex'));
  });

  it('lets the name give way from the front, never the role', () => {
    const h1 = header.slice(header.indexOf('<h1'), header.indexOf('</h1>'));
    expect(h1).toMatch(/<span className="min-w-0 truncate">E46 M35080<\/span>/);
    expect(h1).toMatch(/<span className="shrink-0 whitespace-pre">[\s\S]*Migration/);
  });
});
