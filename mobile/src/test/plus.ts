import { fireEvent, screen } from "@testing-library/react-native";

/** The message box's + (it opens the Add menu: photos, code, a file, the chat's search and tools). */
export const plusButton = () => screen.queryByRole("menu", { name: "Attach and tools" });

/** Opens the + menu when it isn't open. */
export async function openPlus() {
  if (screen.queryByRole("menu", { name: "Add" })) return;
  const plus = plusButton();
  if (!plus) throw new Error("There is no + in the message box.");
  await fireEvent.press(plus);
}

/** A row of the + menu, opening the menu first. */
export async function plusItem(name: string) {
  await openPlus();
  return screen.getByRole("menuitem", { name });
}

/** A row of the + menu, or null when the menu (opened first) has none by that name. */
export async function maybePlusItem(name: string) {
  if (!plusButton()) return null;
  await openPlus();
  return screen.queryByRole("menuitem", { name });
}

/** Closes the + menu when it is open. */
export async function closePlus() {
  const close = screen.queryAllByRole("button", { name: "Close the menu" });
  if (close.length > 0) await fireEvent.press(close[close.length - 1]);
}
