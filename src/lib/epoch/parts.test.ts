import { describe, expect, it } from "vitest";
import { isoParts, numberParts, rfcParts, type Part } from "./parts";

const joined = (parts: Part[]) => parts.map((p) => p.text).join("");
const show = (parts: Part[]) => parts.map((p) => `${p.kind}${p.spaced ? "+" : ""}:${p.text}`);

describe("parts", () => {
  it.each(["0", "12", "123", "1234", "-1", "-1700000000", "1700000000123456789"])(
    "groups the digits of %s by three, from the right",
    (text) => {
      const parts = numberParts(text);
      expect(joined(parts)).toBe(text);
      const groups = parts.filter((p) => p.kind === "digits");
      expect(groups.slice(1).every((g) => g.text.length === 3 && g.spaced)).toBe(true);
      expect(groups[0]!.spaced).toBeUndefined();
    },
  );

  it("keeps the sign apart", () => {
    expect(show(numberParts("-1700000000"))).toEqual([
      "sign:-",
      "digits:1",
      "digits+:700",
      "digits+:000",
      "digits+:000",
    ]);
  });

  it("splits ISO dates", () => {
    expect(show(isoParts("2023-11-14T22:13:20.123456789Z"))).toEqual([
      "date:2023-11-14",
      "sep:T",
      "time:22:13:20",
      "fraction:.123456789",
      "zone:Z",
    ]);
    expect(show(isoParts("+275760-09-13T00:00:00+05:30"))).toEqual([
      "date:+275760-09-13",
      "sep:T",
      "time:00:00:00",
      "zone:+05:30",
    ]);
    expect(show(isoParts("odd"))).toEqual(["sep:odd"]);
  });

  it("splits RFC 2822 dates", () => {
    const text = "Tue, 14 Nov 2023 23:13:20 +0100";
    expect(joined(rfcParts(text))).toBe(text);
    expect(show(rfcParts(text))).toEqual([
      "name:Tue",
      "sep:, ",
      "date:14 Nov 2023",
      "sep: ",
      "time:23:13:20",
      "sep: ",
      "zone:+0100",
    ]);
  });
});
