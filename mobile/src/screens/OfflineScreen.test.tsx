import { Alert, Keyboard } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ConnectionState } from "../net/connection";
import { connected, connectedWith } from "../test/render";
import { resetWorkBadge } from "../workBadge";
import { MacSheet, OfflineScreen, PILL_DELAY_MS, ReconnectPill } from "./OfflineScreen";

/** Answers the next alert with its button named `choose`, and says what it asked. */
const answerAlert = (choose: string) => {
  const asked: string[] = [];
  jest.spyOn(Alert, "alert").mockImplementationOnce((title, _m, buttons) => {
    asked.push(title ?? "");
    buttons?.find((b) => b.text === choose)?.onPress?.();
  });
  return asked;
};

describe("the Offline screen", () => {
  it("says it is connecting, with a lantern being lit rather than a spinner", async () => {
    await render(<OfflineScreen state={{ kind: "connecting" }} onRetry={jest.fn()} onUnpair={jest.fn()} />);
    expect(screen.getByLabelText("Connecting to your Mac")).toBeTruthy();
    expect(screen.getByText("Connecting to your Mac")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says what is wrong and what to check, and tries again or unpairs", async () => {
    const onRetry = jest.fn();
    const onUnpair = jest.fn();
    const state: ConnectionState = { kind: "offline", reason: "Can't reach Aly's Mac. Check that it's awake.", retryInMs: 2000 };
    await render(<OfflineScreen state={state} onRetry={onRetry} onUnpair={onUnpair} />);
    expect(screen.getByText("Can't reach your Mac")).toBeTruthy();
    expect(screen.getByText("Can't reach Aly's Mac. Check that it's awake.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
    // Unpairing asks first: Cancel keeps the pairing.
    answerAlert("Cancel");
    await fireEvent.press(screen.getByRole("button", { name: "Unpair this phone" }));
    expect(onUnpair).not.toHaveBeenCalled();
    const asked = answerAlert("Unpair");
    await fireEvent.press(screen.getByRole("button", { name: "Unpair this phone" }));
    expect(asked).toEqual(["Unpair this phone?"]);
    expect(onUnpair).toHaveBeenCalled();
  });

  it("takes the Mac's address typed in, and says why one is refused", async () => {
    const onAddress = jest.fn(async (text: string) => (text === "nope" ? "That isn't an address." : null));
    const state: ConnectionState = { kind: "offline", reason: "Can't reach Aly's Mac.", retryInMs: 2000 };
    await render(<OfflineScreen state={state} onRetry={jest.fn()} onUnpair={jest.fn()} onAddress={onAddress} />);
    expect(screen.queryByLabelText("Your Mac's address")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Enter the Mac's address" }));
    await fireEvent.changeText(screen.getByLabelText("Your Mac's address"), "nope");
    await fireEvent.press(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText("That isn't an address.")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Your Mac's address"), "100.90.157.106");
    await fireEvent.press(screen.getByRole("button", { name: "Connect" }));
    expect(onAddress).toHaveBeenLastCalledWith("100.90.157.106");
    expect(screen.queryByText("That isn't an address.")).toBeNull();
  });

  it("has the address field's Return key say Done and close the keyboard, not connect (Connect is the button), and a tap on the background closes it too", async () => {
    const dismiss = jest.spyOn(Keyboard, "dismiss").mockImplementation(() => {});
    const onAddress = jest.fn(async () => null);
    const state: ConnectionState = { kind: "offline", reason: "Can't reach Aly's Mac.", retryInMs: 2000 };
    await render(<OfflineScreen state={state} onRetry={jest.fn()} onUnpair={jest.fn()} onAddress={onAddress} />);
    await fireEvent.press(screen.getByRole("button", { name: "Enter the Mac's address" }));
    const field = screen.getByLabelText("Your Mac's address");
    expect(field.props.returnKeyType).toBe("done");
    await fireEvent.changeText(field, "100.90.157.106");
    await fireEvent(field, "submitEditing");
    expect(onAddress).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId("dismiss-keyboard"));
    expect(dismiss).toHaveBeenCalledTimes(1);
    dismiss.mockRestore();
  });

  it("stays put while it tries again on its own, so an address being typed isn't taken away", async () => {
    const props = { onRetry: jest.fn(), onUnpair: jest.fn(), onAddress: jest.fn(async () => null) };
    const offline: ConnectionState = { kind: "offline", reason: "Can't reach Aly's Mac.", retryInMs: 2000 };
    const view = await render(<OfflineScreen state={offline} {...props} />);
    await fireEvent.press(screen.getByRole("button", { name: "Enter the Mac's address" }));
    await fireEvent.changeText(screen.getByLabelText("Your Mac's address"), "100.90");
    await view.rerender(<OfflineScreen state={{ kind: "connecting" }} {...props} />);
    expect(screen.queryByLabelText("Connecting to your Mac")).toBeNull();
    expect(screen.getByText("Trying again…")).toBeTruthy();
    expect(screen.getByLabelText("Your Mac's address").props.value).toBe("100.90");
    await view.rerender(<OfflineScreen state={offline} {...props} />);
    expect(screen.getByLabelText("Your Mac's address").props.value).toBe("100.90");
    expect(screen.getByText("Can't reach Aly's Mac.")).toBeTruthy();
  });
});

describe("the reconnect pill", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("waits a moment before it shows, so a quick reconnect doesn't flash it", async () => {
    await render(<ReconnectPill state={{ kind: "connecting" }} />);
    expect(screen.queryByText("Reconnecting to your Mac…")).toBeNull();
    await act(() => jest.advanceTimersByTime(PILL_DELAY_MS + 10));
    expect(screen.getByText("Reconnecting to your Mac…")).toBeTruthy();
  });

  it("never shows once the Mac is back", async () => {
    const view = await render(<ReconnectPill state={{ kind: "connecting" }} />);
    await view.rerender(<ReconnectPill state={connected} />);
    await act(() => jest.advanceTimersByTime(PILL_DELAY_MS * 2));
    expect(screen.queryByText("Reconnecting to your Mac…")).toBeNull();
  });

  it("keeps saying it is reconnecting while tries fail, and says why when it has given up", async () => {
    const view = await render(<ReconnectPill state={{ kind: "offline", reason: "x", retryInMs: 1000 }} />);
    await act(() => jest.advanceTimersByTime(PILL_DELAY_MS + 10));
    expect(screen.getByText("Reconnecting to your Mac…")).toBeTruthy();
    await view.rerender(<ReconnectPill state={{ kind: "offline", reason: "Update Lantern on your Mac.", retryInMs: null }} />);
    expect(screen.getByText("Update Lantern on your Mac.")).toBeTruthy();
  });
});

describe("the Mac's sheet", () => {
  it("names the Mac, and says on pills that it is connected, how, and which Lantern", async () => {
    await render(<MacSheet state={connected} onClose={jest.fn()} onUnpair={jest.fn()} />);
    expect(screen.getByRole("header", { name: "Aly's MacBook Pro" })).toBeTruthy();
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(screen.getByText("Wi-Fi")).toBeTruthy();
    expect(screen.getByText("0.1.53")).toBeTruthy();
  });

  it("puts what lives on the Mac in tiles, and opens each once the sheet is away", async () => {
    const onStorage = jest.fn();
    await render(<MacSheet state={connectedWith(["todos", "storage", "pair"])} onClose={jest.fn()} onUnpair={jest.fn()} onTodos={jest.fn()} onStorage={onStorage} onPairDevice={jest.fn()} />);
    expect(screen.getByRole("button", { name: "To-dos" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pair a device" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Storage" }));
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(onStorage).toHaveBeenCalledTimes(1);
  });

  it("offers the optional tips when it is given a way to open them, and not otherwise", async () => {
    const onSupport = jest.fn();
    const view = await render(<MacSheet state={connected} onClose={jest.fn()} onUnpair={jest.fn()} onSupport={onSupport} />);
    await fireEvent.press(screen.getByRole("button", { name: "Support development" }));
    expect(onSupport).toHaveBeenCalledTimes(1);
    await view.unmount();
    await render(<MacSheet state={connected} onClose={jest.fn()} onUnpair={jest.fn()} />);
    expect(screen.queryByRole("button", { name: "Support development" })).toBeNull();
  });

  it("sets what the Work tab's number counts, for a Mac that has Work: new steps until opened, unless chosen otherwise", async () => {
    resetWorkBadge();
    await render(<MacSheet state={connectedWith(["work"])} onClose={jest.fn()} onUnpair={jest.fn()} />);
    expect(screen.getByRole("menu", { name: "Work badge, Until opened" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("menuitem", { name: "Never" }));
    expect(screen.getByRole("menu", { name: "Work badge, Never" })).toBeTruthy();
    await screen.unmount();
    await render(<MacSheet state={connected} onClose={jest.fn()} onUnpair={jest.fn()} />);
    expect(screen.queryByRole("menu", { name: /^Work badge/ })).toBeNull();
    resetWorkBadge();
  });

  it("says that unpairing only forgets the Mac here, and unpairs or is done", async () => {
    const onClose = jest.fn();
    const onUnpair = jest.fn();
    await render(<MacSheet state={{ kind: "offline", reason: "x", retryInMs: 1 }} onClose={onClose} onUnpair={onUnpair} />);
    expect(screen.getByText("Not connected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unpair this phone" }).props.accessibilityHint).toMatch(/also remove this phone in Lantern's Settings/);
    answerAlert("Unpair");
    await fireEvent.press(screen.getByRole("button", { name: "Unpair this phone" }));
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(onUnpair).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});

describe("what the Mac listed last time", () => {
  it("is shown greyed under the reason, with how long ago", async () => {
    const lastKnown = require("../lastKnown") as typeof import("../lastKnown");
    jest.spyOn(lastKnown, "loadLastKnown").mockResolvedValue({ at: Date.now() - 5 * 60_000, mac: "Aly's Mac", chats: [{ title: "Release 0.1.53", project: "lantern" }, { title: "Fix the toast", project: null }] });
    const state: ConnectionState = { kind: "offline", reason: "Can't reach Aly's Mac.", retryInMs: 2000 };
    await render(<OfflineScreen state={state} onRetry={jest.fn()} onUnpair={jest.fn()} />);
    expect(await screen.findByText("Aly's Mac · last seen 5 min ago")).toBeTruthy();
    expect(screen.getByText("Release 0.1.53")).toBeTruthy();
    expect(screen.getByText("Fix the toast")).toBeTruthy();
    // Read only: nothing in it can be pressed.
    expect(screen.getByTestId("last-known").props.accessibilityLabel).toMatch(/Read only/);
    jest.restoreAllMocks();
  });

  it("is not there when nothing was kept", async () => {
    const lastKnown = require("../lastKnown") as typeof import("../lastKnown");
    jest.spyOn(lastKnown, "loadLastKnown").mockResolvedValue(null);
    const state: ConnectionState = { kind: "offline", reason: "Can't reach Aly's Mac.", retryInMs: 2000 };
    await render(<OfflineScreen state={state} onRetry={jest.fn()} onUnpair={jest.fn()} />);
    expect(screen.queryByTestId("last-known")).toBeNull();
    jest.restoreAllMocks();
  });
});
