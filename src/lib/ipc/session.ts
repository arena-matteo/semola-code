// What the app remembers of its last use, whatever project was open (m1-remember-session):
// <data>/session.json, one section per subject.
import { call } from "./call";

/** By section; empty when there is nothing usable. An error when it cannot be read now. */
export function readSession(): Promise<Record<string, unknown>> {
  return call("read_session");
}

/** Writes one section; the others stay. */
export function writeSession(
  section: "terminals" | "epoch",
  json: Record<string, unknown>,
): Promise<void> {
  return call("write_session", { section, json });
}
