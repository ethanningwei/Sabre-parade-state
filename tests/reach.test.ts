import { afterEach, describe, expect, it, vi } from "vitest";
import { MAYBE_SENT, NO_SIGNAL, reach } from "@/lib/reach";

describe("reach", () => {
  afterEach(() => vi.restoreAllMocks());

  it("passes the action's own result through", async () => {
    expect(await reach(Promise.resolve({ ok: true, data: 3 }))).toEqual({ ok: true, data: 3 });
    expect(await reach(Promise.resolve({ ok: false, error: "The end is before the start." }))).toEqual({
      ok: false,
      error: "The end is before the start.",
    });
  });

  it("turns a dropped connection into a failed result", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await reach(Promise.reject(new TypeError("Failed to fetch")))).toEqual({ ok: false, error: NO_SIGNAL });
    expect(await reach(Promise.reject(new TypeError("Failed to fetch")), MAYBE_SENT)).toEqual({ ok: false, error: MAYBE_SENT });
  });
});
