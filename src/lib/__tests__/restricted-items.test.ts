import { describe, expect, it } from "vitest";
import { restrictedItem } from "@/lib/restricted-items";

describe("restrictedItem", () => {
  it("spots medicine, alcohol and tobacco in Cyrillic and Latin", () => {
    expect(restrictedItem("Эмийн сангаас эм авчирч өгөөч")).toBe("medicine");
    expect(restrictedItem("pharmacy run")).toBe("medicine");
    expect(restrictedItem("2 шил архи")).toBe("alcohol");
    expect(restrictedItem("tamhi avaad ir")).toBe("tobacco");
  });
  it("does not flag ordinary words that start the same way", () => {
    expect(restrictedItem("эмээдээ хоол хүргэх")).toBeNull(); // grandma, not medicine
    expect(restrictedItem("Номиноос Атар талх авчрах")).toBeNull();
    expect(restrictedItem("")).toBeNull();
  });
});
