/**
 * manualLeague.ts — Manual league setup (any platform).
 *
 * Provides the default league config for manually entered leagues and
 * a factory that converts the manual settings form into the same
 * FormatContext + league shape used by the Sleeper adapter.
 *
 * When a user enters their league manually, this module is the only
 * place that knows about the form fields — everything else uses the
 * normalised output types.
 */

import type { FormatContext } from "./providers/types";

// ─── Manual league definition ─────────────────────────────────────────────────

export interface ManualRosterEntry {
  name: string;
  position: string;
  team?: string;
  age?: number;
  note?: string;
}

export interface ManualPickEntry {
  year: number;
  round: number;
  bucket: "early" | "mid" | "late";
  fromTeam?: string;
}

export interface ManualTeam {
  id: string;
  name: string;
  wins: number;
  losses: number;
  players: ManualRosterEntry[];
  picks: ManualPickEntry[];
}

export interface ManualLeagueSettings {
  name: string;
  platform: string;        // "ESPN" | "Yahoo" | "NFL" | "Other" | etc.
  season: number;
  leagueSize: number;
  superflex: boolean;
  tePremium: boolean;
  idpEnabled: boolean;
  playoffTeams: number;
  taxiSlots: number;
  irSlots: number;
  /** Number of starters by position key, e.g. { QB: 1, RB: 2, WR: 3, TE: 1, FLEX: 1 } */
  starterCounts: Partial<Record<string, number>>;
  teams: ManualTeam[];
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

export function defaultManualSettings(): ManualLeagueSettings {
  return {
    name:         "My League",
    platform:     "Other",
    season:       new Date().getFullYear(),
    leagueSize:   12,
    superflex:    false,
    tePremium:    false,
    idpEnabled:   false,
    playoffTeams: 6,
    taxiSlots:    3,
    irSlots:      1,
    starterCounts: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1 },
    teams: [],
  };
}

// ─── Converter ────────────────────────────────────────────────────────────────

/** Convert manual settings to the FormatContext used by the valuation engine */
export function manualSettingsToFormatContext(
  settings: ManualLeagueSettings
): FormatContext {
  return {
    superflex:    settings.superflex,
    tePremium:    settings.tePremium,
    idpEnabled:   settings.idpEnabled,
    leagueSize:   settings.leagueSize,
    starterCounts: settings.starterCounts,
  };
}

// ─── Persistence helpers ──────────────────────────────────────────────────────

const STORAGE_KEY = "manual_league_settings";

export function saveManualSettings(settings: ManualLeagueSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage unavailable — silently ignore
  }
}

export function loadManualSettings(): ManualLeagueSettings | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as ManualLeagueSettings;
  } catch {
    return null;
  }
}
