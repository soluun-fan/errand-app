import { describe, expect, it } from "vitest";
import { STEPS, stepIndex, stepsFor } from "@/app/(app)/post/post-draft";

describe("post flow steps (quick kinds, 2026-12-02)", () => {
  it("shopping, delivery and rubbish put what and where on one screen", () => {
    expect(stepsFor("shop")).toEqual(["type", "what", "review"]);
    expect(stepsFor("deliver")).toEqual(["type", "what", "review"]);
    expect(stepsFor("trash")).toEqual(["type", "what", "review"]);
    expect(stepsFor("carry")).toEqual(STEPS);
    expect(stepsFor("queue")).toEqual(STEPS);
  });
  it("maps full-flow indexes from the server and repeat links to the screen that shows them", () => {
    const quick = stepsFor("shop");
    expect(stepIndex(quick, 0)).toBe(0);
    expect(stepIndex(quick, 1)).toBe(1);
    expect(stepIndex(quick, 2)).toBe(1); // "where" lives under "what"
    expect(stepIndex(quick, 3)).toBe(2);
    expect(stepIndex(STEPS, 2)).toBe(2);
  });
});
