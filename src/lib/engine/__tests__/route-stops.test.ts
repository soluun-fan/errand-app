import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, MAX_STOPS, createErrand, roadKm, routeKm, type NewErrandInput } from "../index";
import { T0, customer } from "./helpers";

// Sükhbaatar Square, ~2 km north and ~2 km further north again
const SQ = { lat: 47.9186, lng: 106.9177 };
const N2 = { lat: 47.9366, lng: 106.9177 };
const N4 = { lat: 47.9546, lng: 106.9177 };

const post = (input: Partial<NewErrandInput>) =>
  createErrand(
    {
      id: "S1",
      title: "Two shops",
      description: "Bread from one, milk from the other",
      category: "shop",
      mode: "now",
      pickupAddress: "Nomin",
      address: "Home",
      itemBudget: 0,
      fee: 40_000,
      customerId: "c1",
      ...input,
    },
    { now: T0, actor: customer("c1") },
    DEFAULT_CONFIG,
  ).deal;

describe("route distance (multi-stop, 2026-12-08)", () => {
  it("adds the legs; two points equal roadKm", () => {
    expect(routeKm([SQ, N2])).toBe(roadKm(SQ, N2));
    expect(routeKm([SQ, N2, SQ])).toBeCloseTo(roadKm(SQ, N2) * 2, 5);
    expect(routeKm([SQ])).toBe(0);
  });
});

describe("stops between the pickup and the drop-off", () => {
  it("measures along every pinned stop, whatever the client claims", () => {
    // pickup at the square, a stop 4 km north, drop-off back 2 km north: 2.6 + … not the 2.6 straight to the drop
    const d = post({
      pickupLocation: SQ,
      location: N2,
      details: { km: 0.1, stops: [{ address: "Second shop", lat: N4.lat, lng: N4.lng }] },
    });
    expect(d.details.stops).toEqual([{ address: "Second shop", lat: N4.lat, lng: N4.lng }]);
    expect(d.details.km).toBe(routeKm([SQ, N4, N2]));
    expect(d.details.km).toBeGreaterThan(roadKm(SQ, N2));
  });

  it("an unpinned stop keeps the customer's estimate, but never below the pinned route", () => {
    const low = post({ pickupLocation: SQ, location: N4, details: { km: 1, stops: [{ address: "Somewhere", lat: null, lng: null }] } });
    expect(low.details.km).toBe(roadKm(SQ, N4));
    const high = post({ pickupLocation: SQ, location: N4, details: { km: 10, stops: [{ address: "Somewhere", lat: null, lng: null }] } });
    expect(high.details.km).toBe(10);
    const far = { address: "Far shop", lat: N2.lat, lng: N2.lng };
    const mixed = post({
      pickupLocation: SQ,
      location: N4,
      details: { km: 0, stops: [far, { address: "Somewhere", lat: null, lng: null }] },
    });
    expect(mixed.details.km).toBe(routeKm([SQ, N2, N4]));
  });

  it("refuses a stop with only half a pin", () => {
    expect(() => post({ pickupLocation: SQ, location: N4, details: { km: 1, stops: [{ address: "x", lat: N2.lat, lng: null }] } })).toThrow(
      /both lat and lng/,
    );
  });

  it("drops empty stops and keeps tasks without stops as before", () => {
    const d = post({ pickupLocation: SQ, location: N2, details: { km: 0, stops: [{ address: "  ", lat: null, lng: null }] } });
    expect(d.details.stops).toBeUndefined();
    expect(d.details.km).toBe(roadKm(SQ, N2));
  });

  it("refuses stops without a pickup, on kinds that are one trip A → B, and too many", () => {
    const stop = { address: "Second shop", lat: null, lng: null };
    expect(() => post({ pickupAddress: "", details: { km: 2, stops: [stop] } })).toThrow(/cannot have stops/);
    expect(() => post({ category: "escort", fee: 40_000, details: { km: 2, stops: [stop] } })).toThrow(/cannot have stops/);
    expect(() => post({ details: { km: 2, stops: Array.from({ length: MAX_STOPS + 1 }, () => stop) } })).toThrow(/At most/);
  });

  it("refuses a stop pinned outside Mongolia", () => {
    expect(() => post({ details: { km: 2, stops: [{ address: "Far", lat: 106.9, lng: 47.9 }] } })).toThrow(/inside Mongolia/);
  });
});
