import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDebounce } from "../hooks/useDebounce";

// Fake timers + RTL: advance explicitly and assert on `result.current`.
// Never use findBy* here — it hangs under vi.useFakeTimers() (AGENTS.md).
const advance = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useDebounce", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the incoming value on the very first render", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDebounce("bio"));

    expect(result.current).toBe("bio");
  });

  it("holds the previous value until the default 400 ms elapses", async () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }) => useDebounce(value), {
      initialProps: { value: "b" },
    });

    rerender({ value: "bio" });
    expect(result.current).toBe("b");

    await advance(399);
    expect(result.current).toBe("b");

    await advance(1);
    expect(result.current).toBe("bio");
  });

  it("restarts the timer when the value changes again mid-delay", async () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }) => useDebounce(value), {
      initialProps: { value: "b" },
    });

    rerender({ value: "bi" });
    await advance(300);
    rerender({ value: "bio" });
    await advance(300);
    // only 300 ms elapsed since the LAST change — still the first value
    expect(result.current).toBe("b");

    await advance(100);
    expect(result.current).toBe("bio");
  });

  it("honors a custom delay", async () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      ({ value }) => useDebounce(value, 1000),
      { initialProps: { value: "b" } },
    );

    rerender({ value: "bio" });
    await advance(999);
    expect(result.current).toBe("b");

    await advance(1);
    expect(result.current).toBe("bio");
  });

  it("does not set state after unmount", async () => {
    vi.useFakeTimers();
    const { result, rerender, unmount } = renderHook(
      ({ value }) => useDebounce(value),
      { initialProps: { value: "b" } },
    );

    rerender({ value: "bio" });
    unmount();

    await advance(500);
    expect(result.current).toBe("b");
  });
});
