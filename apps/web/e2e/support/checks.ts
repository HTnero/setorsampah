/**
 * Checks run on every screen (stage 7.2, PRD 9 accessibility, PRD 8.7 360 px layout):
 * nothing wider than the screen, readable text, touch targets of at least 44 px, and
 * axe-core's WCAG 2.1 A and AA rules (contrast, labels, names, structure).
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

export const MIN_TARGET_PX = 44;
export const BODY_TEXT_PX = 16;
/** The design's small text (hints, secondary lines); nothing may be smaller. */
export const SMALL_TEXT_PX = 14;

export interface Problem {
  rule: string;
  detail: string;
}

/** Layout, text size and touch targets, measured in the page. */
export async function layoutProblems(page: Page): Promise<Problem[]> {
  return page.evaluate(
    ({ minTarget, bodyText, smallText }) => {
      const problems: Array<{ rule: string; detail: string }> = [];
      const describe = (el: Element): string => {
        const id = el.id ? `#${el.id}` : '';
        const cls =
          typeof el.className === 'string' && el.className.trim()
            ? `.${el.className.trim().split(/\s+/).join('.')}`
            : '';
        const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
        return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ''}`;
      };
      const visible = (el: Element): boolean => {
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') return false;
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      };
      // Inside something deliberately hidden from sight (screen-reader-only text).
      const srOnly = (el: Element): boolean =>
        el.closest('.visually-hidden, [aria-hidden="true"]') !== null;
      // Third-party map internals are checked by axe but not by these rules.
      const inMap = (el: Element): boolean => el.closest('.leaflet-container') !== null;

      // 1. Nothing scrolls sideways at this width (PRD 8.7).
      const width = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth > width + 1) {
        const wide = [...document.querySelectorAll('body *')]
          .filter((el) => visible(el) && !inMap(el) && el.getBoundingClientRect().right > width + 1)
          .slice(0, 3)
          .map(describe);
        problems.push({
          rule: 'horizontal-scroll',
          detail: `page is ${document.documentElement.scrollWidth}px wide at ${width}px: ${wide.join(', ')}`,
        });
      }

      // 2. Text size: body text 16 px, nothing under the 14 px small size.
      const bodySize = parseFloat(getComputedStyle(document.body).fontSize);
      if (bodySize < bodyText) {
        problems.push({ rule: 'body-text', detail: `body text is ${bodySize}px` });
      }
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const seen = new Set<Element>();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (!el || seen.has(el) || !(node.textContent ?? '').trim()) continue;
        seen.add(el);
        if (!visible(el) || srOnly(el) || inMap(el)) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < smallText - 0.5) {
          problems.push({ rule: 'text-size', detail: `${size}px: ${describe(el)}` });
        }
      }

      // 3. Touch targets (PRD 9): every control, and every link that stands on its own.
      //    A link inside a sentence is exempt, as in WCAG 2.5.8.
      const controls = document.querySelectorAll(
        'button, input:not([type="hidden"]), select, textarea, summary, [role="button"], a[href]',
      );
      for (const el of controls) {
        if (!visible(el) || srOnly(el) || inMap(el)) continue;
        let target: Element = el;
        if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
          // The label around a checkbox is what gets tapped.
          target = el.closest('label') ?? el;
        }
        if (el instanceof HTMLAnchorElement) {
          const parent = el.parentElement;
          const ownText = (el.textContent ?? '').trim();
          const parentText = (parent?.textContent ?? '').trim();
          const standsAlone = !parent || parentText === ownText;
          if (!standsAlone) continue;
        }
        const box = target.getBoundingClientRect();
        if (box.height < minTarget - 0.5 || box.width < minTarget - 0.5) {
          problems.push({
            rule: 'touch-target',
            detail: `${Math.round(box.width)}×${Math.round(box.height)}px: ${describe(el)}`,
          });
        }
      }
      return problems;
    },
    { minTarget: MIN_TARGET_PX, bodyText: BODY_TEXT_PX, smallText: SMALL_TEXT_PX },
  );
}

/** axe-core with the WCAG 2.1 A and AA rules. */
export async function axeProblems(page: Page): Promise<Problem[]> {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    // Leaflet's own controls and attribution are outside the app's markup.
    .exclude('.leaflet-control-container')
    .analyze();
  return result.violations.map((v) => ({
    rule: `axe:${v.id}`,
    detail: `${v.impact ?? ''} ${v.help}: ${v.nodes
      .slice(0, 3)
      .map((n) => n.target.join(' '))
      .join(' | ')}`,
  }));
}
