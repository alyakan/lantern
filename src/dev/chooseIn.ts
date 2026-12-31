import { fireEvent, within } from "@testing-library/react";

/** The options of a Select (components/Select.tsx), as a test reads them: its list is opened, read and closed. */
export function choicesOf(control: HTMLElement): string[] {
  fireEvent.click(control);
  const names = within(control.parentElement!).getAllByRole("option", { hidden: true }).map((o) => o.textContent ?? "");
  fireEvent.click(control);
  return names;
}

/** Chooses the option of a Select whose value is `value`, as a click does. */
export function chooseIn(control: HTMLElement, value: string) {
  fireEvent.click(control);
  const option = control.parentElement!.querySelector<HTMLElement>(`[role="option"][data-value="${CSS.escape(value)}"]`);
  if (!option) throw new Error(`No option with the value ${JSON.stringify(value)}`);
  fireEvent.click(option);
}
