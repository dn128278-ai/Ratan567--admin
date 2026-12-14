import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useAdminData, DEFAULT_BET_ANALYTICS_FILTERS } from '../context/AdminDataContext';
import { Bet, DEFAULT_GAME_RATES, GameRate, Market } from '../types';
import { supabase } from '../supabase';
import {
  bidToDbRow,
  ensureUuid,
  safeSupabaseUpsert,
  enrichBetWithUsers,
  doesBetMatchMarket,
  doesBetMatchCategoryFilter,
  BET_GAME_CATEGORIES,
  normalizeGameCategory,
  resolveBetSession,
  getMultiplierForBet,
  getBetTypeBadgeClass
} from '../services/supabaseDataService';
import {
  ArrowLeft,
  Layers,
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Flame,
  ShieldCheck,
  Radio,
  Phone,
  Clock,
  Sparkles,
  RotateCcw
} from 'lucide-react';

interface BetAnalyticsViewProps {
  marketId: string;
  onBack: () => void;
}

// Canonical category helper using all actual Matka game types
export function normalizeGameType(betType: string): string {
  return normalizeGameCategory(betType);
}

// Helper to get session from bet type / explicit session
export function getBetSession(
  betType: string,
  explicitSession?: 'OPEN' | 'CLOSE' | 'FULL',
  betNumber?: string
): 'OPEN' | 'CLOSE' | 'FULL' {
  return resolveBetSession(betType, explicitSession, betNumber);
}

// Dynamic multiplier for house payout liability using configured gameRates
export function getPayoutMultiplier(
  gameType: string,
  rates: GameRate[] = DEFAULT_GAME_RATES,
  betNumber?: string
): number {
  return getMultiplierForBet(gameType, rates, betNumber);
}

interface ExposureItem {
  number: string;
  gameType: string;
  normalizedType: string;
  session: 'OPEN' | 'CLOSE' | 'FULL';
  totalAmount: number;
  betCount: number;
  uniqueUsers: number;
  potentialPayout: number;
  exposurePct: number;
  maxIndividualBet: number;
}

