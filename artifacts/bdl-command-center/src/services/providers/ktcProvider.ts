/**
 * ktcProvider.ts — KeepTradeCut market value provider (offensive/general).
 *
 * TO CONNECT A LIVE SOURCE:
 *   1. Set DATA_SOURCES.ktcMarketValues.url  (e.g. your KTC JSON export URL)
 *   2. Set DATA_SOURCES.ktcMarketValues.enabled = true
 *
 * Expected input row shapes (normaliser handles any of these):
 *   A) { sleeperId, playerName, position, team, age, value, sfValue }
 *   B) { player_id, name, pos, team, age, value, sf_value }
 *   C) { id, playerName, position, team, age, value }
 *
 * Normalized output playerId = "sleeper:<sleeperId>" when a Sleeper ID is
 * present, else a stable name/position key.
 *
 * Do NOT put KTC page-scraping or HTML-parsing logic here — this module
 * only normalises whatever JSON your feed/export provides.
 */

import DATA_SOURCES from "../../config/dataSources";
import { normalizePosition, normalizePlayerName } from "../../utils/normalize";
import type { FormatContext, PlayerMarketValue, ProviderResult } from "./types";

function makePlayerId(raw: Record<string, unknown>): string {
  const sid = raw.sleeperId ?? raw.player_id ?? raw.id;
  if (sid) return `sleeper:${sid}`;
  const name = String(raw.playerName ?? raw.name ?? "").trim();
  const pos  = normalizePosition(String(raw.position ?? raw.pos ?? ""));
  return `ktc:${normalizePlayerName(name)}-${pos.toLowerCase()}`;
}

function normaliseRow(raw: Record<string, unknown>): PlayerMarketValue | null {
  try {
    const name    = String(raw.playerName ?? raw.name ?? "").trim();
    const pos     = normalizePosition(String(raw.position ?? raw.pos ?? ""));
    const team    = String(raw.team ?? "").trim();
    const age     = Number(raw.age ?? 0);
    const value   = Number(raw.value ?? 0);
    const sfValue = raw.sfValue !== undefined ? Number(raw.sfValue)
                  : raw.sf_value !== undefined ? Number(raw.sf_value) : undefined;

    if (!name || !pos || value <= 0) return null;

    return {
      playerId:    makePlayerId(raw),
      name,
      position:    pos,
      team,
      age,
      marketValue: value,
      sfValue,
      source:      "ktc",
      format:      "dynasty_1qb",
    };
  } catch {
    return null;
  }
}

export async function getMarketPlayerValues(
  ctx: FormatContext
): Promise<ProviderResult<PlayerMarketValue>> {
  const cfg = DATA_SOURCES.ktcMarketValues;

  if (!cfg.enabled || !cfg.url) {
    return {
      data:   [],
      source: "ktc",
      loaded: false,
      error:
        "KTC provider not configured. " +
        "Set DATA_SOURCES.ktcMarketValues.url to your KTC JSON export and .enabled = true.",
    };
  }

  try {
    const res  = await fetch(cfg.url, { headers: cfg.headers ?? {} });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw: unknown[] = await res.json();

    const data: PlayerMarketValue[] = [];
    const seen = new Set<string>();

    for (const row of raw) {
      const item = normaliseRow(row as Record<string, unknown>);
      if (!item || seen.has(item.playerId)) continue;
      seen.add(item.playerId);
      // If superflex league, prefer sfValue as the primary marketValue
      if (ctx.superflex && item.sfValue !== undefined) {
        data.push({ ...item, marketValue: item.sfValue, format: "dynasty_sf" });
      } else {
        data.push(item);
      }
    }

    return { data, source: "ktc", loaded: true };
  } catch (err: unknown) {
    return {
      data:   [],
      source: "ktc",
      loaded: false,
      error: `KTC fetch failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
