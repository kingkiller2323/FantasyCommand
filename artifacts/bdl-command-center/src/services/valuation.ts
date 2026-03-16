/**
 * valuation.ts — Dynamic player valuation engine.
 *
 * Formula:
 *   adjustedValue =
 *     baseMarketValue
 *     * (1 + consensusAdjustment)
 *     * (1 + scoringAdjustment)
 *     * (1 + scarcityAdjustment)
 *     * (1 + rosterNeedAdjustment)
 *     * (1 + modeAdjustment)
 *     * ageCurveModifier
 *
 * When market data is unavailable, falls back to a purely formula-driven
 * base so the app remains functional while providers are being connected.
 *
 * Weights (v1):
 *   65% market value anchor
 *   20% consensus rank influence
 *   15% league / team context influence
 */

import type { ConsensusData }  from "./consensus";
import type { FormatContext }  from "./providers/types";
import { isIdpPosition, POSITION_BASE_IMPORTANCE } from "../utils/positions";
import { normalizePlayerName } from "../utils/normalize";

/** --- Trade mode --- */
export type TradeMode = "contender" | "balanced" | "rebuilder";

/** Inputs the valuation engine needs per player */
export interface ValuationInput {
  sleeperId: string;           // Sleeper player ID (or provisional key)
  name: string;
  position: string;
  team?: string;
  age?: number;
  /** Roster IDs already on the caller's team — used for roster-need adjustment */
  ownerRosterPositions?: string[];
}

/** Context for a full valuation call */
export interface ValuationContext {
  consensus: ConsensusData;
  format: FormatContext;
  mode: TradeMode;
  /**
   * Optional: positions the caller's team currently has too many of (surplus)
   * or too few of (need). Shape: { QB: -2, RB: +1 } where negative = need.
   */
  rosterBalance?: Partial<Record<string, number>>;
}

// ─── Age curve ────────────────────────────────────────────────────────────────
function ageCurveModifier(age: number, position: string): number {
  // Kickers / DEF age less dramatically
  if (position === "K" || position === "DEF") return 1.0;

  // IDP positions peak and decline later than skill positions
  const idpShift = isIdpPosition(position) ? 1.5 : 0;

  const effectiveAge = age - idpShift;

  if (effectiveAge <= 21) return 1.40;
  if (effectiveAge <= 22) return 1.28;
  if (effectiveAge <= 23) return 1.15;
  if (effectiveAge <= 25) return 1.00;
  if (effectiveAge <= 27) return 0.88;
  if (effectiveAge <= 29) return 0.72;
  if (effectiveAge <= 31) return 0.55;
  return 0.35;
}

// ─── Formula-based fallback when market data is absent ───────────────────────
/** Approximate positional base values on a 0–10 000 scale for formula mode */
const FORMULA_POSITION_BASE: Record<string, number> = {
  QB: 6200, RB: 5800, WR: 5800, TE: 5200,
  DL: 5200, LB: 5000, DB: 4600,
  K: 1800, DEF: 1500,
};

function formulaBase(position: string): number {
  return FORMULA_POSITION_BASE[position] ?? 2000;
}

// ─── Consensus rank adjustment ────────────────────────────────────────────────
/**
 * Maps consensus rank → adjustment factor in [-0.20, +0.20].
 * Top 12 overall → +20 %, rank 300+ → –20 %.
 */
function consensusAdjustment(rank: number | undefined): number {
  if (rank === undefined) return 0;
  if (rank <= 12)  return  0.20;
  if (rank <= 36)  return  0.12;
  if (rank <= 72)  return  0.06;
  if (rank <= 144) return  0.00;
  if (rank <= 240) return -0.08;
  return -0.20;
}

// ─── League format / scoring adjustment ──────────────────────────────────────
function scoringAdjustment(position: string, fmt: FormatContext): number {
  let adj = 0;
  if (position === "TE" && fmt.tePremium) adj += 0.15;
  if (position === "QB" && fmt.superflex) adj += 0.20;
  if (isIdpPosition(position) && fmt.idpEnabled) {
    adj += 0.10;
  } else if (isIdpPosition(position) && !fmt.idpEnabled) {
    // IDP players are nearly worthless in non-IDP leagues
    adj -= 0.60;
  }
  return adj;
}

// ─── Scarcity adjustment ──────────────────────────────────────────────────────
/**
 * Larger leagues have fewer waiver-wire options → scarcity premium.
 * Smaller leagues → slightly softer.
 */
function scarcityAdjustment(leagueSize: number): number {
  if (leagueSize >= 16) return  0.08;
  if (leagueSize >= 14) return  0.04;
  if (leagueSize <= 8)  return -0.06;
  return 0;
}

// ─── Roster-need adjustment ───────────────────────────────────────────────────
/**
 * If the caller's team has a surplus at this position, this player is worth
 * less to them in a trade. If they have a need, it's worth more.
 * rosterBalance value: positive = surplus, negative = need.
 */
