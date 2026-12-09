import "@shopify/flash-list/jestSetup";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { AppLock, type AuthResult, type LockPlatform, type Strength } from "../lock";
import type { RemoteDashboard } from "../protocol/generated/RemoteDashboard";
import { LockContext } from "../shell/lockContext";
import { attachSession } from "../test/fakeSession";
import { chat, makeController, renderWith } from "../test/render";
import { commandLine, DashboardsPane, trustOrder } from "./DashboardsPane";

const HASH = "a".repeat(64);
const dash = (over: Partial<RemoteDashboard>): RemoteDashboard => ({ file: "ops.json", title: "Ops", hash: HASH, trusted: false, problems: [], commands: [{ form: "Deploy", kind: "action", field: null, command: ["./deploy.sh", "--env", "{env}", "two words"], program: "/repo/deploy.sh", error: null }], ...over });

async function pane(over: { list?: RemoteDashboard[] | Error; trust?: unknown; strength?: Strength; results?: AuthResult[] } = {}) {
  const { controller } = makeController();
  let list = over.list ?? [dash({ file: "seen.json", title: "Seen", trusted: true }), dash({})];
  const session = attachSession(
    controller,
    {
      dashboards: () => list,
      dashboard_trust: () => {
        if (over.trust instanceof Error) return over.trust;
        if (Array.isArray(list)) list = list.map((d) => ({ ...d, trusted: true }));
        return null;
      },
    },
    ["dashboards"],
  );
  const asked: string[] = [];
  const options: ({ biometricOnly?: boolean } | undefined)[] = [];
  const results = [...(over.results ?? [])];
  const platform: LockPlatform = {
    strength: async () => over.strength ?? "biometric",
    method: async () => "Face ID",
    authenticate: async (reason, o) => {
      asked.push(reason);
      options.push(o);
      return results.shift() ?? "ok";
    },
  };
  const lock = new AppLock(platform, { load: async () => false, save: async () => {} });
  await lock.start();
  await renderWith(
    <LockContext.Provider value={lock}>
      <DashboardsPane slot="a" onHide={jest.fn()} />
    </LockContext.Provider>,
    { chats: [chat()], events: { a: [] } },
    controller,
  );
  return { ...session, asked, options };
}

it("writes a command out as it would be typed, each argument whole", () => {
  expect(commandLine(["./deploy.sh", "--env", "{env}", "two words", 'say "hi"'])).toBe('./deploy.sh --env {env} "two words" "say \\"hi\\""');
});

it("puts the dashboards not yet trusted first", () => {
  expect(trustOrder([dash({ file: "b.json", title: "B", trusted: true }), dash({ file: "a.json", title: "A", trusted: true }), dash({ file: "c.json", title: "C" })]).map((d) => d.file)).toEqual(["c.json", "a.json", "b.json"]);
});

describe("the Dashboards pane", () => {
  it("shows each dashboard's commands whole, and trusts one only after Face ID, by the hash it was shown", async () => {
    const { lastOf, asked, options } = await pane();
    expect((await screen.findAllByText('./deploy.sh --env {env} "two words"')).length).toBe(2);
    expect(screen.getAllByText("Deploy: its button runs").length).toBe(2);
    expect(screen.getByText("Not trusted")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Trust" }));
    await waitFor(() => expect(lastOf("dashboard_trust")).toEqual({ op: "dashboard_trust", slot: "a", file: "ops.json", hash: HASH }));
    expect(asked).toEqual(["Trust Ops on your Mac"]);
    expect(options).toEqual([{ biometricOnly: true }]);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Trust" })).toBeNull());
    expect(screen.getAllByText("Trusted").length).toBe(2);
  });

  it("sends nothing when Face ID is cancelled or fails, and says what is needed without it", async () => {
    const { asked, lastOf } = await pane({ results: ["cancelled", "failed"] });
    await fireEvent.press(await screen.findByRole("button", { name: "Trust" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Trust" }));
    expect(await screen.findByText("That didn't work, so it isn't trusted. Try again.")).toBeTruthy();
    expect(asked.length).toBe(2);
    expect(lastOf("dashboard_trust")).toBeUndefined();
  });

  it("can't be trusted by the passcode alone", async () => {
    const { asked, lastOf } = await pane({ strength: "passcode" });
    await fireEvent.press(await screen.findByRole("button", { name: "Trust" }));
    expect(await screen.findByText(/needs Face ID \(or Touch ID\)/)).toBeTruthy();
    expect(asked).toEqual([]);
    expect(lastOf("dashboard_trust")).toBeUndefined();
  });

  it("offers no Trust for a file that can't be used, and says why", async () => {
    await pane({ list: [dash({ problems: ["Form deploy: its command is empty."], commands: [] })] });
    expect(await screen.findByText("Form deploy: its command is empty.")).toBeTruthy();
    expect(screen.getByText("Can't be used")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Trust" })).toBeNull();
  });

  it("says why when the Mac doesn't trust it, and when there are none", async () => {
    await pane({ trust: new Error("That dashboard changed since it was shown. Look again.") });
    await fireEvent.press(await screen.findByRole("button", { name: "Trust" }));
    expect(await screen.findByText("That dashboard changed since it was shown. Look again.")).toBeTruthy();
  });

  it("says when the project has none", async () => {
    await pane({ list: [] });
    expect(await screen.findByText(/This project has no dashboards/)).toBeTruthy();
  });
});
