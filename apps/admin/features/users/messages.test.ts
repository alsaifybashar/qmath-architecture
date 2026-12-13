import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "accept-language": "sv" }),
}));

const { outcome, userMessages } = await import("./messages");

describe("user action outcome", () => {
  it("maps known codes, falls back to a generic failure, ignores unknown done values", async () => {
    const m = await userMessages();
    expect(outcome(m, { done: "suspend" })).toEqual({
      text: m.done["suspend"],
      error: false,
    });
    expect(outcome(m, { error: "STEP_UP_REQUIRED" })?.text).toBe(
      m.errors["STEP_UP_REQUIRED"],
    );
    expect(outcome(m, { error: "WHATEVER" })).toEqual({
      text: m.failed,
      error: true,
    });
    expect(outcome(m, { done: "drop-tables" })).toBeUndefined();
    expect(m.search).toBe("Sök");
  });
});