function rosterNeedAdjustment(
  position: string,
  balance: Partial<Record<string, number>> | undefined
): number {
  if (!balance) return 0;
  const b = balance[position] ?? 0;
  // Cap adjustment at ±12 %
  return Math.max(-0.12, Math.min(0.12, b * -0.04));
}

// ─── Trade mode adjustment ────────────────────────────────────────────────────
function modeAdjustment(
  age: number,
  position: string,
  mode: TradeMode
): number {
  if (mode === "balanced") return 0;
  const isPick  = position === "PICK";
  const isYoung = age > 0 && age <= 23;
  const isVet   = age >= 28;

  if (mode === "contender") {
    if (isVet)   return  0.12;
    if (isPick)  return -0.15;
    if (isYoung) return -0.08;
  }
  if (mode === "rebuilder") {
    if (isYoung || isPick) return  0.15;
    if (isVet)             return -0.15;
  }
  return 0;
}

// ─── Main entry point ─────────────────────────────────────────────────────────

export interface ValuationResult {
  adjustedValue: number;
  baseMarketValue: number;
  formulaFallback: boolean;   // true = no market data was available
  adjustments: {
    consensus: number;
    scoring: number;
    scarcity: number;
    rosterNeed: number;
    mode: number;
    ageCurve: number;
  };
}

export function computePlayerValue(
  player: ValuationInput,
  ctx: ValuationContext
): ValuationResult {
  const { consensus, format: fmt, mode, rosterBalance } = ctx;
  const pos = player.position;
  const age = player.age ?? 25;

  // ── 1. Base market value ─────────────────────────────────────────────────
  // Primary lookup: Sleeper ID key  e.g. "sleeper:1234"
  const pid      = `sleeper:${player.sleeperId}`;
  let   mvRecord = consensus.marketValues.get(pid) ?? null;

  // Secondary lookup: KTC name-based key  e.g. "ktc:bijan-robinson-rb"
  // This bridges the gap when KTC data is loaded but Sleeper ID ≠ KTC key.
  if (!mvRecord && player.name && pos) {
    const ktcKey = `ktc:${normalizePlayerName(player.name)}-${pos.toLowerCase()}`;
    mvRecord = consensus.marketValues.get(ktcKey) ?? null;
    // (example: "Bijan Robinson" RB → "ktc:bijan-robinson-rb")
  }

  let baseMarketValue: number;
  let formulaFallback: boolean;

  if (mvRecord) {
    baseMarketValue  = fmt.superflex && mvRecord.sfValue !== undefined
      ? mvRecord.sfValue
      : mvRecord.marketValue;
    formulaFallback  = false;
  } else {
    // No market data — derive from position importance × age curve
    const importance = POSITION_BASE_IMPORTANCE[pos] ?? 0.5;
    baseMarketValue  = formulaBase(pos) * importance;
    formulaFallback  = true;
  }

  // ── 2. Consensus rank adjustment (20 % weight) ───────────────────────────
  // Try both pid keys for dynasty rank
  const dynRank  = (consensus.dynastyRanks.get(pid) ??
                    consensus.dynastyRanks.get(`ktc:${normalizePlayerName(player.name)}-${pos.toLowerCase()}`))
                   ?.consensusRank;
  const rkAdj    = consensusAdjustment(dynRank);

  // When formula fallback is active, rank adjustment can partially substitute
  // for missing market data — double its influence
  const consensusWeight = formulaFallback ? 0.40 : 0.20;
  const cAdj = rkAdj * consensusWeight / 0.20; // normalised contribution

  // ── 3. Scoring / format adjustment ──────────────────────────────────────
  const sAdj = scoringAdjustment(pos, fmt);

  // ── 4. Scarcity adjustment ───────────────────────────────────────────────
  const scAdj = scarcityAdjustment(fmt.leagueSize);

  // ── 5. Roster-need adjustment ────────────────────────────────────────────
  const rnAdj = rosterNeedAdjustment(pos, rosterBalance);

  // ── 6. Trade mode adjustment ─────────────────────────────────────────────
  const mAdj = modeAdjustment(age, pos, mode);

  // ── 7. Age curve ─────────────────────────────────────────────────────────
  const ageCurve = ageCurveModifier(age, pos);

  // ── 8. Combine ───────────────────────────────────────────────────────────
  const adjustedValue = Math.round(
    baseMarketValue
    * (1 + cAdj)
    * (1 + sAdj)
    * (1 + scAdj)
    * (1 + rnAdj)
    * (1 + mAdj)
    * ageCurve
  );

  return {
    adjustedValue: Math.max(100, adjustedValue),
    baseMarketValue: Math.round(baseMarketValue),
    formulaFallback,
    adjustments: {
      consensus:  cAdj,
      scoring:    sAdj,
      scarcity:   scAdj,
      rosterNeed: rnAdj,
      mode:       mAdj,
      ageCurve,
    },
  };
}

/** Convenience: compute just the final adjusted value number */
export function playerValue(
  sleeperId: string,
  name: string,
  position: string,
  age: number | undefined,
  ctx: ValuationContext
): number {
  return computePlayerValue(
    { sleeperId, name, position, age },
    ctx
  ).adjustedValue;
}
