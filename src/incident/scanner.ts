import type { Dispatch } from "../domain-events.js";
import { IncidentService } from "./service.js";

export function startTimerScanner(
  service: IncidentService,
  dispatch: Dispatch,
  intervalMs = 5_000,
): () => void {
  const timer = setInterval(() => {
    const events = service.scanDue();
    if (events.length > 0) {
      void dispatch(events).catch((error: unknown) => {
        console.error("incident timer dispatch failed", error);
      });
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
