// What the Epoch tab shows (m1-epoch-converter, THINK 6): kept for the session in memory, so the
// zone, the fields and the pause survive closing the panel or switching its tab. Nothing is saved.
import { localZone, type UnitChoice } from "./epoch";

export interface EpochState {
  zone: string;
  epochText: string;
  unitChoice: UnitChoice;
  dateText: string;
  paused: boolean;
}

export const epochState: EpochState = $state(initialEpochState());

export function initialEpochState(): EpochState {
  return { zone: localZone(), epochText: "", unitChoice: "auto", dateText: "", paused: false };
}

/** Back to the start (tests). */
export function resetEpochState(): void {
  Object.assign(epochState, initialEpochState());
}
