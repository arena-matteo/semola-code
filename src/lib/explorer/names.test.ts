import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import fixture from "./name-cases.json";
import { checkName, MAX_SEGMENT_BYTES, segments, type NameOs } from "./names";
import { createEntry } from "../ipc/workspace";

/** `ok`, `warn:<issue>,<issue>` or `error:<issue>`, as written in the fixture. */
function outcome(name: string, os: NameOs): string {
  const result = checkName(name, os);
  if (result.error) return `error:${result.error.issue}`;
  if (result.warnings.length === 0) return "ok";
  return `warn:${result.warnings.map((w) => w.issue).join(",")}`;
}

afterEach(() => clearMocks());

describe("checkName", () => {
  it("follows the cases shared with Rust, on Windows and Unix", () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(30);
    for (const c of fixture.cases) {
      expect(outcome(c.name, "windows"), `${JSON.stringify(c.name)} on windows`).toBe(c.windows);
      expect(outcome(c.name, "unix"), `${JSON.stringify(c.name)} on unix`).toBe(c.unix);
    }
  });

  it("counts a segment's length in bytes, like the file system", () => {
    expect(checkName("a".repeat(MAX_SEGMENT_BYTES), "unix")).toEqual({ warnings: [] });
    const long = "é".repeat(128); // 128 letters, 256 bytes
    expect(checkName(long, "unix")).toEqual({ error: { issue: "tooLong", segment: long } });
    expect(checkName(`x/${long}`, "windows").error?.segment).toBe(long);
  });

  it("splits on the system's separators and names each warning's segment", () => {
    expect(segments("x/y", "unix")).toEqual(["x", "y"]);
    expect(segments("x\\y", "unix")).toEqual(["x\\y"]);
    expect(segments("x\\y/z", "windows")).toEqual(["x", "y", "z"]);
    expect(checkName("aux/b?", "unix")).toEqual({
      warnings: [
        { issue: "reserved", segment: "aux" },
        { issue: "invalidChar", segment: "b?" },
      ],
    });
  });
});

describe("createEntry", () => {
  it("asks Rust to create the entry", async () => {
    const calls: [string, unknown][] = [];
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      return { path: "/w/x/y", folders: ["/w/x"], warnings: [] };
    });
    await expect(createEntry("/w", "x/y", "folder")).resolves.toEqual({
      path: "/w/x/y",
      folders: ["/w/x"],
      warnings: [],
    });
    expect(calls).toEqual([["create_entry", { parent: "/w", name: "x/y", kind: "folder" }]]);
  });
});
