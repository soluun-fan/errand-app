import { expect, it } from "vitest";
import { TRAIL_MAX_AGE_MS, TRAIL_MAX_POINTS, addTrailPoint, cleanTrail } from "@/lib/trail-rules";

/** Offline trail (2026-12-01): positions wait on the phone while there's no data. */
const now = Date.UTC(2026, 11, 1, 6);
const p = (s: number, lat = 47.9, lng = 106.9) => ({ lat, lng, at: now + s * 1000 });

it("keeps one point per 20 seconds, drops broken and too-old points, and caps the queue", () => {
  let q = addTrailPoint([], p(0), now);
  q = addTrailPoint(q, p(10), now); // too soon
  q = addTrailPoint(q, p(25), now);
  q = addTrailPoint(q, { lat: 200, lng: 0, at: now + 50_000 }, now); // not a place
  expect(q.map((x) => x.at)).toEqual([now, now + 25_000]);
  expect(addTrailPoint([{ lat: 47.9, lng: 106.9, at: now - TRAIL_MAX_AGE_MS - 1 }], p(0), now)).toHaveLength(1);
  let big: ReturnType<typeof addTrailPoint> = [];
  for (let i = 0; i < TRAIL_MAX_POINTS + 10; i++) big = addTrailPoint(big, p(i * 20), now + i * 20_000);
  expect(big).toHaveLength(TRAIL_MAX_POINTS);
  expect(big[0].at).toBe(now + 10 * 20_000); // the oldest went first
});

it("the server takes only real places, in time order, not from the future, not older than a day", () => {
  const input = [p(40), p(0), { lat: "x" }, null, p(200), { lat: 47.9, lng: 106.9, at: now - TRAIL_MAX_AGE_MS - 1 }];
  expect(cleanTrail(input, now + 60_000).map((x) => x.at)).toEqual([now, now + 40_000]);
  expect(cleanTrail("nope", now)).toEqual([]);
});
