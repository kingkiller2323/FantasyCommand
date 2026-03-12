/**
 * Canonical normalized shapes for all provider outputs.
 * Every external source maps into one of these before touching app logic.
 */

export interface ProviderResult<T> {
  data: T[];
  source: string;
  loaded: boolean;
  error?: string;
}

/**
 * Player market value (KTC-style or IDP-style).
 * playerId format: "sleeper:<sleeperId>" when origin is Sleeper,
 *                  or a normalized key like "ktc:bijan-robinson-rb".
 */
export interface PlayerMarketValue {
  playerId: string;
  name: string;
  position: string;
  team: string;
  age: number;
  marketValue: number;
  sfValue?: number;          // superflex-adjusted, if available
  source: string;            // e.g. "ktc" | "idp_trade_calculator"
  format: string;            // e.g. "dynasty_sf" | "dynasty_1qb" | "idp"
  scoringModel?: string;     // IDP-specific e.g. "big3" | "big6"
}

/**
 * Dynasty consensus ranking (FantasyPros-style).
 */
export interface DynastyConsensusRank {
  playerId: string;
  name: string;
  position: string;
  team?: string;
  consensusRank: number;
  tier: number;
  source: string;            // e.g. "fantasypros_dynasty"
}

/**
 * Rookie consensus ranking.
 * playerId format: "rookie:<classYear>:<normalized-name-pos>"
 */
export interface RookieConsensusRank {
  playerId: string;
  name: string;
  position: string;
  school?: string;
  classYear: number;
  consensusRank: number;
  tier: number;
  note?: string;
  source: string;            // e.g. "fantasypros_rookie"
}

/**
 * Pick value record.
 * pickKey format: "<year>_<round>_<bucket>"  e.g. "2027_1_mid"
 */
export interface PickValue {
  pickKey: string;
  displayName: string;       // e.g. "2027 1st (Mid)"
  round: number;
  yearOffset: number;        // 0 = current year, 1 = next, ...
  bucket: "early" | "mid" | "late" | "fixed";
  marketValue: number;
  source: string;            // e.g. "derived"
}

/** Player metadata record */
export interface PlayerMetadata {
  playerId: string;
  name: string;
  position: string;
  team?: string;
  age?: number;
  injuryStatus?: string;
  status?: string;
}

/** Format context passed to providers for league-specific adjustments */
export interface FormatContext {
  superflex: boolean;
  tePremium: boolean;
  idpEnabled: boolean;
  leagueSize: number;
  starterCounts?: Partial<Record<string, number>>;
}
