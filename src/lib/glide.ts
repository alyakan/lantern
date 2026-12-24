// The way to the end of a chat once its pill is clicked: a short glide drawn here, frame by frame. The browser's own smooth
// scroll aims at where the end was, takes as long as the distance says, and is cut off by the next word that follows the end.
import { useEffect, useMemo, useRef } from "react";

const GLIDE_MS = 350;
/** It never travels further than this many views: from higher up, it starts this near the end. */
const GLIDE_VIEWS = 1.5;

const SCROLL_KEYS = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "]);

/** A key that scrolls the page: not one typed into a field, where it moves the caret. */
export function isScrollKey(e: KeyboardEvent) {
  if (!SCROLL_KEYS.has(e.key)) return false;
  const t = e.target as HTMLElement | null;
  return !t || !(t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

const gliding = new WeakSet<Element>();

/** While one is under way, whatever follows the end leaves the view alone: the glide gets there. */
export const isGliding = (el: Element) => gliding.has(el);

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The reader's own hand on the view: a wheel or trackpad, a finger, the scrollbar. */
const HANDS = ["wheel", "touchstart", "pointerdown"] as const;

/**
 * `to` glides a view to its end. Each frame aims at the end as it is then, so a reply still being written is landed on with
 * no last jump. Their hand or a scroll key stops it where it is (`onHand`); `stop` does so without saying anything, and
 * leaving the view does the same. A second `to` while one runs changes nothing. With Reduce Motion it goes straight there.
 */
export function useGlide() {
  const running = useRef<(() => void) | null>(null);
  const glide = useMemo(
    () => ({
      stop: () => running.current?.(),
      to(el: HTMLElement, onHand?: () => void) {
        if (gliding.has(el)) return;
        running.current?.();
        if (reducedMotion()) {
          el.scrollTop = el.scrollHeight;
          return;
        }
        const started = performance.now();
        let from: number | undefined;
        let frame = requestAnimationFrame(step);
        function step() {
          const end = el.scrollHeight - el.clientHeight;
          from ??= Math.max(el.scrollTop, end - el.clientHeight * GLIDE_VIEWS);
          const left = 1 - Math.min(1, (performance.now() - started) / GLIDE_MS);
          // Quick off and soft to land: what is left to go shrinks as the cube of the time left.
          el.scrollTop = end - (end - from) * left ** 3;
          if (left > 0) frame = requestAnimationFrame(step);
          else done();
        }
        function done() {
          cancelAnimationFrame(frame);
          gliding.delete(el);
          HANDS.forEach((type) => el.removeEventListener(type, byHand));
          window.removeEventListener("keydown", byKey);
          running.current = null;
        }
        function byHand() {
          done();
          onHand?.();
        }
        function byKey(e: KeyboardEvent) {
          if (isScrollKey(e)) byHand();
        }
        gliding.add(el);
        HANDS.forEach((type) => el.addEventListener(type, byHand, { passive: true }));
        window.addEventListener("keydown", byKey);
        running.current = done;
      },
    }),
    [],
  );
  useEffect(() => glide.stop, [glide]);
  return glide;
}
