/**
 * A chat's "Review a thread's work before merging" setting. On: before the chat proposes merging a thread's branch, it has a
 * short-lived subagent (Claude Code's Agent tool, never a thread) review that branch's diff, and passes the findings to the
 * thread or proposes the merge. It is a line in the chat's prompt (see REVIEW_PROMPT in args.rs): Lantern starts nothing.
 */
export interface ReviewSetting {
  on: boolean;
  /**
   * The chat's other switch, "Let it answer its threads' approvals": the chat may allow a thread's harmless permission request
   * itself (allow_thread_request), but only while its Permissions are Auto. Off unless the user turns it on. Kept here, beside
   * the review switch, since both are saved with the chat and handed to its session alike.
   */
  answers?: boolean;
}

/** Off until the user turns it on. */
export const NO_REVIEW: ReviewSetting = { on: false };

/** A saved setting, checked: anything that isn't one is off. An older save's extra fields (which checks, tidying) are dropped. */
export function readReview(value: unknown): ReviewSetting {
  const v = value as Partial<ReviewSetting> | null;
  if (!v || typeof v !== "object") return NO_REVIEW;
  const on = v.on === true;
  return v.answers === true ? { on, answers: true } : on ? { on: true } : NO_REVIEW;
}
