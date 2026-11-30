import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

it("turns Google autocomplete suggestions into short results, skipping incomplete ones", async () => {
  const { parseGoogleAutocomplete } = await import("@/lib/google-places");
  const body = {
    suggestions: [
      { placePrediction: { placeId: "abc", structuredFormat: { mainText: { text: "Pinecone" }, secondaryText: { text: "Сүхбаатар дүүрэг, Улаанбаатар" } } } },
      { placePrediction: { placeId: "def", text: { text: "Shangri-La" } } },
      { placePrediction: { structuredFormat: { mainText: { text: "no id" } } } },
      { queryPrediction: { text: { text: "pinecone cafe" } } },
    ],
  };
  expect(parseGoogleAutocomplete(body)).toEqual([
    { id: "abc", name: "Pinecone", detail: "Сүхбаатар дүүрэг, Улаанбаатар" },
    { id: "def", name: "Shangri-La", detail: "" },
  ]);
  expect(parseGoogleAutocomplete(null)).toEqual([]);
});
