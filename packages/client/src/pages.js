/**
 * The chapter on the page. Its parts are frames as tall as what they show, with any assessments between them, so the
 * page scrolls as one and nothing scrolls inside it.
 */
import { h } from './dom.js';

/**
 * @param {{ frame: HTMLIFrameElement, points: string[] }[]} parts
 * @param {(point: string) => Node[]} after what follows a part, for each of its points
 * @returns {{ box: HTMLElement, reveal: (frame: HTMLIFrameElement, el: Element | null) => void }}
 */
export function chapterBox(parts, after) {
  const box = h('div', { class: 'chapter-box' }, parts.map(({ frame, points }) => [h('div', { class: 'part' }, frame), points.flatMap(after)]));

  // The parts run no scripts, and their height changes with the width, the text size and anything the reader opens in
  // them, so the client looks a few times a second.
  const fit = () => {
    for (const { frame } of parts) {
      const root = frame.contentDocument?.documentElement;
      if (!root || !frame.dataset.ready) continue;
      const height = `${Math.ceil(root.getBoundingClientRect().height) + (root.scrollWidth > root.clientWidth ? 20 : 0)}px`;
      const part = frame.parentElement;
      if (part.style.getPropertyValue('--height') !== height) part.style.setProperty('--height', height);
    }
  };
  for (const { frame } of parts) frame.addEventListener('load', () => { frame.dataset.ready = '1'; fit(); });
  const timer = setInterval(() => (box.isConnected ? fit() : clearInterval(timer)), 250);

  const reveal = (frame, el) => {
    if (!el) return;
    fit();
    const outer = frame.getBoundingClientRect();
    const y = outer.top + el.getBoundingClientRect().top * (outer.height / frame.offsetHeight);
    window.scrollBy(0, y - window.innerHeight * 0.25);
  };
  return { box, reveal };
}
