import { describe, expect, it } from "vitest";
import { clock, githubLink, headline, needsTag, proposalButton } from "./release";
import type { ShipProposal } from "../types";

describe("release helpers", () => {
  it("words what a release is made of", () => {
    expect(headline("0.1.191", 143)).toBe("Mac 0.1.191 + TestFlight 143");
    expect(headline("0.1.191", null)).toBe("Mac 0.1.191");
    expect(headline(null, 143)).toBe("TestFlight 143");
  });
  it("tags what a change needs", () => {
    expect(needsTag({ mac: true, phone: true })).toBe("Mac + phone");
    expect(needsTag({ mac: true, phone: false })).toBe("Mac");
    expect(needsTag({ mac: false, phone: true })).toBe("Phone");
    expect(needsTag({ mac: false, phone: false })).toBeNull();
  });
  it("shows time as a clock", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(130)).toBe("2:10");
    expect(clock(3725)).toBe("1:02:05");
    expect(clock(-4)).toBe("0:00");
  });
  it("opens only github.com links the Mac sent", () => {
    expect(githubLink("https://github.com/alyakan/lantern/actions/runs/1")).toBe("https://github.com/alyakan/lantern/actions/runs/1");
    for (const bad of ["http://github.com/x", "https://github.com.evil.example/x", "javascript:alert(1)", "https://github.com/a b", "", null, undefined]) expect(githubLink(bad as string | null)).toBeNull();
  });
  it("names the button of each action", () => {
    const p = (action: ShipProposal["action"], which: ShipProposal["which"] = null, version: string | null = "0.1.190"): ShipProposal => ({ action, which, token: "t", version, build: null, steps: [] });
    expect(proposalButton(p("ship", "phone"))).toBe("TestFlight only");
    expect(proposalButton(p("install"))).toBe("Install & restart");
    expect(proposalButton(p("rollback"))).toBe("Roll back to 0.1.190");
  });
});
