/**
 * A chat's "Review a thread's work before merging" setting. On: before the chat proposes merging a thread's branch, it has a
 * short-lived subagent (Claude Code's Agent tool, never a thread) review that branch's diff, and passes the findings to the
 * thread or proposes the merge. It is a line in the chat's prompt (see REVIEW_PROMPT in args.rs): Lantern starts nothing.
 */
export interface ReviewSetting {
  on: boolean;
}

/** Off until the user turns it on. */
export const NO_REVIEW: ReviewSetting = { on: false };

/** A saved setting, checked: anything that isn't one is off. An older save's extra fields (which checks, tidying) are dropped. */
export function readReview(value: unknown): ReviewSetting {
  const v = value as Partial<ReviewSetting> | null;
  return v && typeof v === "object" && v.on === true ? { on: true } : NO_REVIEW;
}
