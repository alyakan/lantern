import { useLayoutEffect, type RefObject } from "react";

/**
 * Keeps a row on one line, whatever is in it: the first step from 0 to `last` at which it `fits` goes on the row as
 * `data-fit`, and styles.css says what each step gives up. Measured rather than set at fixed widths, since names, the text
 * size, times and buttons all change what fits. Measured again when `room` (the row, unless another element decides its
 * width) or anything in it changes, before that is drawn.
 */
export function useStepFit(row: RefObject<HTMLElement | null>, last: number, fits: (el: HTMLElement) => boolean, room: (el: HTMLElement) => HTMLElement | null = (el) => el) {
  useLayoutEffect(() => {
    const el = row.current;
    const around = el && room(el);
    if (!el || !around) return;
    const fit = () => {
      for (let step = 0; step <= last; step++) {
        el.dataset.fit = String(step);
        if (fits(el)) return;
      }
    };
    fit();
    const changes = new MutationObserver(fit);
    changes.observe(around, { childList: true, characterData: true, subtree: true });
    // The text size is on <html>.
    changes.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    sizes?.observe(around);
    return () => {
      changes.disconnect();
      sizes?.disconnect();
    };
  }, []);
}

const width = (el: Element | null) => el?.getBoundingClientRect().width ?? 0;

/**
 * The message box's foot: 1 gives up the account or provider beside the model, 2 the words of Permissions and Workflow
 * (their icons stay), 3 the end of the model's name.
 */
export const useFooterFit = (footer: RefObject<HTMLElement | null>) =>
  useStepFit(footer, 3, (el) => Math.ceil(width(el.querySelector(".composer-lead")) + (parseFloat(getComputedStyle(el).columnGap) || 0) + width(el.querySelector(".composer-end"))) <= el.clientWidth);

/**
 * The title: 1 gives up the end of its status ("7 threads" is "7", "Done · Today at 10:22" is "Done"), 2 the branch, and
 * past that the names are cut short. A long name counts for a short one here (`data-measuring`), so it is cut before the status is.
 */
export const useTitleFit = (title: RefObject<HTMLElement | null>) =>
  useStepFit(
    title,
    2,
    (el) => {
      el.dataset.measuring = "";
      const ok = el.scrollWidth <= el.clientWidth;
      delete el.dataset.measuring;
      return ok;
    },
    (el) => el.parentElement,
  );
