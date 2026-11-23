import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Scrolls to the top on a route change - but when the URL carries a hash
 * (e.g. /#our-impact, or an old /impact bookmark that now redirects there) it
 * scrolls to that element instead, so a deep link lands on the right section.
 *
 * `scroll-margin-top` on the target handles the fixed header offset.
 *
 * Landing once is not enough. The first scroll happens before the destination
 * has finished laying out, so images and fonts that arrive afterwards push the
 * target further down the document and leave the viewport short of it. The
 * /impact redirect landed roughly 1200px above Impact Stories for exactly that
 * reason. So the position is re-checked a few times after the first scroll and
 * corrected if it has drifted - and the checks stop the moment the reader
 * scrolls, so this can never fight them.
 */
export function ScrollToTop() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (!hash) {
      window.scrollTo(0, 0);
      return undefined;
    }

    const id = decodeURIComponent(hash.slice(1));
    const timers = [];
    let cancelled = false;

    // A deliberate scroll means the reader has taken over; stop correcting.
    const yieldToReader = () => {
      cancelled = true;
    };
    const gestures = ['wheel', 'touchstart', 'keydown'];
    gestures.forEach((name) => window.addEventListener(name, yieldToReader, { passive: true }));

    const align = (behavior) => {
      const target = document.getElementById(id);
      if (!target) return false;
      target.scrollIntoView({ behavior, block: 'start' });
      return true;
    };

    // Where the target is supposed to come to rest: `scroll-margin-top` below
    // the top edge, because the fixed header sits over the top of the viewport.
    const restingTop = (target) =>
      parseFloat(window.getComputedStyle(target).scrollMarginTop) || 0;

    const isAligned = (target) =>
      Math.abs(target.getBoundingClientRect().top - restingTop(target)) <= 8;

    const verify = (attempt) => {
      timers.push(
        window.setTimeout(() => {
          if (cancelled) return;
          const target = document.getElementById(id);
          if (!target || isAligned(target)) return;
          // `auto`, not `smooth`: this is a correction, and animating it would
          // read as the page moving on its own.
          target.scrollIntoView({ behavior: 'auto', block: 'start' });
          if (attempt < 2) verify(attempt + 1);
        }, attempt === 0 ? 520 : 620)
      );
    };

    // Wait a frame so the destination route has committed its DOM, then fall
    // back to a short retry in case late layout (fonts, images) moved things.
    const frame = window.requestAnimationFrame(() => {
      if (align('smooth')) {
        verify(0);
        return;
      }
      timers.push(
        window.setTimeout(() => {
          if (cancelled) return;
          if (align('smooth')) verify(0);
          else window.scrollTo(0, 0);
        }, 160)
      );
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      timers.forEach((timer) => window.clearTimeout(timer));
      gestures.forEach((name) => window.removeEventListener(name, yieldToReader));
    };
  }, [pathname, hash]);

  return null;
}
