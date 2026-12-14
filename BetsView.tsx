import React, { useEffect, useMemo, useState } from 'react';
import { useAdminData, DEFAULT_BETS_VIEW_FILTERS } from '../context/AdminDataContext';
import {
  BET_GAME_CATEGORIES,
  doesBetMatchCategoryFilter,
  doesBetMatchMarket,
  enrichBetWithUsers,
  getBetTypeBadgeClass,
  getMultiplierForBet,
  normalizeGameCategory,
  resolveBetSession
} from '../services/supabaseDataService';
import { Search, RefreshCw, ChevronLeft, ChevronRight, TrendingUp, RotateCcw, Layers } from 'lucide-react';

export const BetsView: React.FC = () => {
  const {
    bets,
    markets,
    users,
    gameRates,
    fetchBids,
    fetchUsers,
    simulateIncomingLiveActivity,
    openMarketAnalytics,
    betsViewFilters,
    setBetsViewFilters
  } = useAdminData();

  const { searchTerm, statusFilter, gameTypeFilter, sessionFilter, marketFilter, sortBy } = betsViewFilters;
  const setSearchTerm = (val: string) => setBetsViewFilters(prev => ({ ...prev, searchTerm: val }));
  const setStatusFilter = (val: string) => setBetsViewFilters(prev => ({ ...prev, statusFilter: val }));
  const setGameTypeFilter = (val: string) => setBetsViewFilters(prev => ({ ...prev, gameTypeFilter: val }));
  const setSessionFilter = (val: 'All' | 'OPEN' | 'CLOSE' | 'FULL') =>
    setBetsViewFilters(prev => ({ ...prev, sessionFilter: val }));
  const setMarketFilter = (val: string) => setBetsViewFilters(prev => ({ ...prev, marketFilter: val }));
  const setSortBy = (val: 'amount-desc' | 'amount-asc' | 'time-desc' | 'time-asc') =>
    setBetsViewFilters(prev => ({ ...prev, sortBy: val }));

  const hasActiveFilters =
    searchTerm !== '' ||
    statusFilter !== 'All' ||
    gameTypeFilter !== 'All' ||
    sessionFilter !== 'All' ||
    marketFilter !== 'All';

  const [currentPage, setCurrentPage] = useState(1);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastSyncedTime, setLastSyncedTime] = useState<string>(() =>
    new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
  const pageSize = 12;

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      const freshUsers = await fetchUsers();
      await fetchBids(markets, freshUsers);
      setLastSyncedTime(
        new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  // Automatically fetch live bids from Supabase 'bids' when All Bets view mounts
  useEffect(() => {
    let active = true;
    setIsRefreshing(true);
    fetchBids()
      .then(() => {
        if (active) {
          setLastSyncedTime(
            new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
          );
        }
      })
      .finally(() => {
        if (active) setIsRefreshing(false);
      });
    return () => {
      active = false;
    };
  }, [fetchBids]);

  // Enrich all bets identically to BetAnalyticsView without dropping any game type or row
  const allEnrichedBets = useMemo(() => {
    const selectedMarketObj =
      marketFilter !== 'All' ? markets.find(m => m.id === marketFilter) : undefined;
    const seen = new Set<string>();
    const list = [];

    for (const rawBet of bets) {
      if (!rawBet.id || seen.has(rawBet.id)) continue;
      seen.add(rawBet.id);

      const resolvedMkt = markets.find(
        m => m.id.trim().toLowerCase() === String(rawBet.marketId || '').trim().toLowerCase()
      );
      const marketSynced =
        resolvedMkt && (!rawBet.market || rawBet.market === 'LIVE MARKET')
          ? { ...rawBet, market: resolvedMkt.name, marketId: resolvedMkt.id }
          : rawBet;

      if (
        marketFilter === 'All' ||
        doesBetMatchMarket(marketSynced, marketFilter, selectedMarketObj?.name)
      ) {
        list.push(enrichBetWithUsers(marketSynced, users));
      }
    }

    return list;
  }, [bets, markets, users, marketFilter]);

  const gameTypesList = useMemo(() => {
    const set = new Set<string>(BET_GAME_CATEGORIES);
    allEnrichedBets.forEach(bet => {
      const cat = normalizeGameCategory(bet.gameCategory || bet.betType, bet.number);
      if (cat) set.add(cat);
    });
    return Array.from(set);
  }, [allEnrichedBets]);

  const categorySummary = useMemo(() => {
    const map = new Map<string, { category: string; count: number; totalAmount: number }>();
    for (const bet of allEnrichedBets) {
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
  }, [allEnrichedBets]);

  const totalMarketVolume = useMemo(
    () => allEnrichedBets.reduce((sum, b) => sum + b.amount, 0),
    [allEnrichedBets]
  );

  const filteredBets = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allEnrichedBets
      .filter(bet => {
        const normType = normalizeGameCategory(bet.gameCategory || bet.betType, bet.number);
        const session = resolveBetSession(bet.betType, bet.session, bet.number);

        const matchesSearch =
          q === '' ||
          bet.user.toLowerCase().includes(q) ||
          bet.mobile.toLowerCase().includes(q) ||
          (bet.userId && bet.userId.toLowerCase().includes(q)) ||
          bet.market.toLowerCase().includes(q) ||
          bet.betType.toLowerCase().includes(q) ||
          normType.toLowerCase().includes(q) ||
          bet.number.toLowerCase().includes(q) ||
          bet.id.toLowerCase().includes(q);

        const matchesStatus = statusFilter === 'All' || bet.status === statusFilter;
        const matchesType = doesBetMatchCategoryFilter(bet, gameTypeFilter);
        const matchesSession = sessionFilter === 'All' || session === sessionFilter;

        return matchesSearch && matchesStatus && matchesType && matchesSession;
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
  }, [allEnrichedBets, searchTerm, statusFilter, gameTypeFilter, sessionFilter, sortBy]);

  const filteredTotalVolume = useMemo(
    () => filteredBets.reduce((sum, b) => sum + b.amount, 0),
    [filteredBets]
  );

  const totalPages = Math.ceil(filteredBets.length / pageSize) || 1;
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const paginatedBets = filteredBets.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">All Bets</h2>
          <p className="text-xs text-slate-400">
            Real-time feed of all bets across Single Digit, Jodi, Pana, Sangam, Motor, Brackets, Group Jodi, Odd Even, and Bulk games from Supabase{' '}
            <code className="text-amber-300/90 font-mono">bids</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              const targetId = marketFilter !== 'All' ? marketFilter : 'ALL';
              openMarketAnalytics(targetId, false);
            }}
            className="px-3 py-2 text-xs font-semibold rounded-xl bg-amber-400/10 text-amber-400 border border-amber-400/30 hover:bg-amber-400/20 transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Bet Analytics &amp; Exposure</span>
          </button>

          <button
            onClick={simulateIncomingLiveActivity}
            className="px-3 py-2 text-xs font-semibold rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/20 transition-all cursor-pointer"
          >
            + Test Mobile Bet
          </button>

          <button
            onClick={handleRefresh}
            className="px-3 py-2 text-xs font-semibold rounded-xl bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700 transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-amber-400' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Totals Summary Strip (identical query scope to Bet Analytics) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-slate-400 mb-1.5">
            <span className="text-xs font-medium">Total Bids Volume</span>
            <span className="text-xs font-bold text-emerald-400 font-mono">₹</span>
          </div>
          <div className="text-2xl font-extrabold text-white font-mono tabular-nums">
            ₹ {totalMarketVolume.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {hasActiveFilters ? (
              <span>
                Filtered view: <strong className="text-amber-400 font-mono">₹ {filteredTotalVolume.toLocaleString('en-IN')}</strong>
              </span>
            ) : (
              <span>All active game categories included</span>
            )}
          </div>
        </div>

        <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-slate-400 mb-1.5">
            <span className="text-xs font-medium">Total Placed Bets</span>
            <Layers className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="text-2xl font-extrabold text-white font-mono tabular-nums">
            {allEnrichedBets.length}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Showing <strong className="text-slate-200">{filteredBets.length}</strong> of {allEnrichedBets.length} • Synced {lastSyncedTime}
          </div>
        </div>

        <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-slate-400 mb-1.5">
            <span className="text-xs font-medium">Active Game Categories</span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-400/10 text-amber-400 border border-amber-400/20">
              LIVE
            </span>
          </div>
          <div className="text-2xl font-extrabold text-amber-400 font-mono tabular-nums">
            {categorySummary.length}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 truncate">
            {categorySummary.length > 0
              ? categorySummary.map(c => c.category).join(', ')
              : 'Waiting for Supabase bids'}
          </div>
        </div>
      </div>

      {/* Active Game Category Breakdown */}
      {categorySummary.length > 0 && (
        <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between mb-2.5">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
              Live Game Categories ({categorySummary.length})
            </h3>
            {gameTypeFilter !== 'All' && (
              <button
                onClick={() => {
                  setGameTypeFilter('All');
                  setCurrentPage(1);
                }}
                className="text-[11px] font-semibold text-amber-400 hover:text-amber-300 cursor-pointer"
              >
                Show All Categories
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
            {categorySummary.map(item => {
              const isSelected = gameTypeFilter === item.category;
              return (
                <button
                  key={item.category}
                  onClick={() => {
                    setGameTypeFilter(isSelected ? 'All' : item.category);
                    setCurrentPage(1);
                  }}
                  className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-amber-400/15 border-amber-400/60 ring-1 ring-amber-400/30'
                      : 'bg-[#141e28]/70 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border truncate ${getBetTypeBadgeClass(item.category)}`}>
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

      {/* Search & Filters */}
      <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Search by user, mobile, market, game type, number..."
            className="w-full pl-10 pr-4 py-2 bg-[#141e28] border border-slate-700/80 rounded-xl text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400/80"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400 font-medium">Market:</span>
            <select
              value={marketFilter}
              onChange={(e) => {
                setMarketFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1.5 bg-[#141e28] border border-slate-700/80 rounded-lg text-slate-200 focus:outline-none focus:border-amber-400 text-xs"
            >
              <option value="All">All Markets</option>
              {markets.map(m => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-400 font-medium">Game Type:</span>
            <select
              value={gameTypeFilter}
              onChange={(e) => {
                setGameTypeFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1.5 bg-[#141e28] border border-slate-700/80 rounded-lg text-slate-200 focus:outline-none focus:border-amber-400 text-xs"
            >
              <option value="All">All Game Types</option>
              <option value="Bulk Variants">All Bulk Variants</option>
              {gameTypesList.map(type => (
                <option key={type} value={type}>{type}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-400 font-medium">Session:</span>
            <select
              value={sessionFilter}
              onChange={(e) => {
                setSessionFilter(e.target.value as any);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1.5 bg-[#141e28] border border-slate-700/80 rounded-lg text-slate-200 focus:outline-none focus:border-amber-400 text-xs"
            >
              <option value="All">All Sessions</option>
              <option value="OPEN">OPEN</option>
              <option value="CLOSE">CLOSE</option>
              <option value="FULL">FULL (Jodi / Sangam)</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-400 font-medium">Status:</span>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1.5 bg-[#141e28] border border-slate-700/80 rounded-lg text-slate-200 focus:outline-none focus:border-amber-400 text-xs"
            >
              <option value="All">All</option>
              <option value="Pending">Pending</option>
              <option value="Won">Won</option>
              <option value="Lost">Lost</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-400 font-medium">Sort:</span>
            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as any);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1.5 bg-[#141e28] border border-slate-700/80 rounded-lg text-slate-200 focus:outline-none focus:border-amber-400 text-xs"
            >
              <option value="time-desc">Time: Newest First</option>
              <option value="amount-desc">Stake: High to Low</option>
              <option value="amount-asc">Stake: Low to High</option>
              <option value="time-asc">Time: Oldest First</option>
            </select>
          </div>

          {hasActiveFilters && (
            <button
              onClick={() => {
                setBetsViewFilters(DEFAULT_BETS_VIEW_FILTERS);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-amber-400/10 text-amber-400 border border-amber-400/30 hover:bg-amber-400/20 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Clear Filters</span>
            </button>
          )}
        </div>
      </div>

      {/* Bets Table */}
      <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left min-w-[940px]">
            <thead className="bg-[#121c26] text-slate-400 uppercase text-[10px] tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-3 px-4">User</th>
                <th className="py-3 px-4">Mobile</th>
                <th className="py-3 px-4">Market</th>
                <th className="py-3 px-4">Bet Type</th>
                <th className="py-3 px-3 text-center">Session</th>
                <th className="py-3 px-3 text-center">Number</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-3 text-center">Status</th>
                <th className="py-3 px-4 text-right">Win / Est. Payout</th>
                <th className="py-3 px-4">Placed At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 bg-[#0f1720]">
              {paginatedBets.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 px-4 text-center text-slate-400">
                    No bets found matching the current filters.
                  </td>
                </tr>
              ) : (
                paginatedBets.map((bet) => {
                  const session = resolveBetSession(bet.betType, bet.session, bet.number);
                  const multiplier = getMultiplierForBet(bet.betType, gameRates, bet.number);
                  const estPayout = Math.round(bet.amount * multiplier);

                  return (
                    <tr key={bet.id} className="hover:bg-slate-800/40 transition-colors">
                      <td className="py-3 px-4 font-bold text-white tracking-wide">
                        {bet.user}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-400">
                        {bet.mobile}
                      </td>
                      <td className="py-3 px-4 text-slate-200 font-semibold">
                        {bet.market}
                      </td>
                      <td className="py-3 px-4">
                        <span className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold border ${getBetTypeBadgeClass(bet.betType)}`}>
                          {bet.betType}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center">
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
                      <td className="py-3 px-3 text-center">
                        <span className="inline-block px-2.5 py-0.5 rounded font-mono font-bold bg-amber-400/10 text-amber-400 border border-amber-400/20 max-w-[180px] break-all">
                          {bet.number}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-white">
                        ₹ {bet.amount.toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-3 text-center">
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
                      <td className="py-3 px-4 text-right font-mono">
                        {bet.status === 'Won' ? (
                          <span className="font-bold text-emerald-400">
                            ₹ {bet.winAmount.toLocaleString('en-IN')}
                          </span>
                        ) : bet.status === 'Lost' ? (
                          <span className="text-slate-500">₹ 0</span>
                        ) : (
                          <span className="text-slate-400" title={`Potential payout at ${multiplier}x`}>
                            Est. ₹ {estPayout.toLocaleString('en-IN')}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[11px] font-mono text-slate-400">
                        {bet.placedAt}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="p-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-slate-400">
          <div>
            Showing <strong className="text-slate-200">{filteredBets.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}</strong> to{' '}
            <strong className="text-slate-200">{Math.min(currentPage * pageSize, filteredBets.length)}</strong> of{' '}
            <strong className="text-slate-200">{filteredBets.length}</strong> results
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-lg bg-slate-800 text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-700 cursor-pointer"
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
                      ? 'bg-emerald-500 text-slate-950 shadow-xs'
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
                      ? 'bg-emerald-500 text-slate-950 shadow-xs'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {totalPages}
                </button>
              </>
            )}

            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 rounded-lg bg-slate-800 text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-700 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
