/**
 * ktcScraper.ts
 *
 * Node.js KTC value scraper.
 * Writes to a temp file first, then atomically renames to ktc_values.json.
 * On failure the last successful JSON is preserved untouched.
 *
 * Output shape per record:
 *   { playerName, position, team, age, value, sfValue }
 */

import { writeFile, rename, readFile } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR   = path.resolve(__dirname, "../../data");
const OUT_FILE   = path.join(DATA_DIR, "ktc_values.json");
const TMP_FILE   = path.join(DATA_DIR, "ktc_values.tmp.json");

export interface KtcPlayer {
  playerName: string;
  position:   string;
  team:       string;
  age:        number;
  value:      number;
  sfValue:    number;
}

// ─── KTC API endpoints to try in order ───────────────────────────────────────

const KTC_ENDPOINTS = [
  // KTC's internal rankings JSON (works as of 2025 – may change)
  "https://keeptradecut.com/dynasty-rankings/rankings-json?format=dynasty",
  // Alternate known path
  "https://keeptradecut.com/api/players?format=dynasty",
];

/** Attempt to normalise a raw KTC player record from any known shape */
function normalise(raw: Record<string, unknown>): KtcPlayer | null {
  try {
    // Shape A: { playerName, position, team, superflexValues, oneQBValues }
    if (typeof raw.playerName === "string") {
      const name  = raw.playerName.trim();
      const pos   = String(raw.position ?? "").trim().toUpperCase();
      const team  = String(raw.team ?? "").trim();
      const age   = Number(raw.age ?? 0);

      // KTC nested value shapes
      const sfVal = Number(
        (raw.superflexValues as any)?.["1"] ??
        raw.sfValue ??
        raw.sf_value ??
        0
      );
      const val   = Number(
        (raw.oneQBValues as any)?.["1"] ??
        raw.value ??
        raw.oneQbValue ??
        sfVal
      );

      if (!name || !pos || (val <= 0 && sfVal <= 0)) return null;
      return { playerName: name, position: pos, team, age, value: val, sfValue: sfVal };
    }

    // Shape B: { name, pos, team, age, value, sf_value }
    if (typeof raw.name === "string") {
      const name  = raw.name.trim();
      const pos   = String(raw.pos ?? raw.position ?? "").trim().toUpperCase();
      const team  = String(raw.team ?? "").trim();
      const age   = Number(raw.age ?? 0);
      const val   = Number(raw.value ?? 0);
      const sfVal = Number(raw.sf_value ?? raw.sfValue ?? val);
      if (!name || !pos || val <= 0) return null;
      return { playerName: name, position: pos, team, age, value: val, sfValue: sfVal };
    }

    return null;
  } catch {
    return null;
  }
}

/** Attempt to scrape KTC from a single endpoint */
async function tryEndpoint(url: string): Promise<KtcPlayer[]> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; DynastyCommand/1.0)",
      "Accept":     "application/json",
    },
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("json")) {
    throw new Error(`Non-JSON response (${contentType}) from ${url}`);
  }

  const raw: unknown = await res.json();
  const rows: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as any)?.players)
    ? (raw as any).players
    : Array.isArray((raw as any)?.data)
    ? (raw as any).data
    : [];

  const players: KtcPlayer[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    const item = normalise(row as Record<string, unknown>);
    if (!item) continue;
    const key = `${item.playerName}|${item.position}`;
    if (seen.has(key)) continue;
    seen.add(key);
    players.push(item);
  }

  if (players.length < 10) {
    throw new Error(`Too few players (${players.length}) from ${url} — likely wrong format`);
  }

  return players;
}

/**
 * Run the full scrape. Tries each endpoint in order.
 * On success: writes TMP then atomically renames to OUT_FILE.
 * On failure: logs error, leaves OUT_FILE untouched.
 * Returns the player list on success, null on failure.
 */
export async function runKtcScrape(): Promise<KtcPlayer[] | null> {
  console.log("[KTC] Starting scrape …");

  let lastError: Error | null = null;

  for (const url of KTC_ENDPOINTS) {
    try {
      const players = await tryEndpoint(url);
      const json    = JSON.stringify(players, null, 2);

      await writeFile(TMP_FILE, json, "utf8");
      await rename(TMP_FILE, OUT_FILE);

      console.log(`[KTC] ✓ Scraped ${players.length} players from ${url}`);
      return players;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      console.warn(`[KTC] Endpoint failed (${url}): ${lastError.message}`);
    }
  }

  console.error(`[KTC] All endpoints failed. Last error: ${lastError?.message}`);
  return null;
}

/** Read the last successful scrape from disk (serves stale data on failure) */
export async function readKtcValues(): Promise<KtcPlayer[]> {
  if (!existsSync(OUT_FILE)) return [];
  try {
    const raw = await readFile(OUT_FILE, "utf8");
    return JSON.parse(raw) as KtcPlayer[];
  } catch {
    return [];
  }
}
