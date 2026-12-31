import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { applySaved, applyTheme, cssToHex, onThemeChange, readDarkShade, readPalette, readTheme, usePrefersDark, useThemeVersion } from "./theme";

const root = document.documentElement;
const reset = () => {
  applyTheme("system", "default");
  localStorage.clear();
};

describe("applyTheme", () => {
  afterEach(reset);

  it("puts the theme on <html> and the text size's scale in --font-scale", () => {
    applyTheme("dark", "large");
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.getPropertyValue("--font-scale")).toBe("1.15");
    applyTheme("light", "small");
    expect(root.dataset.theme).toBe("light");
    expect(root.style.getPropertyValue("--font-scale")).toBe("0.9");
  });

  it("sets no colours on <html>: Light's and Dark's are in styles.css", () => {
    applyTheme("dark", "default");
    expect(root.style.getPropertyValue("--bg")).toBe("");
  });
});

describe("the saved theme", () => {
  afterEach(reset);

  it("is system until one is chosen", () => {
    expect(readTheme()).toBe("system");
  });

  it("reads settings.theme, and the older settings.appearance when there's no settings.theme", () => {
    localStorage.setItem("settings.appearance", JSON.stringify("dark"));
    expect(readTheme()).toBe("dark");
    localStorage.setItem("settings.theme", JSON.stringify("light"));
    expect(readTheme()).toBe("light");
  });

  it("follows macOS when the saved theme has gone (a preset or Custom)", () => {
    for (const gone of ["nord", "terminal", "posthog", "custom"]) {
      localStorage.setItem("settings.theme", JSON.stringify(gone));
      expect(readTheme(), gone).toBe("system");
    }
  });

  it("ignores a theme that isn't one", () => {
    localStorage.setItem("settings.theme", JSON.stringify("neon"));
    expect(readTheme()).toBe("system");
  });

  it("applySaved puts the saved theme and text size on the page, as main.tsx does before the first paint", () => {
    localStorage.setItem("settings.theme", JSON.stringify("dark"));
    localStorage.setItem("settings.textSize", JSON.stringify("large"));
    applySaved();
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.getPropertyValue("--font-scale")).toBe("1.15");
  });
});

describe("the shade of dark", () => {
  afterEach(reset);

  it("is warm charcoal until deep ink is chosen, and for anything that isn't a shade", () => {
    expect(readDarkShade()).toBe("warm");
    for (const bad of ["black", null, 5, {}]) {
      localStorage.setItem("settings.darkShade", JSON.stringify(bad));
      expect(readDarkShade(), JSON.stringify(bad)).toBe("warm");
    }
    localStorage.setItem("settings.darkShade", "{not json");
    expect(readDarkShade()).toBe("warm");
  });

  it("is on <html> before the first paint, and changes there while the page is shown", () => {
    localStorage.setItem("settings.darkShade", JSON.stringify("deep"));
    applySaved();
    expect(root.dataset.dark).toBe("deep");
    applyTheme("dark", "default", "warm");
    expect(root.dataset.dark).toBe("warm");
  });
});

describe("whose colours", () => {
  afterEach(reset);

  it("are Paper & Clay until Claude's are chosen, and for anything that isn't a set of colours", () => {
    expect(readPalette()).toBe("paper");
    applySaved();
    expect(root.dataset.palette).toBe("paper");
    for (const bad of ["nord", null, 5, {}]) {
      localStorage.setItem("settings.palette", JSON.stringify(bad));
      expect(readPalette(), JSON.stringify(bad)).toBe("paper");
    }
  });

  it("are on <html> before the first paint; Claude has one dark, so the shade waits for Paper & Clay", () => {
    localStorage.setItem("settings.palette", JSON.stringify("claude"));
    localStorage.setItem("settings.darkShade", JSON.stringify("deep"));
    applySaved();
    expect(root.dataset.palette).toBe("claude");
    expect(root.dataset.dark).toBe("warm");
    applyTheme("dark", "default", readDarkShade(), "paper");
    expect(root.dataset.dark).toBe("deep");
  });
});

describe("usePrefersDark", () => {
  afterEach(reset);

  it("follows a forced theme, whatever macOS says", () => {
    applyTheme("dark", "default");
    expect(renderHook(() => usePrefersDark()).result.current).toBe(true);
    applyTheme("light", "default");
    expect(renderHook(() => usePrefersDark()).result.current).toBe(false);
  });

  it("updates when Settings changes the theme while it's shown", async () => {
    applyTheme("light", "default");
    const { result } = renderHook(() => usePrefersDark());
    expect(result.current).toBe(false);
    act(() => applyTheme("dark", "default"));
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("is light under \"system\" where the page can't ask macOS (tests)", () => {
    applyTheme("system", "default");
    expect(renderHook(() => usePrefersDark()).result.current).toBe(false);
  });
});

describe("telling the editor and diagrams that the colours changed", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    reset();
  });

  it("calls a listener once the theme settles, however many changes came at once", () => {
    const listener = vi.fn();
    const stop = onThemeChange(listener);
    applyTheme("light", "default");
    applyTheme("dark", "default");
    applyTheme("light", "large");
    expect(listener).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    applyTheme("dark", "default");
    vi.advanceTimersByTime(100);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("gives effects a number that goes up with each change", () => {
    const { result } = renderHook(() => useThemeVersion());
    const before = result.current;
    act(() => {
      applyTheme("dark", "default");
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toBe(before + 1);
  });
});

describe("cssToHex", () => {
  it("reads the colours a browser computes", () => {
    expect(cssToHex("rgb(31, 31, 36)")).toBe("#1f1f24");
    expect(cssToHex("rgba(255, 255, 255, 0.05)")).toBe("#ffffff0d");
    expect(cssToHex("color(srgb 0.5 0 1 / 0.5)")).toBe("#8000ff80");
    expect(cssToHex("color(srgb 1 1 1)")).toBe("#ffffff");
  });

  it("returns null for what isn't a colour", () => {
    expect(cssToHex("")).toBeNull();
    expect(cssToHex("var(--x)")).toBeNull();
  });
});

describe("a corrupt or hostile saved theme", () => {
  afterEach(reset);

  it("can't break startup: unreadable JSON falls back to the defaults", () => {
    localStorage.setItem("settings.theme", "{not json");
    expect(() => applySaved()).not.toThrow();
    expect(readTheme()).toBe("system");
    expect(root.dataset.theme).toBe("system");
  });

  it("falls back to the default for values of the wrong type or shape", () => {
    for (const bad of [null, 5, [], {}, "<script>", { x: 1 }]) {
      localStorage.setItem("settings.theme", JSON.stringify(bad));
      expect(readTheme(), JSON.stringify(bad)).toBe("system");
    }
  });

  it("does not take a theme id that isn't one", () => {
    localStorage.setItem("settings.theme", JSON.stringify("custom\" onload=\"x"));
    expect(readTheme()).toBe("system");
  });
});
