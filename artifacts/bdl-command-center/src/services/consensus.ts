/**
 * consensus.ts
 *
 * Aggregates all provider results into a single ConsensusData lookup map.
 * The valuation engine and trade calculator query this map — they never
 * call providers directly.
 *
 * Provider failures are surfaced in providerStatus so the UI can show
 * exactly which sources are missing or broken.
 */

import { getMarketPlayerValues }    from "./providers/ktcProvider";
import { getIdpPlayerValues }       from "./providers/idpProvider";
import { getConsensusDynastyRanks } from "./providers/fantasyProsDynastyProvider";
import { getConsensusRookieRanks }  from "./providers/fantasyProsRookieProvider";
import { CURRENT_ROOKIE_CLASS }     from "../config/dataSources";
import type {
  DynastyConsensusRank,
  FormatContext,
  PlayerMarketValue,
  ProviderResult,
  RookieConsensusRank,
} from "./providers/types";

export interface ProviderStatus {
  name: string;
  loaded: boolean;
  error?: string;
}

export interface ConsensusData {
  /** "sleeper:<id>" or "ktc:<key>" → market value */
  marketValues:   Map<string, PlayerMarketValue>;
  /** player key → dynasty rank */
  dynastyRanks:   Map<string, DynastyConsensusRank>;
  /** player key → rookie rank */
  rookieRanks:    Map<string, RookieConsensusRank>;
  providerStatus: ProviderStatus[];
  hasMarketData:  boolean;
  hasRankData:    boolean;
}

// Simple in-process cache keyed by format context + class year
let _cache: ConsensusData | null = null;
let _cacheKey = "";

function cacheKey(ctx: FormatContext, classYear: number): string {
  return JSON.stringify(ctx) + "|" + classYear;
}

export function invalidateConsensusCache(): void {
  _cache    = null;
  _cacheKey = "";
}

/**
 * Load (and cache) all provider data for the given format context.
 * Always resolves — individual provider failures are captured in providerStatus.
 */
export async function loadConsensusData(
  ctx: FormatContext,
  classYear: number = CURRENT_ROOKIE_CLASS
): Promise<ConsensusData> {
  const key = cacheKey(ctx, classYear);
  if (_cache && _cacheKey === key) return _cache;

  function unwrap<T>(
    settled: PromiseSettledResult<ProviderResult<T>>
  ): ProviderResult<T> {
    if (settled.status === "fulfilled") return settled.value;
    return { data: [], source: "unknown", loaded: false, error: String(settled.reason) };
  }

  const [ktcSettled, idpSettled, dynSettled, rkSettled] = await Promise.allSettled([
    getMarketPlayerValues(ctx),
    getIdpPlayerValues(ctx),
    getConsensusDynastyRanks(ctx),
    getConsensusRookieRanks(classYear, ctx),
  ]);

  const ktc = unwrap(ktcSettled);
  const idp = unwrap(idpSettled);
  const dyn = unwrap(dynSettled);
  const rk  = unwrap(rkSettled);

  const marketValues = new Map<string, PlayerMarketValue>();
  const dynastyRanks = new Map<string, DynastyConsensusRank>();
  const rookieRanks  = new Map<string, RookieConsensusRank>();

  // KTC covers offensive positions; IDP source covers defensive positions.
  // IDP wins for IDP positions when both are present.
  for (const item of [...ktc.data, ...idp.data]) {
    if (!marketValues.has(item.playerId)) {
      marketValues.set(item.playerId, item);
    }
  }
  for (const item of dyn.data) dynastyRanks.set(item.playerId, item);
  for (const item of rk.data)  rookieRanks.set(item.playerId, item);

  const data: ConsensusData = {
    marketValues,
    dynastyRanks,
    rookieRanks,
    providerStatus: [
      { name: ktc.source, loaded: ktc.loaded, error: ktc.error },
      { name: idp.source, loaded: idp.loaded, error: idp.error },
      { name: dyn.source, loaded: dyn.loaded, error: dyn.error },
      { name: rk.source,  loaded: rk.loaded,  error: rk.error  },
    ],
    hasMarketData: ktc.loaded || idp.loaded,
    hasRankData:   dyn.loaded || rk.loaded,
  };

  _cache    = data;
  _cacheKey = key;
  return data;
}
