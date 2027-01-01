// What the Epoch tab shows (m1-epoch-converter, THINK 6): kept for the session in memory, so the
// zone, the fields and the pause survive closing the panel or switching its tab. The shell brings all
// but the pause back at the next start (m1-remember-session, THINK 13).
import { localZone, type UnitChoice } from "./epoch";

export interface EpochState {
  zone: string;
  epochText: string;
  unitChoice: UnitChoice;
  dateText: string;
  paused: boolean;
  /** The instant Now stopped at, while paused (review R4). */
  pausedAt: bigint | null;
}

export const epochState: EpochState = $state(initialEpochState());

export function initialEpochState(): EpochState {
  return {
    zone: localZone(),
    epochText: "",
    unitChoice: "auto",
    dateText: "",
    paused: false,
    pausedAt: null,
  };
}

/** Back to the start (tests). */
export function resetEpochState(): void {
  Object.assign(epochState, initialEpochState());
}
