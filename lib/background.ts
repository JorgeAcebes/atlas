import { after } from "next/server";

/**
 * Schedules a non-blocking background task inside Next.js `after()` so Vercel serverless
 * functions keep executing until the work settles, with a fire-and-forget fallback for
 * environments outside a Next.js request scope (e.g., Vitest unit tests).
 */
export function runInBackground(task: () => Promise<unknown>): void {
  const safeRunner = async () => {
    try {
      await task();
    } catch {
      // Background errors are best-effort and handled inside individual tasks
    }
  };

  try {
    after(safeRunner);
  } catch {
    void safeRunner();
  }
}
