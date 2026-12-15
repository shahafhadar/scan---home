import { describe, expect, it } from "vitest";
import { safeNext } from "./next";

describe("safeNext", () => {
  it("keeps a path on this site", () => {
    expect(safeNext("/pair/ABCD-EFGH-JKLM")).toBe("/pair/ABCD-EFGH-JKLM");
    expect(safeNext("/join/abc?x=1")).toBe("/join/abc?x=1");
  });

  it("sends anything that could leave the site home", () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "evil", "", null, 42, "/a\nb", "/" + "a".repeat(400)]) {
      expect(safeNext(bad)).toBe("/");
    }
  });
});
