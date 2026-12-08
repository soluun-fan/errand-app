import { describe, expect, it } from "vitest";
import { STEPS, canAddStop, routeStops, stepIndex, stepsFor, type Draft } from "@/app/(app)/post/post-draft";
import { MAX_STOPS } from "@/lib/engine";

describe("post flow steps (quick kinds 2026-12-02; where and when split 2026-12-08)", () => {
  it("every kind gets its own places screen; quick kinds fold the time into it", () => {
    expect(STEPS).toEqual(["type", "what", "where", "when", "review"]);
    expect(stepsFor("shop")).toEqual(["type", "what", "where", "review"]);
    expect(stepsFor("deliver")).toEqual(["type", "what", "where", "review"]);
    expect(stepsFor("trash")).toEqual(["type", "what", "where", "review"]);
    expect(stepsFor("carry")).toEqual(STEPS);
    expect(stepsFor("queue")).toEqual(STEPS);
  });
  it("maps full-flow indexes from the server and repeat links to the screen that shows them", () => {
    const quick = stepsFor("shop");
    expect(stepIndex(quick, 0)).toBe(0);
    expect(stepIndex(quick, 1)).toBe(1);
    expect(stepIndex(quick, 2)).toBe(2);
    expect(stepIndex(quick, 3)).toBe(2); // "when" lives on the places screen
    expect(stepIndex(quick, 4)).toBe(3);
    expect(stepIndex(STEPS, 3)).toBe(3);
  });
});

describe("stops on the post form (2026-12-08)", () => {
  const draft = (x: Partial<Draft>) => ({ category: "shop" as const, places: undefined, stops: [], ...x });
  it("only route kinds with a pickup carry stops, blank ones dropped", () => {
    const stops = [
      { address: " Second shop ", pin: { lat: 47.92, lng: 106.92 } },
      { address: "", pin: null },
    ];
    expect(routeStops(draft({ stops }))).toEqual([{ address: "Second shop", lat: 47.92, lng: 106.92 }]);
    expect(routeStops(draft({ stops, places: 1 }))).toEqual([]);
    expect(routeStops(draft({ stops, category: "escort" }))).toEqual([]);
    expect(routeStops(draft({ stops, category: "queue" }))).toEqual([]);
  });
  it("stops at the engine's limit", () => {
    const one = { address: "x", pin: null };
    expect(canAddStop(draft({ stops: [] }))).toBe(true);
    expect(canAddStop(draft({ stops: Array.from({ length: MAX_STOPS }, () => one) }))).toBe(false);
    expect(canAddStop(draft({ category: "repair" }))).toBe(false);
  });
});
