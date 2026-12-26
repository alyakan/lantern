import { waitFor } from "@testing-library/react";

/**
 * The button with this name, once the page has it. For tests that draw the whole app: findByRole searches all of it again at
 * every change, so slowly that a reply being written can't get on while a test waits for what comes after it.
 */
export function findButton(name: RegExp): Promise<HTMLButtonElement> {
  return waitFor(() => {
    const button = [...document.querySelectorAll("button")].find((b) => name.test((b.getAttribute("aria-label") ?? b.textContent ?? "").trim()));
    if (!button) throw new Error(`No button named ${name}`);
    return button;
  });
}
