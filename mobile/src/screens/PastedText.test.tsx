import { act, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { renderWith } from "../test/render";
import { darkColors, lightColors, setThemeChoice, type ThemeChoice } from "../ui/theme";
import { PastedSheet } from "./PastedText";

afterEach(async () => {
  await act(async () => setThemeChoice("system"));
});

const inkOf = async (theme: ThemeChoice) => {
  await act(async () => setThemeChoice(theme));
  await renderWith(<PastedSheet text={"line one\nline two"} onClose={jest.fn()} />, {});
  return StyleSheet.flatten(screen.getByTestId("pasted-sheet-text").props.style).color;
};

it("writes pasted text in the page's ink on the dark sheet (a Text with no colour would be black there)", async () => {
  expect(await inkOf("dark")).toBe(darkColors.ink);
});

it("and in the page's ink on the light one", async () => {
  expect(await inkOf("light")).toBe(lightColors.ink);
});
