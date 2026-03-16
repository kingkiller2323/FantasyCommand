/**
 * valuation.ts — Dynamic player valuation engine.
 *
 * ═══════════════════════════════════════════════════════════════════════
 * BLEND MODEL (v2)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * OFFENSE (QB / RB / WR / TE):
 *   blendedBase = 0.65 × KTCValue + 0.35 × offenseVorpValue
 *   If KTC missing → blendedBase = offenseVorpValue  (VORP-only, graceful)
 *
 * IDP (DL / LB / DB):
 *   blendedBase = 0.60 × IDPRankerValue + 0.40 × idpVorpValue
 *   If IDP ranker missing → blendedBase = idpVorpValue  (VORP-only, graceful)
 *
 * AFTER BLEND — league-context adjustments applied to blendedBase:
 *   × (1 + consensusRankAdjustment)
 *   × (1 + scoringFormatAdjustment)
 *   × (1 + leagueSizeScarcityAdjustment)
 *   × (1 + rosterNeedAdjustment)
 *   × (1 + tradeModeAdjustment)
 *   × ageCurveModifier
 *
 * Same player pool reranks automatically for different leagues
 * (superflex, TE premium, IDP scoring, roster size, etc.).
 *
 * ═══════════════════════════════════════════════════════════════════════
 */

import type { ConsensusData }  from "./consensus";
import type { FormatContext }  from "./providers/types";
import { isIdpPosition, POSITION_BASE_IMPORTANCE } from "../utils/positions";
import { normalizePlayerName } from "../utils/normalize";

/** --- Trade mode --- */
export type TradeMode = "contender" | "balanced" | "rebuilder";

/** Inputs the valuation engine needs per player */
export interface ValuationInput {
  sleeperId: string;
  name:      string;
  position:  string;
  team?:     string;
  age?:      number;
  ownerRosterPositions?: string[];
}

/** Context for a full valuation call */
export interface ValuationContext {
  consensus:      ConsensusData;
  format:         FormatContext;
  mode:           TradeMode;
  rosterBalance?: Partial<Record<string, number>>;
}

// ─── VORP formula base (fallback / blend component) ───────────────────────────
const FORMULA_POSITION_BASE: Record<string, number> = {
  QB: 6200, RB: 5800, WR: 5800, TE: 5200,
  DL: 5200, LB: 5000, DB: 4600,
  K: 1800,  DEF: 1500,
};

function vorpBase(position: string): number {
  const base       = FORMULA_POSITION_BASE[position] ?? 2000;
  const importance = POSITION_BASE_IMPORTANCE[position] ?? 0.5;
  return base * importance;
}

