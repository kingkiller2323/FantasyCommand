/**
 * ktcProvider.ts — KTC market value provider.
 *
 * In production this hits the backend GET /api/ktc-values endpoint,
 * which serves data scraped by the server-side KTC scraper.
 * The frontend never calls KTC directly — all scraping stays server-side.
 *
 * Output shape:
 *   { playerName, position, team, age, value, sfValue }
 *   mapped to PlayerMarketValue with playerId = "sleeper:<id>" when
 *   available, else "ktc:<normalized-name>-<pos>".
 *
 * Do NOT put KTC page-scraping logic here.
 * Do NOT import IDP values here (IDP uses VORP from leagueContext.ts).
 */

import { normalizePosition, normalizePlayerName } from "../../utils/normalize";
import type { FormatContext, PlayerMarketValue, ProviderResult } from "./types";

/** Shape returned by GET /api/ktc-values */
interface KtcApiRecord {
  playerName: string;
  position:   string;
  team:       string;
  age:        number;
  value:      number;
  sfValue:    number;
}

/** Resolve the backend API URL via Vite proxy (/api/*) */
function apiUrl(): string {
  // Vite proxy forwards /api/* to the Express server.
  // In production, set VITE_API_BASE to the deployed backend URL.
  const base = (typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_API_BASE) || "";
  return `${base}/api/ktc-values`;
}

function toPlayerId(raw: KtcApiRecord): string {
  const name = normalizePlayerName(raw.playerName);
  const pos  = normalizePosition(raw.position).toLowerCase();
  return `ktc:${name}-${pos}`;
}

function normaliseRecord(raw: KtcApiRecord, ctx: FormatContext): PlayerMarketValue | null {
  try {
    const name  = raw.playerName?.trim();
    const pos   = normalizePosition(raw.position ?? "");
    if (!name || !pos) return null;

    const baseValue = ctx.superflex && raw.sfValue > 0 ? raw.sfValue : raw.value;
    if (baseValue <= 0) return null;

    return {
      playerId:    toPlayerId(raw),
      name,
      position:    pos,
      team:        raw.team ?? "",
      age:         raw.age ?? 0,
      marketValue: raw.value,
      sfValue:     raw.sfValue > 0 ? raw.sfValue : undefined,
      source:      "ktc",
      format:      ctx.superflex ? "dynasty_sf" : "dynasty_1qb",
    };
  } catch {
    return null;
  }
}

export async function getMarketPlayerValues(
  ctx: FormatContext
): Promise<ProviderResult<PlayerMarketValue>> {
  try {
    const res = await fetch(apiUrl(), {
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      return {
        data:   [],
        source: "ktc",
        loaded: false,
        error:  `Backend returned HTTP ${res.status} — scrape may be pending`,
      };
    }

    const json: { data?: KtcApiRecord[]; error?: string } = await res.json();

    if (!json.data || json.data.length === 0) {
      return {
        data:   [],
        source: "ktc",
        loaded: false,
        error:  json.error ?? "KTC data not yet available — scrape pending",
      };
    }

    const players: PlayerMarketValue[] = [];
    const seen = new Set<string>();

    for (const raw of json.data) {
      const item = normaliseRecord(raw, ctx);
      if (!item || seen.has(item.playerId)) continue;
      seen.add(item.playerId);
      players.push(item);
    }

    return { data: players, source: "ktc", loaded: true };
  } catch (err: unknown) {
    return {
      data:   [],
      source: "ktc",
      loaded: false,
      error:  `KTC provider fetch failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
