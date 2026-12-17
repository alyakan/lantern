import { describe, expect, it } from "vitest";
import { initialState, type State } from "../store";
import { providerRefusal } from "./providerRefusal";

const idle = (over: Partial<State> = {}): State => ({ ...initialState, status: "idle", folder: "/p", items: [{ type: "user", id: "u1", text: "hi" }], ...over });

describe("a provider change the chat can't take now", () => {
  it("says why instead of doing nothing", () => {
    expect(providerRefusal(idle(), false)).toBeNull();
    expect(providerRefusal(idle({ status: "running" }), false)).toMatch(/^Wait until this chat has finished/);
    expect(providerRefusal(idle({ queued: ["and then"] }), false)).toMatch(/^Wait until this chat has finished/);
    expect(providerRefusal(idle(), true)).toMatch(/threads are still moving to its account/);
  });
});
