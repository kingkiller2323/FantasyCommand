/**
 * sleeper.ts — Sleeper platform adapter.
 *
 * All Sleeper-specific API knowledge lives here. App.tsx and service
 * modules import from this file instead of calling Sleeper directly.
 *
 * If you add a new platform adapter (ESPN, Yahoo, etc.), replicate this
 * module's exported interface so the rest of the app can swap adapters
 * without changing business logic.
 */

import { SLEEPER_BASE, CORS_PROXY } from "../../config/dataSources";

// ─── Internal fetch helper ────────────────────────────────────────────────────

async function sleeperFetch<T>(path: string): Promise<T> {
  const url = `${SLEEPER_BASE}${path}`;
  try {
    const res = await fetch(url);
    if (res.ok) return res.json() as Promise<T>;
  } catch {
    // Fall through to CORS proxy
  }
  const proxy = await fetch(`${CORS_PROXY}${encodeURIComponent(url)}`);
  if (!proxy.ok) throw new Error(`Sleeper API error on ${path} (${proxy.status})`);
  return proxy.json() as Promise<T>;
}

// ─── Sleeper raw types (minimal — only fields we use) ─────────────────────────

export interface SleeperLeague {
  league_id: string;
  name: string;
  season: string;
  status: string;
  total_rosters: number;
  settings: {
    type: number;            // 0=redraft, 1=keeper, 2=dynasty
    playoff_teams: number;
    taxi_slots: number;
    reserve_slots: number;
  };
  scoring_settings: Record<string, number>;
  roster_positions: string[];
}

export interface SleeperUser {
  user_id: string;
  username: string;
  display_name: string;
  metadata?: { team_name?: string };
}

export interface SleeperRoster {
  roster_id: number;
  owner_id: string;
  players: string[];
  starters: string[];
  taxi?: string[];
  reserve?: string[];
  settings?: {
    wins: number;
    losses: number;
    fpts: number;
    fpts_decimal: number;
  };
}

export interface SleeperMatchup {
  roster_id: number;
  matchup_id: number;
  points: number;
  starters: string[];
}

export interface SleeperTransaction {
  type: "trade" | "waiver" | "free_agent";
  created: number;
  adds?: Record<string, number>;
  drops?: Record<string, number>;
}

export interface SleeperNflState {
  week: number;
  season: string;
  season_type: string;
}

/** Raw Sleeper player record — a subset of fields */
export interface SleeperPlayer {
  first_name: string;
  last_name: string;
  position: string;
  fantasy_positions?: string[];
  team?: string;
  age?: number;
  injury_status?: string;
  status?: string;
}

// ─── Exported API calls ───────────────────────────────────────────────────────

export async function fetchLeague(leagueId: string): Promise<SleeperLeague> {
  return sleeperFetch<SleeperLeague>(`/league/${leagueId}`);
}

export async function fetchUsers(leagueId: string): Promise<SleeperUser[]> {
  return sleeperFetch<SleeperUser[]>(`/league/${leagueId}/users`);
}

export async function fetchRosters(leagueId: string): Promise<SleeperRoster[]> {
  return sleeperFetch<SleeperRoster[]>(`/league/${leagueId}/rosters`);
}

export async function fetchMatchups(
  leagueId: string,
  week: number
): Promise<SleeperMatchup[]> {
  return sleeperFetch<SleeperMatchup[]>(`/league/${leagueId}/matchups/${week}`);
}

export async function fetchTransactions(
  leagueId: string,
  week: number = 1
): Promise<SleeperTransaction[]> {
  return sleeperFetch<SleeperTransaction[]>(
    `/league/${leagueId}/transactions/${week}`
  );
}

export async function fetchNflState(): Promise<SleeperNflState> {
  return sleeperFetch<SleeperNflState>("/state/nfl");
}

/**
 * Fetch the full Sleeper player universe.
 * Large request (~5 MB) — call once and cache in component state.
 */
export async function fetchAllPlayers(): Promise<Record<string, SleeperPlayer>> {
  return sleeperFetch<Record<string, SleeperPlayer>>("/players/nfl");
}

// ─── Derived helpers ──────────────────────────────────────────────────────────

/** Get the primary display name for a roster */
export function sleeperTeamName(
  roster: SleeperRoster,
  users: SleeperUser[]
): string {
  const u = users.find((u) => u.user_id === roster.owner_id);
  return u?.metadata?.team_name ?? u?.display_name ?? `Team ${roster.roster_id}`;
}

/** Primary fantasy position for a Sleeper player record */
export function sleeperPrimaryPosition(p: SleeperPlayer): string {
  return p.fantasy_positions?.[0] ?? p.position ?? "?";
}

/** Build the format context from a SleeperLeague record */
export function sleeperFormatContext(
  league: SleeperLeague,
  rosters: SleeperRoster[]
): import("../providers/types").FormatContext {
  const positions = league.roster_positions ?? [];
  const superflex = positions.filter((p) => p === "SUPER_FLEX").length > 0
                 || positions.filter((p) => p === "QB").length >= 2;
  const tePremium = (league.scoring_settings?.["rec_te"] ?? 0) > 0.5;
  const idpEnabled = positions.some((p) =>
    ["DL", "LB", "DB", "IDP_FLEX"].includes(p)
  );

  // Count starters by position
  const starterCounts: Partial<Record<string, number>> = {};
  for (const pos of positions) {
    starterCounts[pos] = (starterCounts[pos] ?? 0) + 1;
  }

  return {
    superflex,
    tePremium,
    idpEnabled,
    leagueSize: rosters.length,
    starterCounts,
  };
}
