import { describe, expect, it } from "vitest";
import { NO_REVIEW, readReview } from "./reviewChain";

describe("a chat's \"Review a thread's work before merging\" setting", () => {
  it("is off until the user switches it on", () => {
    expect(NO_REVIEW).toEqual({ on: false });
  });

  it("reads a saved setting back, an older one's checks and tidying dropped, and anything that isn't one is off", () => {
    expect(readReview({ on: true })).toEqual({ on: true });
    expect(readReview({ on: true, tidy: false, checks: ["reviewer", "qa"] })).toEqual({ on: true });
    expect(readReview({ on: false, tidy: true, checks: ["reviewer"] })).toEqual(NO_REVIEW);
    expect(readReview(null)).toEqual(NO_REVIEW);
    expect(readReview("on")).toEqual(NO_REVIEW);
    expect(readReview({ on: "yes" })).toEqual(NO_REVIEW);
  });
});