// ─── Age curve ────────────────────────────────────────────────────────────────
function ageCurveModifier(age: number, position: string): number {
  if (position === "K" || position === "DEF") return 1.0;
  const idpShift    = isIdpPosition(position) ? 1.5 : 0;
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

// ═══════════════════════════════════════════════════════════════════════════════
// BLEND FUNCTIONS  (exported for testing / debug)
// ═══════════════════════════════════════════════════════════════════════════════

export interface BlendDetail {
  sourceType:   "ktc" | "idp_ranker" | "vorp_only";
  sourceValue:  number | null;   // raw value from external source (pre-blend)
  vorpValue:    number;          // formula VORP component
  blendedBase:  number;          // final blended base (pre-adjustments)
  sourceWeight: number;          // 0.65 KTC / 0.60 IDP / 0.0 VORP-only
  vorpWeight:   number;          // 0.35 KTC / 0.40 IDP / 1.0 VORP-only
}

/**
 * Offense blend: 65% KTC market value + 35% VORP formula estimate.
 * Degrades gracefully to VORP-only when KTC is unavailable.
 */
export function blendOffenseValue(
  sourceValue: number | null,
  vorp:        number
): BlendDetail {
  if (sourceValue !== null && sourceValue > 0) {
    return {
      sourceType:   "ktc",
      sourceValue,
      vorpValue:    vorp,
      blendedBase:  Math.round(0.65 * sourceValue + 0.35 * vorp),
      sourceWeight: 0.65,
      vorpWeight:   0.35,
    };
  }
  return {
    sourceType:   "vorp_only",
    sourceValue:  null,
    vorpValue:    vorp,
    blendedBase:  Math.round(vorp),
    sourceWeight: 0.0,
    vorpWeight:   1.0,
  };
}

/**
 * IDP blend: 60% IDP ranker value + 40% VORP formula estimate.
 * Degrades gracefully to VORP-only when ranker value is unavailable.
 */
export function blendIdpValue(
  sourceValue: number | null,
  vorp:        number
): BlendDetail {
  if (sourceValue !== null && sourceValue > 0) {
    return {
      sourceType:   "idp_ranker",
      sourceValue,
      vorpValue:    vorp,
      blendedBase:  Math.round(0.60 * sourceValue + 0.40 * vorp),
      sourceWeight: 0.60,
      vorpWeight:   0.40,
    };
  }
  return {
    sourceType:   "vorp_only",
    sourceValue:  null,
    vorpValue:    vorp,
    blendedBase:  Math.round(vorp),
    sourceWeight: 0.0,
    vorpWeight:   1.0,
  };
}

// ─── Post-blend league-context adjustments ────────────────────────────────────

function consensusAdjustment(rank: number | undefined): number {
  if (rank === undefined) return 0;
  if (rank <= 12)  return  0.20;
  if (rank <= 36)  return  0.12;
  if (rank <= 72)  return  0.06;
  if (rank <= 144) return  0.00;
  if (rank <= 240) return -0.08;
  return -0.20;
}

function scoringAdjustment(position: string, fmt: FormatContext): number {
  let adj = 0;
  if (position === "TE" && fmt.tePremium) adj += 0.15;
  if (position === "QB" && fmt.superflex) adj += 0.20;
  if (isIdpPosition(position) && fmt.idpEnabled) {
    adj += 0.10;
  } else if (isIdpPosition(position) && !fmt.idpEnabled) {
    adj -= 0.60;   // IDP players near-worthless in non-IDP leagues
  }
  return adj;
}

function scarcityAdjustment(leagueSize: number): number {
  if (leagueSize >= 16) return  0.08;
  if (leagueSize >= 14) return  0.04;
  if (leagueSize <= 8)  return -0.06;
  return 0;
}

function rosterNeedAdjustment(
  position: string,
  balance: Partial<Record<string, number>> | undefined
): number {
  if (!balance) return 0;
  const b = balance[position] ?? 0;
  return Math.max(-0.12, Math.min(0.12, b * -0.04));
}

function modeAdjustment(age: number, position: string, mode: TradeMode): number {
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

// ─── ValuationResult ──────────────────────────────────────────────────────────

export interface ValuationResult {
  adjustedValue:   number;
  baseMarketValue: number;
  /** true when no external source was found and the blend is VORP-only */
  formulaFallback: boolean;
  blend:           BlendDetail;
  adjustments: {
    consensus:  number;
    scoring:    number;
    scarcity:   number;
    rosterNeed: number;
    mode:       number;
    ageCurve:   number;
  };
}

// ─── Main entry point ─────────────────────────────────────────────────────────

export function computePlayerValue(
  player: ValuationInput,
  ctx:    ValuationContext
): ValuationResult {
  const { consensus, format: fmt, mode, rosterBalance } = ctx;
  const pos = player.position;
  const age = player.age ?? 25;

  // ── 1. Source lookup + VORP blend ────────────────────────────────────────
  let blend: BlendDetail;

  if (isIdpPosition(pos)) {
    // ── IDP PATH: look up IDP seed value, blend 60/40 with VORP ──────────
    //
    // Primary lookup:  "sleeper:{id}"   (would match if IDP source used Sleeper IDs)
    // Secondary lookup: "idp:{norm-name}-{pos}"  (always available from seed)
    const pid       = `sleeper:${player.sleeperId}`;
    let   idpRecord = consensus.marketValues.get(pid) ?? null;

    if (!idpRecord && player.name && pos) {
      const idpLookupKey = `idp:${normalizePlayerName(player.name)}-${pos.toLowerCase()}`;
      idpRecord = consensus.marketValues.get(idpLookupKey) ?? null;
    }

    const idpRankerVal  = idpRecord?.marketValue ?? null;
    const idpVorpVal    = vorpBase(pos);
    blend               = blendIdpValue(idpRankerVal, idpVorpVal);

  } else {
    // ── OFFENSE PATH: look up KTC value, blend 65/35 with VORP ──────────
    //
    // Primary lookup:   "sleeper:{id}"          (matches if Sleeper ID stored)
    // Secondary lookup: "ktc:{norm-name}-{pos}" (name-based KTC bridge)
    const pid      = `sleeper:${player.sleeperId}`;
    let   mvRecord = consensus.marketValues.get(pid) ?? null;

    if (!mvRecord && player.name && pos) {
      const ktcLookupKey = `ktc:${normalizePlayerName(player.name)}-${pos.toLowerCase()}`;
      mvRecord = consensus.marketValues.get(ktcLookupKey) ?? null;
    }

    // For superflex leagues, prefer the SF-adjusted KTC value
    const ktcVal = mvRecord
      ? (fmt.superflex && mvRecord.sfValue !== undefined
          ? mvRecord.sfValue
          : mvRecord.marketValue)
      : null;

    const offVorpVal = vorpBase(pos);
    blend            = blendOffenseValue(ktcVal, offVorpVal);
  }

  const baseMarketValue  = blend.blendedBase;
  const formulaFallback  = blend.sourceType === "vorp_only";

  // ── 2. Consensus rank adjustment ─────────────────────────────────────────
  const pid     = `sleeper:${player.sleeperId}`;
  const ktcLKey = `ktc:${normalizePlayerName(player.name)}-${pos.toLowerCase()}`;
  const idpLKey = `idp:${normalizePlayerName(player.name)}-${pos.toLowerCase()}`;
  const dynRank = (
    consensus.dynastyRanks.get(pid) ??
    consensus.dynastyRanks.get(ktcLKey) ??
    consensus.dynastyRanks.get(idpLKey)
  )?.consensusRank;

  const rkAdj = consensusAdjustment(dynRank);
  // When VORP-only, rank carries more influence to partially compensate
  const consensusWeight = formulaFallback ? 0.40 : 0.20;
  const cAdj = rkAdj * consensusWeight / 0.20;

  // ── 3–7. Remaining league-context adjustments ────────────────────────────
  const sAdj  = scoringAdjustment(pos, fmt);
  const scAdj = scarcityAdjustment(fmt.leagueSize);
  const rnAdj = rosterNeedAdjustment(pos, rosterBalance);
  const mAdj  = modeAdjustment(age, pos, mode);
  const ageCurve = ageCurveModifier(age, pos);

  // ── 8. Combine ──────────────────────────────────────────────────────────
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
    adjustedValue:   Math.max(100, adjustedValue),
    baseMarketValue: Math.round(baseMarketValue),
    formulaFallback,
    blend,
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

/** Convenience wrapper */
export function playerValue(
  sleeperId: string,
  name:      string,
  position:  string,
  age:       number | undefined,
  ctx:       ValuationContext
): number {
  return computePlayerValue({ sleeperId, name, position, age }, ctx).adjustedValue;
}
