/**
 * scheduler.ts
 *
 * Manages the KTC scraper cron job.
 * Uses the scrape lock from ktcCache.ts so scrapes never overlap.
 * Runs every 6 hours.  Also triggers an immediate scrape on startup
 * if cache is missing or empty.
 */

import cron                  from "node-cron";
import { initCacheTimestamp, scrapeWithLock, cacheExists } from "./ktcCache.js";
import { readKtcValues }     from "./ktcScraper.js";

export async function startScheduler(): Promise<void> {
  // Seed the in-memory timestamp from disk
  initCacheTimestamp();

  const empty = !cacheExists() || (await readKtcValues()).length === 0;

  if (empty) {
    console.log("[Scheduler] Cache missing or empty — triggering immediate scrape");
    // Non-blocking: fire and log result
    scrapeWithLock().then(players => {
      if (!players) {
        console.warn("[Scheduler] Startup scrape failed — API returns 503 until next attempt");
      }
    }).catch(err => console.error("[Scheduler] Startup scrape error:", err));
  } else {
    const players = await readKtcValues();
    console.log(`[Scheduler] Cache OK — ${players.length} players loaded from disk`);
  }

  // Run every 6 hours: 0:00, 6:00, 12:00, 18:00
  cron.schedule("0 0,6,12,18 * * *", () => {
    console.log("[Scheduler] 6-hour cron — triggering KTC scrape");
    scrapeWithLock().catch(err =>
      console.error("[Scheduler] Cron scrape error:", err)
    );
  });

  console.log("[Scheduler] KTC scraper scheduled (every 6 h at :00)");
}
