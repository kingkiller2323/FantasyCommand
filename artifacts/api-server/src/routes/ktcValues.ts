/**
 * GET /api/ktc-values
 *
 * Returns the latest KTC dynasty player values from disk.
 * If the last scrape failed, returns the previous successful result.
 * If no data exists yet, returns an empty array with a 503.
 */

import { Router }       from "express";
import { readKtcValues } from "../lib/ktcScraper.js";

const router = Router();

router.get("/ktc-values", async (_req, res) => {
  try {
    const players = await readKtcValues();

    if (players.length === 0) {
      res.status(503).json({
        error: "KTC data not yet available — scrape pending or failed",
        data: [],
      });
      return;
    }

    res.json({
      data:       players,
      count:      players.length,
      source:     "ktc",
      format:     "dynasty",
      servedAt:   new Date().toISOString(),
    });
  } catch (err) {
    console.error("[/api/ktc-values]", err);
    res.status(500).json({ error: "Internal server error", data: [] });
  }
});

export default router;
