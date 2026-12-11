import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { resetUsageHistory, recordUsage } from "../usageHistory";
import { paceWords, UsageSheet } from "./UsageSheet";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));

beforeEach(() => {
  mockStore.clear();
  resetUsageHistory();
});

it("says the week's pace in the board's words", () => {
  expect(paceWords("Out Sat 12:30")).toBe("runs out Sat at this pace");
  expect(paceWords("Out tomorrow 09:00")).toBe("runs out tomorrow at this pace");
  expect(paceWords("On pace for 64%")).toBe("on pace");
  expect(paceWords("Resets in 2 h 10 min")).toBe("resets in 2 h 10 min");
  expect(paceWords("")).toBe("");
});

it("gives each Claude account a card of its own, named as the Mac names it", async () => {
  const soon = Math.floor(Date.now() / 1000) + 3600;
  await render(<UsageSheet plan={{ used: 0.64, resetsAt: soon, status: "allowed", week: { used: 0.31, resetsAt: soon + 86_400 }, accounts: [{ id: "work", name: "Work", used: 0.22, resets_at: soon, week_used: 0.86, week_resets_at: soon + 86_400 }] }} onClose={jest.fn()} />);
  expect(screen.getByTestId("usage-card-claude")).toBeTruthy();
  expect(screen.getByTestId("usage-card-claude:work")).toBeTruthy();
  expect(screen.getByText(" · Work")).toBeTruthy();
  expect(screen.getByText(" · Default login")).toBeTruthy();
});

describe("the usage sheet", () => {
  it("says where the windows stand and draws a bar for each of seven days", async () => {
    await render(<UsageSheet plan={{ used: 0.42, resetsAt: null, status: "allowed", week: { used: 0.3, resetsAt: null } }} onClose={jest.fn()} />);
    expect(screen.getByLabelText(/^Session: 42 percent used/)).toBeTruthy();
    expect(screen.getByLabelText(/^Weekly limit: 30 percent used/)).toBeTruthy();
    expect(screen.getByTestId("usage-chart").props.accessibilityLabel).toMatch(/nothing seen/);
    expect(screen.getAllByText(/has not seen enough yet/)[0]).toBeTruthy();
  });

  it("shows what the phone has seen today", async () => {
    await act(async () => {
      recordUsage({ used: 0.65, resetsAt: null, status: "allowed" });
      await new Promise((r) => setTimeout(r, 10));
    });
    await render(<UsageSheet plan={{ used: 0.65, resetsAt: null, status: "allowed" }} onClose={jest.fn()} />);
    expect(screen.getAllByText("65%").length).toBeGreaterThan(0);
    expect(screen.getByText(/has seen 1 day of numbers/)).toBeTruthy();
  });

  it("closes", async () => {
    const onClose = jest.fn();
    await render(<UsageSheet plan={{ used: 0.1, resetsAt: null, status: "allowed" }} onClose={onClose} />);
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    await new Promise((r) => setTimeout(r, 400));
    expect(onClose).toHaveBeenCalled();
  });
});

it("puts the provider nearest its end first, and a provider that says nothing at the foot", async () => {
  await render(<UsageSheet plan={{ used: 0.2, resetsAt: null, status: "allowed" }} providers={{ codex: { provider: "codex", updated_at: 1, windows: [{ label: "Week", minutes: 10080, used: 0.86, resets_at: null }] }, antigravity: { provider: "antigravity", updated_at: 1, windows: [] } }} onClose={jest.fn()} />);
  expect(screen.getByRole("header", { name: "Usage" })).toBeTruthy();
  expect(screen.getByText("Tightest limit first")).toBeTruthy();
  expect(screen.getByLabelText("Antigravity: usage unavailable")).toBeTruthy();
});

it("keeps Claude exhaustion separate from Codex usage", async () => {
  await render(<UsageSheet plan={{ used: 1, resetsAt: null, status: "rejected" }} providers={{ codex: { provider: "codex", updated_at: 1, windows: [{ label: "5 hours", minutes: 300, used: .2, resets_at: null }] } }} onClose={jest.fn()} />);
  expect(screen.getByLabelText(/^Session: 100 percent used/)).toBeTruthy();
  expect(screen.getByText("Session · Limit reached")).toBeTruthy();
  expect(screen.getByLabelText(/^Session: 20 percent used/)).toBeTruthy();
});

it("keeps each provider's history separate", async () => {
  await act(async () => {
    recordUsage({ used: .9, resetsAt: null, status: "allowed" });
    recordUsage({ used: .2, resetsAt: null, status: "allowed" }, Date.now(), "codex");
    await new Promise(r => setTimeout(r, 10));
  });
  await render(<UsageSheet plan={null} onClose={jest.fn()} />);
  expect(screen.getByTestId("usage-chart").props.accessibilityLabel).toContain("90 percent");
  expect(screen.getByTestId("usage-chart-codex").props.accessibilityLabel).toContain("20 percent");
  expect(screen.getByTestId("usage-chart-codex").props.accessibilityLabel).not.toContain("90 percent");
});

it("draws each window as a bar and says how long until it resets, not the full date", async () => {
  const soon = Date.now() / 1000 + 130 * 60 + 30;
  await render(<UsageSheet plan={{ used: 0.42, resetsAt: soon, status: "allowed" }} onClose={jest.fn()} />);
  expect(screen.getByText("Session · resets in 2 h 10 min")).toBeTruthy();
  expect(screen.queryByText(/\d{4}/)).toBeNull();
});