export const BetAnalyticsView: React.FC<BetAnalyticsViewProps> = ({ marketId, onBack }) => {
  const {
    markets,
    bets: contextBets,
    users,
    gameRates,
    fetchBids,
    setSelectedMarketForBets,
    betAnalyticsFilters,
    setBetAnalyticsFilters,
    resetBetAnalyticsFilters
  } = useAdminData();

  // Allow switching markets (or viewing all markets combined) directly within analytics
  const [selectedMarketId, setSelectedMarketId] = useState<string>(marketId || 'ALL');
  useEffect(() => {
    if (marketId) {
      setSelectedMarketId(marketId);
    }
  }, [marketId]);

  const handleMarketSelectChange = (nextMarketId: string) => {
    setSelectedMarketId(nextMarketId);
    setSelectedMarketForBets(nextMarketId);
  };

  const isAllMarkets = selectedMarketId === 'ALL';
  const matchedMarket = useMemo(() => {
    if (isAllMarkets) return undefined;
    const normId = selectedMarketId.trim().toLowerCase();
    return markets.find(m => m.id.trim().toLowerCase() === normId);
  }, [markets, selectedMarketId, isAllMarkets]);

  // Never fall back to markets[0] when a specific marketId is requested;
  // otherwise bids from the wrong market could be matched before markets load.
  const currentMarket: Market = isAllMarkets
    ? {
        id: 'ALL',
        name: 'ALL MARKETS',
        openTime: '09:00 AM',
        closeTime: '11:55 PM',
        lastResult: '***-**-***',
        status: 'RUNNING',
        isActive: true
      }
    : matchedMarket || {
        id: selectedMarketId,
        name: '',
        openTime: '—',
        closeTime: '—',
        lastResult: '***-**-***',
        status: 'RUNNING',
        isActive: true
      };

  // Live Supabase bids sync state (backed by unified AdminDataContext.fetchBids)
  const [isFetchingSupabase, setIsFetchingSupabase] = useState<boolean>(false);
  const [isRealtimeSubscribed, setIsRealtimeSubscribed] = useState<boolean>(false);
  const [lastSyncedTime, setLastSyncedTime] = useState<string>(() =>
    new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
  const [isSimulatingBet, setIsSimulatingBet] = useState<boolean>(false);

  // Persisted Filters in AdminDataContext so navigating across views never hides/resets bets
  const {
    searchTerm,
    gameTypeFilter,
    sessionFilter,
    statusFilter,
    sortBy,
    exposureGameType,
    exposureViewTab
  } = betAnalyticsFilters;

  const setSearchTerm = (val: string) => setBetAnalyticsFilters(prev => ({ ...prev, searchTerm: val }));
  const setGameTypeFilter = (val: string) => setBetAnalyticsFilters(prev => ({ ...prev, gameTypeFilter: val }));
  const setSessionFilter = (val: 'All' | 'OPEN' | 'CLOSE' | 'FULL') =>
    setBetAnalyticsFilters(prev => ({ ...prev, sessionFilter: val }));
  const setStatusFilter = (val: 'All' | 'Pending' | 'Won' | 'Lost') =>
    setBetAnalyticsFilters(prev => ({ ...prev, statusFilter: val }));
  const setSortBy = (val: 'amount-desc' | 'amount-asc' | 'time-desc' | 'time-asc') =>
    setBetAnalyticsFilters(prev => ({ ...prev, sortBy: val }));
  const setExposureGameType = (val: string) =>
    setBetAnalyticsFilters(prev => ({ ...prev, exposureGameType: val }));
  const setExposureViewTab = (val: 'both' | 'high' | 'low') =>
    setBetAnalyticsFilters(prev => ({ ...prev, exposureViewTab: val }));

  const hasActiveFilters =
    searchTerm.trim() !== '' ||
    gameTypeFilter !== 'All' ||
    sessionFilter !== 'All' ||
    statusFilter !== 'All' ||
    exposureGameType !== 'All';

  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 12;

  // =========================================================================
  // FETCH FROM SUPABASE 'bids' TABLE VIA UNIFIED CONTEXT PIPELINE
  // =========================================================================
  const fetchBidsFromSupabase = useCallback(async () => {
    setIsFetchingSupabase(true);
    try {
      await fetchBids();
      setLastSyncedTime(
        new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    } catch (err: any) {
      console.warn('[Supabase Warning] Could not reach bids table directly:', err?.message || err);
    } finally {
      setIsFetchingSupabase(false);
    }
  }, [fetchBids]);

  useEffect(() => {
    setLastSyncedTime(
      new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    );
  }, [contextBets]);

  // Subscribe to real-time changes on Supabase 'bids' table + polling fallback
  useEffect(() => {
    fetchBidsFromSupabase();

    const channelName = `bet-analytics-live-${Date.now()}`;
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bids' },
        () => {
          fetchBidsFromSupabase();
        }
      )
      .on('broadcast', { event: 'bid_placed' }, () => {
        fetchBidsFromSupabase();
      })
      .on('broadcast', { event: 'result_declared' }, () => {
        fetchBidsFromSupabase();
      })
      .subscribe((status: any) => {
        if (status === 'SUBSCRIBED') {
          setIsRealtimeSubscribed(true);
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setIsRealtimeSubscribed(false);
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchBidsFromSupabase]);

  useEffect(() => {
    fetchBidsFromSupabase();
  }, [selectedMarketId, fetchBidsFromSupabase]);

  // Enrich and filter all live bids identically to BetsView (never dropping any category or ticket)
  const allMarketBets: Bet[] = useMemo(() => {
    const seen = new Set<string>();
    const unique: Bet[] = [];

    for (const b of contextBets) {
      if (!b.id || seen.has(b.id)) continue;
      seen.add(b.id);

      const resolvedMkt = markets.find(
        m => m.id.trim().toLowerCase() === String(b.marketId || '').trim().toLowerCase()
      );
      const enrichedMarketBet: Bet =
        resolvedMkt && (!b.market || b.market === 'LIVE MARKET')
          ? { ...b, market: resolvedMkt.name, marketId: resolvedMkt.id }
          : b;

      const matchesMarket =
        isAllMarkets || doesBetMatchMarket(enrichedMarketBet, currentMarket.id, currentMarket.name);

      if (matchesMarket) {
        unique.push(enrichBetWithUsers(enrichedMarketBet, users));
      }
    }

    return unique;
  }, [contextBets, markets, currentMarket.id, currentMarket.name, isAllMarkets, users]);

  // Dynamic list of all game categories (canonical list + any extra custom/bulk variants in live Supabase bids)
  const allCategoryOptions = useMemo(() => {
    const set = new Set<string>(BET_GAME_CATEGORIES);
    allMarketBets.forEach(b => {
      const cat = normalizeGameCategory(b.gameCategory || b.betType, b.number);
      if (cat) set.add(cat);
    });
    return Array.from(set);
  }, [allMarketBets]);

  // Breakdown of active bets by game category for summary strip
  const categorySummary = useMemo(() => {
    const map = new Map<string, { category: string; count: number; totalAmount: number }>();
    for (const bet of allMarketBets) {
      const cat = normalizeGameCategory(bet.gameCategory || bet.betType, bet.number);
      const prev = map.get(cat);
      if (prev) {
        prev.count += 1;
        prev.totalAmount += bet.amount;
      } else {
        map.set(cat, { category: cat, count: 1, totalAmount: bet.amount });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount);
  }, [allMarketBets]);

  // =========================================================================
  // ANALYTICS & EXPOSURE ENGINE (HIGH 20 & LOW 20) ACROSS ALL GAME CATEGORIES
  // =========================================================================
  const exposureAnalysis = useMemo(() => {
    const eligibleBets = allMarketBets.filter(b =>
      doesBetMatchCategoryFilter(b, exposureGameType)
    );

    const totalExposureVolume = eligibleBets.reduce((sum, b) => sum + b.amount, 0);

    // Group bets by combination of (category + session + exact number)
    const map = new Map<
      string,
      {
        number: string;
        gameType: string;
        normalizedType: string;
        session: 'OPEN' | 'CLOSE' | 'FULL';
        totalAmount: number;
        betCount: number;
        usersSet: Set<string>;
        maxIndividualBet: number;
      }
    >();

    eligibleBets.forEach(bet => {
      const normType = normalizeGameCategory(bet.gameCategory || bet.betType, bet.number);
      const session = resolveBetSession(bet.betType, bet.session, bet.number);
      const key = `${normType}__${session}__${bet.number}`;

      const existing = map.get(key);
      if (existing) {
        existing.totalAmount += bet.amount;
        existing.betCount += 1;
        existing.usersSet.add(bet.userId || bet.mobile || bet.user);
        existing.maxIndividualBet = Math.max(existing.maxIndividualBet, bet.amount);
      } else {
        const usersSet = new Set<string>();
        usersSet.add(bet.userId || bet.mobile || bet.user);
        map.set(key, {
          number: bet.number,
          gameType: bet.betType,
          normalizedType: normType,
          session,
          totalAmount: bet.amount,
          betCount: 1,
          usersSet,
          maxIndividualBet: bet.amount
        });
      }
    });

    const exposureItems: ExposureItem[] = Array.from(map.values()).map(item => {
      const multiplier = getMultiplierForBet(item.gameType, gameRates, item.number);
      const potentialPayout = Math.round(item.totalAmount * multiplier);
      const exposurePct =
        totalExposureVolume > 0 ? Math.round((item.totalAmount / totalExposureVolume) * 1000) / 10 : 0;

      return {
        number: item.number,
        gameType: item.gameType,
        normalizedType: item.normalizedType,
        session: item.session,
        totalAmount: item.totalAmount,
        betCount: item.betCount,
        uniqueUsers: item.usersSet.size,
        potentialPayout,
        exposurePct,
        maxIndividualBet: item.maxIndividualBet
      };
    });

    const sortedDesc = [...exposureItems].sort((a, b) => b.totalAmount - a.totalAmount);
    const high20 = sortedDesc.slice(0, 20);

    const sortedAsc = [...exposureItems].sort((a, b) => a.totalAmount - b.totalAmount);
    const low20 = sortedAsc.slice(0, 20);

    return {
      totalVolume: totalExposureVolume,
      uniqueNumbersCount: map.size,
      high20,
      low20,
      highestNumber: high20[0] || null,
      lowestNumber: low20[0] || null
    };
  }, [allMarketBets, exposureGameType, gameRates]);

  // =========================================================================
  // FILTERED & SORTED BETS FOR COMPLETE LIST
  // =========================================================================
  const filteredBets = useMemo(() => {
    return allMarketBets
      .filter(bet => {
        const normType = normalizeGameCategory(bet.gameCategory || bet.betType, bet.number);
        const session = resolveBetSession(bet.betType, bet.session, bet.number);

        const matchesType = doesBetMatchCategoryFilter(bet, gameTypeFilter);
        const matchesSession = sessionFilter === 'All' || session === sessionFilter;
        const matchesStatus = statusFilter === 'All' || bet.status === statusFilter;

        const q = searchTerm.trim().toLowerCase();
        const matchesSearch =
          q === '' ||
          bet.user.toLowerCase().includes(q) ||
          bet.mobile.toLowerCase().includes(q) ||
          bet.number.toLowerCase().includes(q) ||
          bet.betType.toLowerCase().includes(q) ||
          normType.toLowerCase().includes(q) ||
          bet.market.toLowerCase().includes(q) ||
          bet.id.toLowerCase().includes(q);

        return matchesType && matchesSession && matchesStatus && matchesSearch;
      })
      .sort((a, b) => {
        if (sortBy === 'amount-desc') return b.amount - a.amount;
        if (sortBy === 'amount-asc') return a.amount - b.amount;
        if (sortBy === 'time-asc') {
          const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return tA - tB;
        }
        const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return tB - tA;
      });
  }, [allMarketBets, gameTypeFilter, sessionFilter, statusFilter, searchTerm, sortBy]);

  const totalPages = Math.ceil(filteredBets.length / pageSize) || 1;
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const paginatedBets = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredBets.slice(start, start + pageSize);
  }, [filteredBets, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, gameTypeFilter, sessionFilter, statusFilter, sortBy, selectedMarketId]);

  const totalMarketStake = useMemo(() => {
    return allMarketBets.reduce((sum, b) => sum + b.amount, 0);
  }, [allMarketBets]);

  // Quick Action: Simulate and insert live bet directly to Supabase 'bids'
  const handleSimulateLiveBet = async () => {
    if (users.length === 0) return;
    setIsSimulatingBet(true);
    try {
      const randomUser = users[Math.floor(Math.random() * users.length)];
      const targetMarketObj = isAllMarkets ? markets.find(m => m.isActive) || markets[0] : currentMarket;
      if (!targetMarketObj) return;

      const gameTypes: { type: string; sampleNums: string[] }[] = [
        { type: 'Single Digit', sampleNums: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] },
        { type: 'Single Digit Bulk', sampleNums: ['3', '7', '9'] },
        { type: 'Jodi Digits', sampleNums: ['47', '00', '35', '82', '50', '29', '14', '91'] },
        { type: 'Jodi Bulk', sampleNums: ['15', '51', '26', '62'] },
        { type: 'Single Pana', sampleNums: ['179', '368', '450', '128', '246', '135'] },
        { type: 'Single Pana Bulk', sampleNums: ['145', '239', '468'] },
        { type: 'Double Pana', sampleNums: ['223', '229', '447', '119', '338', '557'] },
        { type: 'Triple Pana', sampleNums: ['777', '333', '555', '111', '888', '000'] },
        { type: 'Half Sangam', sampleNums: ['123-6', '4-678', '145-9'] },
        { type: 'Full Sangam', sampleNums: ['123-678', '145-239', '368-450'] },
        { type: 'SP Motor', sampleNums: ['128', '145', '368'] },
        { type: 'DP Motor', sampleNums: ['223', '447', '119'] },
        { type: 'Red Brackets', sampleNums: ['11', '22', '55', '88'] },
        { type: 'Group Jodi', sampleNums: ['14', '19', '64', '69'] },
        { type: 'Odd Even', sampleNums: ['ODD', 'EVEN'] }
      ];

      const chosenCategory = gameTypes[Math.floor(Math.random() * gameTypes.length)];
      const chosenNum = chosenCategory.sampleNums[Math.floor(Math.random() * chosenCategory.sampleNums.length)];
      const amounts = [100, 250, 500, 1000, 2500, 5000];
      const amount = amounts[Math.floor(Math.random() * amounts.length)];

      const newBidId = ensureUuid();
      const dbRow = bidToDbRow(
        {
          id: newBidId,
          userId: randomUser.id,
          user: randomUser.name,
          mobile: randomUser.mobile,
          marketId: targetMarketObj.id,
          betType: chosenCategory.type,
          number: chosenNum,
          amount,
          status: 'Pending'
        },
        targetMarketObj.id
      );

      await safeSupabaseUpsert('bids', dbRow, 'id');

      try {
        const channel = supabase.channel('ratan567-admin-realtime');
        channel.send({
          type: 'broadcast',
          event: 'bid_placed',
          payload: { id: newBidId, market_id: targetMarketObj.id, game_type: chosenCategory.type, number: chosenNum, amount }
        });
      } catch {
        // ignore
      }

      await fetchBidsFromSupabase();
    } catch (err: any) {
      console.error('Error creating live test bid:', err);
    } finally {
      setIsSimulatingBet(false);
    }
  };

  // Color-coded badge styling shared across All Bets & Bet Analytics
  const getGameTypeBadge = getBetTypeBadgeClass;

  return (
    <div className="space-y-6 pb-12">
      {/* ===================================================================== */}
      {/* TOP HEADER & CONTROLS */}
      {/* ===================================================================== */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer group"
          >
            <div className="w-6 h-6 rounded-md bg-slate-800 flex items-center justify-center group-hover:bg-slate-700 transition-colors">
              <ArrowLeft className="w-3.5 h-3.5" />
            </div>
            <span>Back to Markets</span>
          </button>

          {/* Real-Time Supabase Sync Status Indicator */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900 border border-slate-800 text-[11px]">
              <span className="relative flex h-2 w-2">
                <span
                  className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                    isRealtimeSubscribed ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    isRealtimeSubscribed ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
              </span>
              <span className="font-mono text-slate-300">
                Supabase &apos;bids&apos;: {isRealtimeSubscribed ? 'Live Streaming' : 'Polling'}
              </span>
            </div>

            <button
              onClick={fetchBidsFromSupabase}
              disabled={isFetchingSupabase}
              title="Refresh bids from Supabase 'bids' table"
              className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFetchingSupabase ? 'animate-spin text-amber-400' : ''}`} />
            </button>
          </div>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pt-1">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight flex items-center gap-2">
                <span>Bet Analytics</span>
                <span className="text-amber-400 font-mono text-lg font-bold">/ Exposure</span>
              </h1>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Real-time bids across all Matka categories (Single, Jodi, Pana, Sangam, Motor, Brackets, Odd Even &amp; Bulk) from Supabase{' '}
              <code className="text-amber-300/90 font-mono">bids</code> table.
            </p>
          </div>

          {/* Market Selector & Test Simulation */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2 bg-[#0f1720] border border-slate-800/80 rounded-xl px-3 py-1.5 shadow-sm">
              <Radio className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="text-xs text-slate-400 font-medium">Market:</span>
              <select
                value={currentMarket.id}
                onChange={(e) => handleMarketSelectChange(e.target.value)}
                className="bg-transparent text-xs font-bold text-amber-400 focus:outline-none cursor-pointer pr-1"
              >
                <option value="ALL" className="bg-[#0f1720] text-emerald-400 font-bold">
                  All Markets Combined
                </option>
                {markets.map(m => (
                  <option key={m.id} value={m.id} className="bg-[#0f1720] text-white">
                    {m.name} ({m.status})
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={handleSimulateLiveBet}
              disabled={isSimulatingBet}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-500/20 to-teal-500/20 text-emerald-400 border border-emerald-500/30 hover:border-emerald-500/60 text-xs font-bold transition-all cursor-pointer shadow-sm"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isSimulatingBet ? 'Placing...' : '+ Simulate Live Bet'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 4 SUMMARY METRIC CARDS */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Market Volume */}
        <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-5 shadow-lg relative overflow-hidden group">
          <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-500/5 rounded-bl-full pointer-events-none transition-all group-hover:scale-110" />
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-xs font-medium text-slate-400">Total Market Volume</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 font-bold text-sm">
              ₹
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight tabular-nums font-mono">
            ₹ {totalMarketStake.toLocaleString('en-IN')}
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2 pt-2 border-t border-slate-800/60">
            <span>Market Status:</span>
            <span className="font-bold text-amber-400 uppercase tracking-wider">{currentMarket.status}</span>
          </div>
        </div>

        {/* Total Placed Bets */}
        <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-5 shadow-lg relative overflow-hidden group">
          <div className="absolute top-0 right-0 w-24 h-24 bg-cyan-500/5 rounded-bl-full pointer-events-none transition-all group-hover:scale-110" />
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-xs font-medium text-slate-400">Total Bids Placed</span>
            <div className="w-8 h-8 rounded-lg bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-400">
              <Layers className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight tabular-nums font-mono">
            {allMarketBets.length}
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2 pt-2 border-t border-slate-800/60">
            <span>Last Synced:</span>
            <span className="font-mono text-slate-300">{lastSyncedTime}</span>
          </div>
        </div>

        {/* Max Single Liability / High #1 */}
        <div className="bg-[#0f1720] border border-rose-900/30 rounded-2xl p-5 shadow-lg relative overflow-hidden group">
          <div className="absolute top-0 right-0 w-24 h-24 bg-rose-500/5 rounded-bl-full pointer-events-none transition-all group-hover:scale-110" />
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <div className="flex items-center gap-1.5">
              <Flame className="w-4 h-4 text-rose-400" />
              <span className="text-xs font-medium text-slate-300">Max Exposure (#1 High)</span>
            </div>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
              HIGH RISK
            </span>
          </div>
          {exposureAnalysis.highestNumber ? (
            <div>
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-2xl sm:text-3xl font-black font-mono text-amber-400">
                  {exposureAnalysis.highestNumber.number}
                </span>
                <span className="text-xs text-slate-400 font-medium">
                  ({exposureAnalysis.highestNumber.normalizedType})
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2 pt-2 border-t border-slate-800/60">
                <span>Volume at stake:</span>
                <span className="font-mono font-bold text-rose-400">
                  ₹ {exposureAnalysis.highestNumber.totalAmount.toLocaleString('en-IN')}
                </span>
              </div>
            </div>
          ) : (
            <div className="text-slate-500 text-xs py-2">No bets recorded yet</div>
          )}
        </div>

        {/* Lowest Exposure Number / Safe */}
        <div className="bg-[#0f1720] border border-emerald-900/30 rounded-2xl p-5 shadow-lg relative overflow-hidden group">
          <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-500/5 rounded-bl-full pointer-events-none transition-all group-hover:scale-110" />
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-medium text-slate-300">Min Exposure (#1 Low)</span>
            </div>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              MIN RISK
            </span>
          </div>
          {exposureAnalysis.lowestNumber ? (
            <div>
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-2xl sm:text-3xl font-black font-mono text-emerald-400">
                  {exposureAnalysis.lowestNumber.number}
                </span>
                <span className="text-xs text-slate-400 font-medium">
                  ({exposureAnalysis.lowestNumber.normalizedType})
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2 pt-2 border-t border-slate-800/60">
                <span>Volume:</span>
                <span className="font-mono font-bold text-emerald-400">
                  ₹ {exposureAnalysis.lowestNumber.totalAmount.toLocaleString('en-IN')}
                </span>
              </div>
            </div>
          ) : (
            <div className="text-slate-500 text-xs py-2">No bets recorded yet</div>
          )}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* ACTIVE GAME CATEGORY EXPOSURE BREAKDOWN */}
      {/* ===================================================================== */}
      {categorySummary.length > 0 && (
        <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-4 shadow-md">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
              Active Game Categories ({categorySummary.length})
            </h3>
            {exposureGameType !== 'All' && (
              <button
                onClick={() => {
                  setExposureGameType('All');
                  setGameTypeFilter('All');
                }}
                className="text-[11px] font-semibold text-amber-400 hover:text-amber-300 cursor-pointer"
              >
                Clear Category Filter
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
            {categorySummary.map(item => {
              const isSelected = exposureGameType === item.category;
              return (
                <button
                  key={item.category}
                  onClick={() => {
                    const next = isSelected ? 'All' : item.category;
                    setExposureGameType(next);
                    setGameTypeFilter(next);
                  }}
                  className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-amber-400/15 border-amber-400/60 ring-1 ring-amber-400/30'
                      : 'bg-[#141e28]/70 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border truncate ${getGameTypeBadge(item.category)}`}>
                      {item.category}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">{item.count}</span>
                  </div>
                  <div className="font-mono font-bold text-xs text-white">
                    ₹ {item.totalAmount.toLocaleString('en-IN')}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SECTION 2: ANALYTICS SUMMARY CARDS (HIGH 20 & LOW 20 EXPOSURE) */}
      {/* ===================================================================== */}
      <div className="bg-[#0d141d] border border-slate-800/90 rounded-2xl p-5 sm:p-6 shadow-xl space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight flex items-center gap-2">
                <span>Exposure Analytics</span>
                <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-400/10 text-amber-400 border border-amber-400/20">
                  Top 20 High &amp; Low
                </span>
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Instant liability monitor using dynamic <code className="text-emerald-400 font-mono">game_rates</code> multipliers across all Matka categories.
            </p>
          </div>

          {/* Exposure Game Type and View Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-[#141e28] px-2.5 py-1.5 rounded-xl border border-slate-700/80">
              <span className="text-xs text-slate-400 font-medium">Category:</span>
              <select
                value={exposureGameType}
                onChange={(e) => setExposureGameType(e.target.value)}
                className="bg-transparent text-xs text-white font-semibold focus:outline-none cursor-pointer"
              >
                <option value="All" className="bg-[#0f1720]">All Categories</option>
                <option value="Bulk Variants" className="bg-[#0f1720]">All Bulk Variants</option>
                {allCategoryOptions.map(cat => (
                  <option key={cat} value={cat} className="bg-[#0f1720]">
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {/* View Mode Toggle */}
            <div className="flex items-center p-0.5 rounded-xl bg-[#141e28] border border-slate-700/80 text-xs">
              <button
                onClick={() => setExposureViewTab('both')}
                className={`px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                  exposureViewTab === 'both' ? 'bg-amber-400 text-slate-950 font-bold shadow-xs' : 'text-slate-400 hover:text-white'
                }`}
              >
                Split View
              </button>
              <button
                onClick={() => setExposureViewTab('high')}
                className={`px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                  exposureViewTab === 'high' ? 'bg-rose-500 text-white font-bold shadow-xs' : 'text-slate-400 hover:text-white'
                }`}
              >
                High 20
              </button>
              <button
                onClick={() => setExposureViewTab('low')}
                className={`px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                  exposureViewTab === 'low' ? 'bg-emerald-500 text-slate-950 font-bold shadow-xs' : 'text-slate-400 hover:text-white'
                }`}
              >
                Low 20
              </button>
            </div>
          </div>
        </div>

        {/* Dual Grid: HIGH 20 & LOW 20 */}
        <div
          className={`grid gap-6 ${
            exposureViewTab === 'both' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {/* HIGH 20 PANEL */}
          {(exposureViewTab === 'both' || exposureViewTab === 'high') && (
            <div className="bg-[#0f1720] border border-rose-900/40 rounded-2xl p-4 sm:p-5 shadow-lg">
              <div className="flex items-center justify-between mb-3.5 pb-3 border-b border-rose-900/20">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400">
                    <Flame className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-white tracking-wide uppercase flex items-center gap-2">
                      <span>High 20 — Maximum Exposure</span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-400 border border-rose-500/30">
                        {exposureAnalysis.high20.length} Numbers
                      </span>
                    </h3>
                    <p className="text-[11px] text-slate-400">Highest volume staked. High payout risk if declared.</p>
                  </div>
                </div>
              </div>

              {exposureAnalysis.high20.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  No bets placed for this category yet.
                </div>
              ) : (
                <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
                  {exposureAnalysis.high20.map((item, idx) => {
                    const rank = idx + 1;
                    return (
                      <div
                        key={`high-${item.normalizedType}-${item.session}-${item.number}-${idx}`}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#141e28]/70 hover:bg-[#141e28] border border-slate-800/80 hover:border-rose-500/40 transition-all group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center font-mono font-bold text-xs shrink-0 ${
                              rank === 1
                                ? 'bg-rose-500 text-white shadow-md shadow-rose-500/30'
                                : rank <= 3
                                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            #{rank}
                          </div>

                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-base font-black font-mono tracking-wider text-amber-400 group-hover:text-amber-300 transition-colors">
                                {item.number}
                              </span>
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${getGameTypeBadge(item.gameType)}`}>
                                {item.normalizedType}
                              </span>
                              <span className="text-[10px] font-mono text-slate-500">
                                {item.session}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-2">
                              <span>{item.betCount} tickets</span>
                              <span>•</span>
                              <span>{item.uniqueUsers} players</span>
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-mono font-extrabold text-sm text-white">
                            ₹ {item.totalAmount.toLocaleString('en-IN')}
                          </div>
                          <div className="text-[10px] text-rose-400 font-mono font-semibold">
                            Est. Payout: ₹ {item.potentialPayout.toLocaleString('en-IN')}
                          </div>
                          <div className="w-24 h-1.5 bg-slate-800 rounded-full mt-1.5 overflow-hidden ml-auto">
                            <div
                              className="h-full bg-gradient-to-r from-rose-500 to-amber-400 rounded-full"
                              style={{ width: `${Math.min(100, Math.max(5, item.exposurePct * 2))}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* LOW 20 PANEL */}
          {(exposureViewTab === 'both' || exposureViewTab === 'low') && (
            <div className="bg-[#0f1720] border border-emerald-900/40 rounded-2xl p-4 sm:p-5 shadow-lg">
              <div className="flex items-center justify-between mb-3.5 pb-3 border-b border-emerald-900/20">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-white tracking-wide uppercase flex items-center gap-2">
                      <span>Low 20 — Lowest Exposure</span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                        {exposureAnalysis.low20.length} Numbers
                      </span>
                    </h3>
                    <p className="text-[11px] text-slate-400">Least wagered numbers. Minimal liability if declared.</p>
                  </div>
                </div>
              </div>

              {exposureAnalysis.low20.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  No bets placed for this category yet.
                </div>
              ) : (
                <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
                  {exposureAnalysis.low20.map((item, idx) => {
                    const rank = idx + 1;
                    return (
                      <div
                        key={`low-${item.normalizedType}-${item.session}-${item.number}-${idx}`}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#141e28]/70 hover:bg-[#141e28] border border-slate-800/80 hover:border-emerald-500/40 transition-all group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center font-mono font-bold text-xs shrink-0 ${
                              rank <= 3
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            #{rank}
                          </div>

                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-base font-black font-mono tracking-wider text-emerald-400 group-hover:text-emerald-300 transition-colors">
                                {item.number}
                              </span>
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${getGameTypeBadge(item.gameType)}`}>
                                {item.normalizedType}
                              </span>
                              <span className="text-[10px] font-mono text-slate-500">
                                {item.session}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-2">
                              <span>{item.betCount} tickets</span>
                              <span>•</span>
                              <span>{item.uniqueUsers} players</span>
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-mono font-extrabold text-sm text-white">
                            ₹ {item.totalAmount.toLocaleString('en-IN')}
                          </div>
                          <div className="text-[10px] text-emerald-400 font-mono font-semibold">
                            Est. Payout: ₹ {item.potentialPayout.toLocaleString('en-IN')}
                          </div>
                          <div className="w-24 h-1.5 bg-slate-800 rounded-full mt-1.5 overflow-hidden ml-auto">
                            <div
                              className="h-full bg-emerald-500 rounded-full"
                              style={{ width: `${Math.min(100, Math.max(3, item.exposurePct * 4))}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* SECTION 1: COMPLETE LIST OF ALL PLACED BETS */}
      {/* ===================================================================== */}
      <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl overflow-hidden shadow-xl">
        {/* Table Header & Search Filter Bar */}
        <div className="p-4 sm:p-5 border-b border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white tracking-tight flex items-center gap-2">
                <span>Complete Placed Bets List</span>
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  {filteredBets.length} of {allMarketBets.length}
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Full ledger of individual tickets placed on {currentMarket.name || 'Selected Market'}.
              </p>
            </div>

            {/* Quick Game Type Filter Select + Popular Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {['All', 'Single Digit', 'Jodi Digits', 'Single Pana', 'Double Pana', 'Triple Pana', 'Half Sangam', 'Full Sangam', 'SP Motor', 'DP Motor', 'Red Brackets', 'Group Jodi', 'Odd Even', 'Bulk Variants'].map(type => (
                <button
                  key={type}
                  onClick={() => setGameTypeFilter(type)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                    gameTypeFilter === type
                      ? 'bg-amber-400 text-slate-950 shadow-xs'
                      : 'bg-[#141e28] text-slate-400 hover:text-white border border-slate-700/60'
                  }`}
                >
                  {type}
                </button>
              ))}
            </div>
          </div>

          {/* Search & Granular Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 pt-1">
            {/* Search Input */}
            <div className="relative lg:col-span-2">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search user, mobile, number, game type, ID..."
                className="w-full pl-9 pr-3 py-2 bg-[#141e28] border border-slate-700/80 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            {/* Granular Category Dropdown */}
            <div>
              <select
                value={gameTypeFilter}
                onChange={(e) => setGameTypeFilter(e.target.value)}
                className="w-full px-3 py-2 bg-[#141e28] border border-slate-700/80 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-amber-400 cursor-pointer"
              >
                <option value="All">All Game Categories</option>
                <option value="Bulk Variants">All Bulk Variants</option>
                {allCategoryOptions.map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>

            {/* Session Filter */}
            <div>
              <select
                value={sessionFilter}
                onChange={(e) => setSessionFilter(e.target.value as any)}
                className="w-full px-3 py-2 bg-[#141e28] border border-slate-700/80 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-amber-400 cursor-pointer"
              >
                <option value="All">All Sessions</option>
                <option value="OPEN">Open Session</option>
                <option value="CLOSE">Close Session</option>
                <option value="FULL">Full / Jodi / Sangam</option>
              </select>
            </div>

            {/* Status Filter */}
            <div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="w-full px-3 py-2 bg-[#141e28] border border-slate-700/80 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-amber-400 cursor-pointer"
              >
                <option value="All">All Statuses</option>
                <option value="Pending">Pending</option>
                <option value="Won">Won</option>
                <option value="Lost">Lost</option>
              </select>
            </div>

            {/* Sort Dropdown */}
            <div className="flex items-center gap-2">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="w-full px-3 py-2 bg-[#141e28] border border-slate-700/80 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-amber-400 cursor-pointer"
              >
                <option value="time-desc">Time: Newest First</option>
                <option value="amount-desc">Stake: High to Low</option>
                <option value="amount-asc">Stake: Low to High</option>
                <option value="time-asc">Time: Oldest First</option>
              </select>
              {hasActiveFilters && (
                <button
                  onClick={() => {
                    resetBetAnalyticsFilters();
                    setCurrentPage(1);
                  }}
                  title="Clear all active filters"
                  className="px-2.5 py-2 rounded-xl bg-amber-400/15 text-amber-400 border border-amber-400/30 hover:bg-amber-400/25 text-xs font-semibold shrink-0 cursor-pointer inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Reset</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Table Content */}
        {filteredBets.length === 0 ? (
          <div className="py-16 text-center text-slate-400 text-xs px-4 space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-slate-800/80 border border-slate-700/60 flex items-center justify-center mx-auto text-slate-500">
              <Layers className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold text-slate-300">
              {allMarketBets.length > 0 && hasActiveFilters
                ? `${allMarketBets.length} live bet(s) exist for this market, hidden by active filters`
                : 'No placed bets match your filters'}
            </p>
            <p className="text-slate-500 max-w-md mx-auto">
              {hasActiveFilters
                ? 'Clear your search or category/session/status filters to view all live Supabase bids for this market.'
                : 'Try switching markets above, or click + Simulate Live Bet to place a ticket directly into Supabase.'}
            </p>
            {hasActiveFilters && (
              <button
                onClick={() => {
                  setBetAnalyticsFilters(DEFAULT_BET_ANALYTICS_FILTERS);
                  setCurrentPage(1);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 text-slate-950 font-bold text-xs hover:bg-amber-300 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear All Filters</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left min-w-[940px]">
              <thead className="bg-[#121c26] text-slate-400 uppercase text-[10px] tracking-wider border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4">Ticket ID</th>
                  <th className="py-3 px-4">User Details</th>
                  <th className="py-3 px-4">Game Type</th>
                  <th className="py-3 px-4 text-center">Session</th>
                  <th className="py-3 px-4 text-center">Wagered Number(s)</th>
                  <th className="py-3 px-4 text-right">Points / Amount</th>
                  <th className="py-3 px-4 text-right">Potential Payout</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4">Placed At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 bg-[#0f1720]">
                {paginatedBets.map((bet) => {
                  const session = resolveBetSession(bet.betType, bet.session, bet.number);
                  const multiplier = getMultiplierForBet(bet.betType, gameRates, bet.number);
                  const potentialPayout =
                    bet.winAmount > 0 ? bet.winAmount : Math.round(bet.amount * multiplier);

                  return (
                    <tr key={bet.id} className="hover:bg-slate-800/40 transition-colors">
                      {/* Ticket ID */}
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-400">
                        <span className="px-1.5 py-0.5 rounded bg-slate-800/80 border border-slate-700/60 text-slate-300 font-bold">
                          {bet.id.startsWith('bet-') ? bet.id : bet.id.slice(0, 8)}
                        </span>
                      </td>

                      {/* User Details */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-amber-500/20 to-emerald-500/20 border border-amber-400/30 flex items-center justify-center font-bold text-amber-300 text-xs shrink-0">
                            {bet.user ? bet.user.charAt(0).toUpperCase() : 'U'}
                          </div>
                          <div>
                            <div className="font-bold text-white tracking-wide">{bet.user}</div>
                            <div className="text-[11px] font-mono text-slate-400 flex items-center gap-1">
                              <Phone className="w-3 h-3 text-slate-500" />
                              <span>{bet.mobile}</span>
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Actual Game Type Badge */}
                      <td className="py-3 px-4">
                        <span className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold border ${getGameTypeBadge(bet.betType)}`}>
                          {bet.betType}
                        </span>
                      </td>

                      {/* Session */}
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono ${
                            session === 'OPEN'
                              ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20'
                              : session === 'CLOSE'
                              ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20'
                              : 'bg-purple-500/10 text-purple-300 border border-purple-500/20'
                          }`}
                        >
                          {session}
                        </span>
                      </td>

                      {/* Exact Wagered Number(s) */}
                      <td className="py-3 px-4 text-center">
                        <span className="inline-block px-3 py-1 rounded-lg font-mono font-black text-sm bg-amber-400/10 text-amber-400 border border-amber-400/30 shadow-xs tracking-wider max-w-[200px] break-all">
                          {bet.number}
                        </span>
                      </td>

                      {/* Points / Amount */}
                      <td className="py-3 px-4 text-right">
                        <span className="font-mono font-bold text-sm text-white">
                          ₹ {bet.amount.toLocaleString('en-IN')}
                        </span>
                      </td>

                      {/* Potential Payout */}
                      <td className="py-3 px-4 text-right">
                        <span className="font-mono font-bold text-xs text-emerald-400">
                          ₹ {potentialPayout.toLocaleString('en-IN')}
                        </span>
                        <div className="text-[10px] font-mono text-slate-500">
                          {multiplier}x
                        </div>
                      </td>

                      {/* Status */}
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            bet.status === 'Won'
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                              : bet.status === 'Lost'
                              ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                              : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                          }`}
                        >
                          {bet.status}
                        </span>
                      </td>

                      {/* Placed At */}
                      <td className="py-3 px-4 text-slate-400 text-[11px] font-mono">
                        <div className="flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-500 shrink-0" />
                          <span>{bet.placedAt}</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        <div className="p-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-slate-400">
          <div>
            Showing <strong className="text-slate-200">{filteredBets.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}</strong> to{' '}
            <strong className="text-slate-200">{Math.min(currentPage * pageSize, filteredBets.length)}</strong> of{' '}
            <strong className="text-slate-200">{filteredBets.length}</strong> placed bets
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-lg bg-slate-800 text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-700 cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {Array.from({ length: Math.min(5, totalPages) }).map((_, idx) => {
              const page = idx + 1;
              return (
                <button
                  key={page}
                  onClick={() => setCurrentPage(page)}
                  className={`w-7 h-7 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    currentPage === page
                      ? 'bg-amber-400 text-slate-950 shadow-xs'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {page}
                </button>
              );
            })}

            {totalPages > 5 && (
              <>
                <span className="px-1 text-slate-500">...</span>
                <button
                  onClick={() => setCurrentPage(totalPages)}
                  className={`w-7 h-7 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    currentPage === totalPages
                      ? 'bg-amber-400 text-slate-950 shadow-xs'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {totalPages}
                </button>
              </>
            )}

            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages || totalPages === 0}
              className="p-1.5 rounded-lg bg-slate-800 text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-700 cursor-pointer transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
