/**
 * scheduler.ts
 * Runs the KTC scraper on startup if data is absent/stale/empty,
 * then every 24 h via node-cron.
 */

import cron              from "node-cron";
import { existsSync, statSync } from "fs";
import path              from "path";
import { fileURLToPath } from "url";
import { runKtcScrape, readKtcValues } from "./ktcScraper.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE  = path.resolve(__dirname, "../../data/ktc_values.json");

async function needsScrape(): Promise<boolean> {
  if (!existsSync(OUT_FILE)) return true;
  try {
    const { mtimeMs } = statSync(OUT_FILE);
    if ((Date.now() - mtimeMs) > 25 * 60 * 60 * 1000) return true; // > 25 h old
    // Also scrape if file exists but has 0 records
    const data = await readKtcValues();
    return data.length === 0;
  } catch {
    return true;
  }
}

export async function startScheduler(): Promise<void> {
  if (await needsScrape()) {
    console.log("[KTC] No valid cache — triggering initial scrape");
    runKtcScrape().then(players => {
      if (!players) {
        console.warn("[KTC] Initial scrape failed — will retry at 03:00");
      }
    });
  } else {
    const data = await readKtcValues();
    console.log(`[KTC] ${data.length} players loaded from cache`);
  }

  // Daily at 03:00
  cron.schedule("0 3 * * *", () => {
    console.log("[KTC] Daily scrape triggered");
    runKtcScrape();
  });

  console.log("[Scheduler] KTC scraper scheduled (daily @ 03:00)");
}
