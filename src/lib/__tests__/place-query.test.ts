import { afterEach, expect, it, vi } from "vitest";
import { cyrillicToLatin, expandShorthand, latinToCyrillic, queryVariants } from "@/lib/place-query";
import { searchPlaces } from "@/lib/geocode";

/** OpenStreetMap misses a lot of Ulaanbaatar: a search that finds little is tried again written another way (2026-12-01). */
afterEach(() => vi.unstubAllGlobals());

it("Latin typing becomes Cyrillic the way Mongolians type it", () => {
  expect(latinToCyrillic("nomin")).toBe("номин");
  expect(latinToCyrillic("Zaisan")).toBe("зайсан");
  expect(latinToCyrillic("Khan-Uul")).toBe("хан-уул");
  expect(latinToCyrillic("Ikh delguur")).toBe("их дэлгуур");
  expect(latinToCyrillic("tsetserleg")).toBe("цэцэрлэг");
});

it("Cyrillic brand names become Latin", () => {
  expect(cyrillicToLatin("эмарт")).toBe("emart");
  expect(cyrillicToLatin("Хаан банк")).toBe("khaan bank");
});

it("Ulaanbaatar shorthand becomes the full words", () => {
  expect(expandShorthand("13 хор")).toBe("13-р хороолол");
  expect(expandShorthand("13-р хор")).toBe("13-р хороолол");
  expect(expandShorthand("3 хор 45 байр")).toBe("3-р хороолол 45-р байр");
  expect(expandShorthand("бзд номин")).toBe("Баянзүрх номин");
  expect(expandShorthand("хорих")).toBe("хорих"); // whole words only
});

it("at most two other ways, never the text itself", () => {
  expect(queryVariants("nomin")).toEqual(["номин"]);
  expect(queryVariants("13 hor")).toEqual(["13 хор", "13-р хороолол"]);
  expect(queryVariants("13 хор")).toEqual(["13-р хороолол"]);
  expect(queryVariants("эмарт")).toEqual(["emart"]);
  expect(queryVariants("Номин")).toEqual(["nomin"]);
  expect(queryVariants("123")).toEqual([]);
});

const feature = (id: number, name: string, lng = 106.9, lat = 47.9) => ({
  geometry: { coordinates: [lng, lat] },
  properties: { osm_type: "N", osm_id: id, name },
});

it("tries again only when little is found, and merges without repeats", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: URL) => {
    const q = url.searchParams.get("q") as string;
    asked.push(q);
    const features = q === "nomin" ? [] : q === "номин" ? [feature(1, "Номин"), feature(2, "Номин Юнайтед", 106.95)] : [];
    return new Response(JSON.stringify({ features }));
  });
  expect((await searchPlaces("nomin")).map((r) => r.name)).toEqual(["Номин", "Номин Юнайтед"]);
  expect(asked).toEqual(["nomin", "номин"]);

  asked.length = 0;
  vi.stubGlobal("fetch", async (url: URL) => {
    asked.push(url.searchParams.get("q") as string);
    return new Response(JSON.stringify({ features: [feature(1, "A"), feature(2, "B", 106.91), feature(3, "C", 106.92)] }));
  });
  await searchPlaces("nomin");
  expect(asked).toEqual(["nomin"]); // enough the first time: no extra searches
});

it("clear shorthand searches the full words first", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: URL) => {
    asked.push(url.searchParams.get("q") as string);
    return new Response(JSON.stringify({ features: [feature(1, "13-р хороолол"), feature(2, "B", 106.91), feature(3, "C", 106.92)] }));
  });
  await searchPlaces("13 хор");
  expect(asked).toEqual(["13-р хороолол"]);
});

it("an extra search that fails doesn't lose the first results", async () => {
  vi.stubGlobal("fetch", async (url: URL) =>
    url.searchParams.get("q") === "nomin"
      ? new Response(JSON.stringify({ features: [feature(1, "Nomin")] }))
      : new Response("", { status: 500 }),
  );
  expect((await searchPlaces("nomin")).map((r) => r.name)).toEqual(["Nomin"]);
});
