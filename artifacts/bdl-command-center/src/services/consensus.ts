/**
 * consensus.ts
 *
 * Aggregates provider results into a single ConsensusData lookup map.
 *
 * IDP market values are NOT fetched from external sources here.
 * IDP values are derived from each league's actual scoring settings
 * via the VORP engine in leagueContext.ts.
 *
 * Sources aggregated here:
 *   - KTC market values (via backend /api/ktc-values)
 *   - FantasyPros dynasty consensus ranks
 *   - FantasyPros rookie consensus ranks
 */

import { getMarketPlayerValues }    from "./providers/ktcProvider";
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
  name:   string;
  loaded: boolean;
  error?: string;
}

export interface ConsensusData {
  /** playerId → market value (KTC — offensive positions only) */
  marketValues:    Map<string, PlayerMarketValue>;
  /** playerId → dynasty consensus rank */
  dynastyRanks:    Map<string, DynastyConsensusRank>;
  /** playerId → rookie consensus rank */
  rookieRanks:     Map<string, RookieConsensusRank>;
  providerStatus:  ProviderStatus[];
  hasMarketData:   boolean;
  hasRankData:     boolean;
}

let _cache: ConsensusData | null = null;
let _cacheKey = "";

function cacheKey(ctx: FormatContext, classYear: number): string {
  return JSON.stringify(ctx) + "|" + classYear;
}

export function invalidateConsensusCache(): void {
  _cache    = null;
  _cacheKey = "";
}

export async function loadConsensusData(
  ctx: FormatContext,
  classYear: number = CURRENT_ROOKIE_CLASS
): Promise<ConsensusData> {
  const key = cacheKey(ctx, classYear);
  if (_cache && _cacheKey === key) return _cache;

  function unwrap<T>(s: PromiseSettledResult<ProviderResult<T>>): ProviderResult<T> {
    return s.status === "fulfilled"
      ? s.value
      : { data: [], source: "unknown", loaded: false, error: String((s as PromiseRejectedResult).reason) };
  }

  const [ktcS, dynS, rkS] = await Promise.allSettled([
    getMarketPlayerValues(ctx),
    getConsensusDynastyRanks(ctx),
    getConsensusRookieRanks(classYear, ctx),
  ]);

  const ktc = unwrap(ktcS);
  const dyn = unwrap(dynS);
  const rk  = unwrap(rkS);

  const marketValues = new Map<string, PlayerMarketValue>();
  const dynastyRanks = new Map<string, DynastyConsensusRank>();
  const rookieRanks  = new Map<string, RookieConsensusRank>();

  // KTC provides offensive + general positions only (IDP via VORP)
  for (const item of ktc.data) {
    if (!marketValues.has(item.playerId)) marketValues.set(item.playerId, item);
  }
  for (const item of dyn.data) dynastyRanks.set(item.playerId, item);
  for (const item of rk.data)  rookieRanks.set(item.playerId, item);

  const data: ConsensusData = {
    marketValues,
    dynastyRanks,
    rookieRanks,
    providerStatus: [
      { name: ktc.source, loaded: ktc.loaded, error: ktc.error },
      { name: dyn.source, loaded: dyn.loaded, error: dyn.error },
      { name: rk.source,  loaded: rk.loaded,  error: rk.error  },
    ],
    hasMarketData: ktc.loaded,
    hasRankData:   dyn.loaded || rk.loaded,
  };

  _cache    = data;
  _cacheKey = key;
  return data;
}
