import { useLayoutEffect, type RefObject } from "react";

/** How much the message box's foot gives up: 0 nothing, 1 the account or provider beside the model, 2 the words of Permissions and Workflow (their icons stay), 3 the end of the model's name. */
export const FITS = [0, 1, 2, 3] as const;

/**
 * Keeps the message box's foot on one row, whatever is in it: the first of `FITS` whose two groups (`.composer-lead` and
 * `.composer-end`) fit side by side goes on the row as `data-fit`, and styles.css does the rest. Measured rather than set at
 * fixed widths, since names, the text size, the elapsed time and the buttons of a step all change what fits. Measured again when the row's
 * width or anything in it changes, before that is drawn.
 */
export function useFooterFit(footer: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = footer.current;
    if (!el) return;
    const width = (child: Element | null) => child?.getBoundingClientRect().width ?? 0;
    const fit = () => {
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      for (const level of FITS) {
        el.dataset.fit = String(level);
        if (Math.ceil(width(el.querySelector(".composer-lead")) + gap + width(el.querySelector(".composer-end"))) <= el.clientWidth) return;
      }
    };
    fit();
    const changes = new MutationObserver(fit);
    changes.observe(el, { childList: true, characterData: true, subtree: true });
    // The text size is on <html>.
    changes.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    sizes?.observe(el);
    return () => {
      changes.disconnect();
      sizes?.disconnect();
    };
  }, []);
}
