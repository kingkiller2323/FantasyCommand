/**
 * idpProvider.ts — IDP Trade Calculator market value provider (DL / LB / DB).
 *
 * TO CONNECT A LIVE SOURCE:
 *   1. Set DATA_SOURCES.idpMarketValues.url  (e.g. your IDP JSON export URL)
 *   2. Set DATA_SOURCES.idpMarketValues.enabled = true
 *
 * Expected input row shape:
 *   { sleeperId?, playerName, position, team, age, value, scoringModel? }
 *
 * scoringModel values: "big3" | "big6" | "tackles_heavy" | etc.
 *
 * Do NOT hardcode IDP Trade Calculator page structure here — only JSON normalisation.
 */

import DATA_SOURCES from "../../config/dataSources";
import { normalizePosition, normalizePlayerName } from "../../utils/normalize";
import type { FormatContext, PlayerMarketValue, ProviderResult } from "./types";

function makePlayerId(raw: Record<string, unknown>): string {
  const sid = raw.sleeperId ?? raw.player_id ?? raw.id;
  if (sid) return `sleeper:${sid}`;
  const name = String(raw.playerName ?? raw.name ?? "").trim();
  const pos  = normalizePosition(String(raw.position ?? raw.pos ?? ""));
  return `idp:${normalizePlayerName(name)}-${pos.toLowerCase()}`;
}

function normaliseRow(raw: Record<string, unknown>): PlayerMarketValue | null {
  try {
    const name  = String(raw.playerName ?? raw.name ?? "").trim();
    const pos   = normalizePosition(String(raw.position ?? raw.pos ?? ""));
    const team  = String(raw.team ?? "").trim();
    const age   = Number(raw.age ?? 0);
    const value = Number(raw.value ?? 0);

    if (!name || !pos || value <= 0) return null;

    return {
      playerId:     makePlayerId(raw),
      name,
      position:     pos,
      team,
      age,
      marketValue:  value,
      source:       "idp_trade_calculator",
      format:       "idp",
      scoringModel: raw.scoringModel ? String(raw.scoringModel) : undefined,
    };
  } catch {
    return null;
  }
}

export async function getIdpPlayerValues(
  _ctx: FormatContext
): Promise<ProviderResult<PlayerMarketValue>> {
  const cfg = DATA_SOURCES.idpMarketValues;

  if (!cfg.enabled || !cfg.url) {
    return {
      data:   [],
      source: "idp_trade_calculator",
      loaded: false,
      error:
        "IDP provider not configured. " +
        "Set DATA_SOURCES.idpMarketValues.url to your IDP JSON export and .enabled = true.",
    };
  }

  try {
    const res = await fetch(cfg.url, { headers: cfg.headers ?? {} });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw: unknown[] = await res.json();

    const data: PlayerMarketValue[] = [];
    const seen = new Set<string>();

    for (const row of raw) {
      const item = normaliseRow(row as Record<string, unknown>);
      if (!item || seen.has(item.playerId)) continue;
      seen.add(item.playerId);
      data.push(item);
    }

    return { data, source: "idp_trade_calculator", loaded: true };
  } catch (err: unknown) {
    return {
      data:   [],
      source: "idp_trade_calculator",
      loaded: false,
      error: `IDP fetch failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
