import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback, useRef } from 'react';
import {
  Market,
  Bet,
  User,
  Agent,
  Deposit,
  Withdrawal,
  DepositRequest,
  WithdrawalRequest,
  PasswordResetRequest,
  AdminProfile,
  PanelChartWeekRow,
  BackendSyncConfig,
  GameType,
  PassbookItem,
  NotificationItem,
  GameRate,
  DEFAULT_GAME_RATES,
  PaymentSettings,
  WebhookLogItem,
  AutoSyncStatus
} from '../types';
import {
  INITIAL_MARKETS,
  INITIAL_USERS,
  INITIAL_AGENTS,
  INITIAL_PASSWORD_RESET_REQUESTS,
  INITIAL_ADMIN_PROFILE,
  INITIAL_PANEL_CHART_WEEKS,
  INITIAL_SYNC_CONFIG,
  INITIAL_PASSBOOK,
  INITIAL_DEPOSITS,
  INITIAL_WITHDRAWALS,
  INITIAL_DEPOSIT_REQUESTS,
  INITIAL_WITHDRAWAL_REQUESTS,
  INITIAL_NOTIFICATIONS
} from '../data/initialData';
import { supabase, SUPABASE_URL, testSupabaseConnection } from '../supabase';
import {
  mapMarketFromRow,
  marketToDbRow,
  mapBidFromRow,
  enrichBetWithUsers,
  bidToDbRow,
  mapTransactionFromRow,
  calculateMatkaPanaDigit,
  ensureUuid,
  safeSupabaseUpsert,
  safeSupabaseUpdate,
  usersService,
  agentsService,
  passwordResetService,
  passbookService,
  depositsService,
  withdrawalsService,
  transactionsService,
  notificationsService,
  gameRatesService,
  getMultiplierForBet,
  resolveBetSession,
  evaluateMatkaBetWin,
  paymentSettingsService,
  DEFAULT_PAYMENT_SETTINGS,
  autoSyncService,
  sortMarketsByOpenTime,
  fetchSupabaseTableWithRetry
} from '../services/supabaseDataService';

export interface BetAnalyticsFiltersState {
  searchTerm: string;
  gameTypeFilter: string;
  sessionFilter: 'All' | 'OPEN' | 'CLOSE' | 'FULL';
  statusFilter: 'All' | 'Pending' | 'Won' | 'Lost';
  sortBy: 'amount-desc' | 'amount-asc' | 'time-desc' | 'time-asc';
  exposureGameType: string;
  exposureViewTab: 'both' | 'high' | 'low';
}

export const DEFAULT_BET_ANALYTICS_FILTERS: BetAnalyticsFiltersState = {
  searchTerm: '',
  gameTypeFilter: 'All',
  sessionFilter: 'All',
  statusFilter: 'All',
  sortBy: 'time-desc',
  exposureGameType: 'All',
  exposureViewTab: 'both'
};

export interface BetsViewFiltersState {
  searchTerm: string;
  statusFilter: string;
  gameTypeFilter: string;
  sessionFilter: 'All' | 'OPEN' | 'CLOSE' | 'FULL';
  marketFilter: string;
  sortBy: 'amount-desc' | 'amount-asc' | 'time-desc' | 'time-asc';
}

export const DEFAULT_BETS_VIEW_FILTERS: BetsViewFiltersState = {
  searchTerm: '',
  statusFilter: 'All',
  gameTypeFilter: 'All',
  sessionFilter: 'All',
  marketFilter: 'All',
  sortBy: 'time-desc'
};

interface AdminDataContextType {
  isLoggedIn: boolean;
  login: (mobile: string, pass: string) => boolean;
  logout: () => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  selectedMarketForBets: string | null;
  setSelectedMarketForBets: (marketId: string | null) => void;
  selectedMarketForChart: string | null;
  setSelectedMarketForChart: (marketId: string | null) => void;
  betAnalyticsFilters: BetAnalyticsFiltersState;
  setBetAnalyticsFilters: React.Dispatch<React.SetStateAction<BetAnalyticsFiltersState>>;
  resetBetAnalyticsFilters: () => void;
  betsViewFilters: BetsViewFiltersState;
  setBetsViewFilters: React.Dispatch<React.SetStateAction<BetsViewFiltersState>>;
  openMarketAnalytics: (marketId?: string, resetFilters?: boolean) => void;

  markets: Market[];
  bets: Bet[];
  users: User[];
  agents: Agent[];
  passbook: PassbookItem[];
  deposits: Deposit[];
  withdrawals: Withdrawal[];
  depositRequests: DepositRequest[];
  withdrawalRequests: WithdrawalRequest[];
  passwordResetRequests: PasswordResetRequest[];
  notifications: NotificationItem[];
  adminProfile: AdminProfile;
  panelChartWeeks: PanelChartWeekRow[];
  syncConfig: BackendSyncConfig;

  // Supabase connection details
  isSupabaseConnected: boolean;
  isFirestoreConnected: boolean; // Backwards-compatible alias
  supabaseProjectUrl: string;
  supabaseProjectRef: string;
  firestoreProjectId: string; // Backwards-compatible alias

  // Direct SQL database query actions on Supabase tables ('markets', 'bids', 'passbook', 'deposits', 'withdrawals', 'users', 'agents')
  fetchMarkets: () => Promise<Market[]>;
  fetchBids: (currentMarkets?: Market[], currentUsers?: User[]) => Promise<Bet[]>;
  createMarket: (market: Omit<Market, 'id' | 'lastResult'>) => Promise<void>;
  updateMarket: (market: Market) => Promise<void>;
  toggleMarketActive: (id: string) => Promise<void>;
  toggleMarketAutoSync: (id: string, enabled?: boolean) => Promise<void>;
  autoSyncStatus: AutoSyncStatus;
  fetchAutoSyncStatus: () => Promise<void>;
  triggerAutoResultSync: () => Promise<{ success: boolean; updatedCount: number; message: string }>;
  deleteMarket: (id: string) => Promise<boolean>;
  declareMarketResult: (marketId: string, openPana: string, closePana: string, mode?: 'full' | 'open_only' | 'close_only' | 'auto') => Promise<{ success: boolean; message: string }>;
  updateHistoryEntry: (date: string, openPana: string, closePana: string) => void;

  // Passbook actions
  deletePassbookItem: (id: string) => Promise<boolean>;
  createPassbookEntry: (entry: Partial<PassbookItem>) => Promise<boolean>;
  fetchPassbook: () => Promise<PassbookItem[]>;

  // Deposit actions
  deleteDeposit: (id: string) => Promise<boolean>;
  approveDeposit: (id: string) => Promise<void>;
  rejectDeposit: (id: string) => Promise<void>;
  createDepositRequest: (req: { user: string; mobile: string; amount: number; paymentType?: string; utrNo?: string }) => Promise<boolean>;
  fetchDeposits: () => Promise<void>;
  fetchTransactions: () => Promise<void>;
  verifyAndCreditDeposit: (depositId: string) => Promise<void>;

  // Payment Gateway Settings & Automated Webhook Monitoring
  paymentSettings: PaymentSettings;
  isSupabasePaymentSettings: boolean;
  fetchPaymentSettings: () => Promise<void>;
  updatePaymentSettings: (settings: Partial<PaymentSettings>) => Promise<boolean>;
  webhookLogs: WebhookLogItem[];
  fetchWebhookLogs: () => Promise<void>;
  simulateAutomatedWebhook: (payload: any) => Promise<any>;

  // Withdrawal actions
  deleteWithdrawal: (id: string) => Promise<boolean>;
  approveWithdrawal: (id: string) => Promise<void>;
  rejectWithdrawal: (id: string) => Promise<void>;
  createWithdrawalRequest: (req: { user: string; mobile: string; amount: number; paymentDetails?: Withdrawal['paymentDetails'] }) => Promise<boolean>;
  fetchWithdrawals: () => Promise<void>;

  deleteTransaction: (id: string) => Promise<boolean>;

  // Notification actions
  sendNotification: (data: { title: string; message: string; target_user: string; type?: string }) => Promise<boolean>;
  deleteNotification: (id: string) => Promise<boolean>;
  fetchNotifications: () => Promise<NotificationItem[]>;

  approvePasswordReset: (id: string) => Promise<void>;
  rejectPasswordReset: (id: string) => Promise<void>;
  createPasswordResetRequest: (name: string, mobile: string) => Promise<boolean>;

  fetchUsers: () => Promise<User[]>;
  deleteUser: (userId: string) => Promise<boolean>;
  adjustUserWallet: (userId: string, amount: number, isAddition: boolean, reason: string) => Promise<void>;
  toggleUserStatus: (userId: string) => Promise<void>;
  toggleUserRole: (userId: string) => Promise<void>;

  createAgent: (agent: Omit<Agent, 'id' | 'totalReferred' | 'totalTurnover'>) => Promise<boolean>;
  updateAgent: (agent: Agent) => Promise<boolean>;
  deleteAgent: (id: string) => Promise<boolean>;
  toggleAgentStatus: (id: string) => Promise<boolean>;

  updateAdminProfile: (profile: AdminProfile) => void;
  updateSyncConfig: (config: Partial<BackendSyncConfig>) => void;
  triggerManualSync: () => Promise<void>;
  simulateIncomingLiveActivity: () => Promise<void>;

  // Game Rates state and dynamic settlement actions
  gameRates: GameRate[];
  fetchGameRates: () => Promise<GameRate[]>;
  updateGameRate: (id: string, rateMultiplier: number) => Promise<boolean>;
  resetGameRatesToDefaults: () => Promise<boolean>;
  getRateMultiplier: (gameType: string) => number;
}

const AdminDataContext = createContext<AdminDataContextType | undefined>(undefined);

const LOCAL_STORAGE_KEY_PREFIX = 'ratan567_admin_';
const LAST_DAILY_RESET_KEY = `${LOCAL_STORAGE_KEY_PREFIX}last_daily_reset_date`;

function getLocalDateKey(dateInput?: string | Date): string {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (isNaN(d.getTime())) return new Date().toLocaleDateString('en-CA');
  return d.toLocaleDateString('en-CA');
}

export const AdminDataProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  // Authentication
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(() => {
    return localStorage.getItem(`${LOCAL_STORAGE_KEY_PREFIX}auth`) === 'true';
  });

  // Current view state
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const activeTabRef = useRef<string>(activeTab);
  activeTabRef.current = activeTab;
  const [selectedMarketForBets, setSelectedMarketForBets] = useState<string | null>(null);
  const [selectedMarketForChart, setSelectedMarketForChart] = useState<string | null>(null);
  const [betAnalyticsFilters, setBetAnalyticsFilters] = useState<BetAnalyticsFiltersState>(DEFAULT_BET_ANALYTICS_FILTERS);
  const [betsViewFilters, setBetsViewFilters] = useState<BetsViewFiltersState>(DEFAULT_BETS_VIEW_FILTERS);

  const resetBetAnalyticsFilters = useCallback(() => {
    setBetAnalyticsFilters(DEFAULT_BET_ANALYTICS_FILTERS);
  }, []);

  const openMarketAnalytics = useCallback((marketId?: string, resetFilters: boolean = false) => {
    setSelectedMarketForBets(marketId || 'ALL');
    if (resetFilters) {
      setBetAnalyticsFilters(DEFAULT_BET_ANALYTICS_FILTERS);
    }
    setActiveTab('bet-analytics');
  }, []);

  // Supabase connection state
  const [isSupabaseConnected, setIsSupabaseConnected] = useState<boolean>(true);
  const supabaseProjectUrl = SUPABASE_URL;
  const supabaseProjectRef = 'ekngcegflrtmlblxulyt';

  // Realtime channel reference for broadcasting
  const realtimeChannelRef = useRef<any>(null);

  // =========================================================================
  // CORE DATABASE STATE (Authoritative from Supabase - NO mock local storage)
  // =========================================================================
  const [markets, setMarkets] = useState<Market[]>(() => sortMarketsByOpenTime(INITIAL_MARKETS));
  const [bets, setBets] = useState<Bet[]>([]);
  const [passbook, setPassbook] = useState<PassbookItem[]>(() => INITIAL_PASSBOOK);
  const [deposits, setDeposits] = useState<Deposit[]>(() => INITIAL_DEPOSITS);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>(() => INITIAL_WITHDRAWALS);
  const [depositRequests, setDepositRequests] = useState<DepositRequest[]>(() => INITIAL_DEPOSIT_REQUESTS);
  const [withdrawalRequests, setWithdrawalRequests] = useState<WithdrawalRequest[]>(() => INITIAL_WITHDRAWAL_REQUESTS);
  const [notifications, setNotifications] = useState<NotificationItem[]>(() => INITIAL_NOTIFICATIONS);
  const [gameRates, setGameRates] = useState<GameRate[]>(() => {
    const saved = localStorage.getItem(`${LOCAL_STORAGE_KEY_PREFIX}game_rates`);
    return saved ? JSON.parse(saved) : DEFAULT_GAME_RATES;
  });

  // Other secondary state (users, agents, profile, chart)
  const [users, setUsers] = useState<User[]>(() => {
    const saved = localStorage.getItem(`${LOCAL_STORAGE_KEY_PREFIX}users`);
    return saved ? JSON.parse(saved) : INITIAL_USERS;
  });

  const [agents, setAgents] = useState<Agent[]>(() => {
    const saved = localStorage.getItem(`${LOCAL_STORAGE_KEY_PREFIX}agents`);
    return saved ? JSON.parse(saved) : INITIAL_AGENTS;
  });

  const [passwordResetRequests, setPasswordResetRequests] = useState<PasswordResetRequest[]>(() => {
    const saved = localStorage.getItem(`${LOCAL_STORAGE_KEY_PREFIX}password_resets`);
    return saved ? JSON.parse(saved) : INITIAL_PASSWORD_RESET_REQUESTS;
  });

  const [adminProfile, setAdminProfile] = useState<AdminProfile>(() => {
    const saved = localStorage.getItem(`${LOCAL_STORAGE_KEY_PREFIX}profile`);
    return saved ? JSON.parse(saved) : INITIAL_ADMIN_PROFILE;
  });

  const [panelChartWeeks, setPanelChartWeeks] = useState<PanelChartWeekRow[]>(() => {
    const saved = localStorage.getItem(`${LOCAL_STORAGE_KEY_PREFIX}panel_chart`);
    return saved ? JSON.parse(saved) : INITIAL_PANEL_CHART_WEEKS;
  });

  // Payment Gateway Settings & Webhook Monitoring State
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings>(DEFAULT_PAYMENT_SETTINGS);
  const [isSupabasePaymentSettings, setIsSupabasePaymentSettings] = useState(false);
  const [webhookLogs, setWebhookLogs] = useState<WebhookLogItem[]>([]);

  // Automated dpboss.media Result Sync State
  const [autoSyncMap, setAutoSyncMap] = useState<Record<string, boolean>>({});
  const autoSyncMapRef = useRef<Record<string, boolean>>({});
  const [autoSyncStatus, setAutoSyncStatus] = useState<AutoSyncStatus>({
    isRunning: false,
    lastSyncAt: null,
    lastError: null,
    parsedMarketsCount: 0,
    intervalSeconds: 60,
    recentLogs: []
  });

  const [syncConfig, setSyncConfig] = useState<BackendSyncConfig>({
    ...INITIAL_SYNC_CONFIG,
    backendUrl: `Supabase: ${supabaseProjectRef}`,
    connectionStatus: 'Connected',
    lastSyncTimestamp: 'Direct SQL database queries active'
  });

  // Keep auth state in localStorage
  useEffect(() => {
    localStorage.setItem(`${LOCAL_STORAGE_KEY_PREFIX}auth`, String(isLoggedIn));
  }, [isLoggedIn]);

  // Clean up any stale mock markets/bets/transactions from localStorage to enforce database authority
  useEffect(() => {
    try {
      localStorage.removeItem(`${LOCAL_STORAGE_KEY_PREFIX}markets`);
      localStorage.removeItem(`${LOCAL_STORAGE_KEY_PREFIX}bets`);
      localStorage.removeItem(`${LOCAL_STORAGE_KEY_PREFIX}deposits`);
      localStorage.removeItem(`${LOCAL_STORAGE_KEY_PREFIX}withdrawals`);
      localStorage.removeItem(`${LOCAL_STORAGE_KEY_PREFIX}deposit_requests`);
      localStorage.removeItem(`${LOCAL_STORAGE_KEY_PREFIX}withdrawal_requests`);
      localStorage.removeItem(`${LOCAL_STORAGE_KEY_PREFIX}passbook`);
    } catch {
      // ignore
    }
  }, []);

  // Broadcast event helper across Supabase Realtime channel
  const broadcastEvent = useCallback((event: string, payload: any) => {
    if (realtimeChannelRef.current) {
      realtimeChannelRef.current.send({
        type: 'broadcast',
        event,
        payload
      }).catch((err: any) => {
        console.warn('[Supabase Realtime Broadcast warning]', err);
      });
    }
  }, []);

  // =========================================================================
  // DIRECT SQL DATABASE FETCH QUERIES
  // =========================================================================

  const marketsRef = useRef<Market[]>(markets);
  marketsRef.current = markets;
  const betsRef = useRef<Bet[]>(bets);
  betsRef.current = bets;
  const usersRef = useRef<User[]>(users);
  usersRef.current = users;
  const passbookRef = useRef<PassbookItem[]>(passbook);
  passbookRef.current = passbook;
  const notificationsRef = useRef<NotificationItem[]>(notifications);
  notificationsRef.current = notifications;
  const gameRatesRef = useRef<GameRate[]>(gameRates);
  gameRatesRef.current = gameRates;
  const agentsRef = useRef<Agent[]>(agents);
  agentsRef.current = agents;
  const passwordResetRef = useRef<PasswordResetRequest[]>(passwordResetRequests);
  passwordResetRef.current = passwordResetRequests;

  const rawDepositsRef = useRef<Deposit[] | null>(null);
  const rawWithdrawalsRef = useRef<Withdrawal[] | null>(null);
  const rawTxDepositsRef = useRef<Deposit[] | null>(null);
  const rawTxWithdrawalsRef = useRef<Withdrawal[] | null>(null);

  const reconcileLedgers = useCallback((overrideUsers?: User[]) => {
    const userList = overrideUsers || usersRef.current;

    const findUser = (userId?: string, mobile?: string) => {
      if (userId && userId !== '00000000-0000-0000-0000-000000000000') {
        const byId = userList.find(u => u.id === userId || (u.uid && u.uid === userId));
        if (byId) return byId;
      }
      if (mobile && mobile !== '—') {
        const byMob = userList.find(u => u.mobile === mobile);
        if (byMob) return byMob;
      }
      return undefined;
    };

    const enrichDep = (d: Deposit): Deposit => {
      const matched = findUser(d.userId, d.mobile);
      if (!matched) return d;
      const isGenericName = !d.user || d.user.startsWith('User-') || d.user.startsWith('Player (');
      const isSyntheticMobile = !d.mobile || d.mobile.startsWith('98765') && matched.mobile && !matched.mobile.startsWith('98765');
      return {
        ...d,
        userId: d.userId || matched.id,
        user: isGenericName && matched.name ? matched.name : d.user,
        mobile: (isSyntheticMobile || d.mobile === '9876543210') && matched.mobile ? matched.mobile : d.mobile,
        role: matched.role || d.role
      };
    };

    const enrichWdl = (w: Withdrawal): Withdrawal => {
      const matched = findUser(w.userId, w.mobile);
      const enrichedBase: Withdrawal = matched
        ? {
            ...w,
            userId: w.userId || matched.id,
            user: (!w.user || w.user.startsWith('User-') || w.user.startsWith('Player (')) && matched.name ? matched.name : w.user,
            mobile: ((!w.mobile || w.mobile === '9876543210') && matched.mobile) ? matched.mobile : w.mobile,
            role: matched.role || w.role
          }
        : w;

      const pd = enrichedBase.paymentDetails;
      const hasBank = Boolean(pd?.bankName || pd?.accountNumber || pd?.ifsc || pd?.accountHolder);
      const isPlaceholderUpi = pd?.upiId === `${enrichedBase.mobile}@paytm` || pd?.upiId === `${w.mobile}@paytm`;
      const hasRealUpi = Boolean(pd?.upiId && !isPlaceholderUpi);
      if (hasBank || hasRealUpi || !matched?.bankDetails) return enrichedBase;

      const saved = matched.bankDetails;
      if (saved.bankName || saved.accountNumber || saved.ifsc || saved.accountHolder) {
        return {
          ...enrichedBase,
          paymentDetails: {
            type: 'Bank',
            bankName: saved.bankName || 'Bank Account',
            accountHolder: saved.accountHolder || matched.name || enrichedBase.user,
            accountNumber: saved.accountNumber || '—',
            ifsc: saved.ifsc || '—',
            ...(saved.upiId ? { upiId: saved.upiId } : {})
          }
        };
      }
      if (saved.upiId) {
        return {
          ...enrichedBase,
          paymentDetails: { type: 'UPI', upiId: saved.upiId }
        };
      }
      return enrichedBase;
    };

    const isTimeClose = (isoA?: string, isoB?: string) => {
      if (!isoA || !isoB) return true;
      const tA = new Date(isoA).getTime();
      const tB = new Date(isoB).getTime();
      if (Number.isNaN(tA) || Number.isNaN(tB)) return true;
      return Math.abs(tA - tB) <= 90_000;
    };

    if (rawDepositsRef.current !== null || rawTxDepositsRef.current !== null) {
      const primaryDeps = (rawDepositsRef.current || []).map(enrichDep);
      const txDeps = (rawTxDepositsRef.current || []).map(enrichDep);

      const extraTxDeps = txDeps.filter(tx => {
        const dup = primaryDeps.some(d =>
          d.id === tx.id ||
          (d.userId && tx.userId && d.userId === tx.userId && Number(d.amount) === Number(tx.amount) && isTimeClose(d.createdAtIso, tx.createdAtIso))
        );
        return !dup;
      });

      const mergedDeps = [...primaryDeps, ...extraTxDeps].sort((a, b) => {
        const tA = a.createdAtIso ? new Date(a.createdAtIso).getTime() : 0;
        const tB = b.createdAtIso ? new Date(b.createdAtIso).getTime() : 0;
        return tB - tA;
      });

      const mergedReq: DepositRequest[] = mergedDeps.map(dep => ({
        id: dep.id,
        user: dep.user,
        mobile: dep.mobile,
        role: dep.role,
        amount: dep.amount,
        utrNo: dep.utrNo || '',
        requestedAt: dep.date,
        createdAtIso: dep.createdAtIso,
        userId: dep.userId,
        orderId: dep.orderId,
        source: dep.source,
        status: (dep.status === 'Approved' || dep.status === 'Completed')
          ? 'Approved'
          : (dep.status === 'Rejected' || dep.status === 'Failed' ? 'Rejected' : 'Pending')
      }));

      setDeposits(mergedDeps);
      setDepositRequests(mergedReq);
    }

    if (rawWithdrawalsRef.current !== null || rawTxWithdrawalsRef.current !== null) {
      const primaryWdls = (rawWithdrawalsRef.current || []).map(enrichWdl);
      const txWdls = (rawTxWithdrawalsRef.current || []).map(enrichWdl);

      const extraTxWdls = txWdls.filter(tx => {
        const dup = primaryWdls.some(w =>
          w.id === tx.id ||
          (w.userId && tx.userId && w.userId === tx.userId && Number(w.amount) === Number(tx.amount) && isTimeClose(w.createdAtIso, tx.createdAtIso))
        );
        return !dup;
      });

      const mergedWdls = [...primaryWdls, ...extraTxWdls].sort((a, b) => {
        const tA = a.createdAtIso ? new Date(a.createdAtIso).getTime() : 0;
        const tB = b.createdAtIso ? new Date(b.createdAtIso).getTime() : 0;
        return tB - tA;
      });

      const mergedWdlReq: WithdrawalRequest[] = mergedWdls.map(w => ({
        id: w.id,
        user: w.user,
        mobile: w.mobile,
        role: w.role,
        amount: w.amount,
        requestedAt: w.date,
        createdAtIso: w.createdAtIso,
        userId: w.userId,
        status: (w.status === 'Approved' || w.status === 'Completed')
          ? 'Approved'
          : (w.status === 'Rejected' || w.status === 'Failed' ? 'Rejected' : 'Pending'),
        paymentDetails: w.paymentDetails
      }));

      setWithdrawals(mergedWdls);
      setWithdrawalRequests(mergedWdlReq);
    }
  }, []);

  // Fetch fresh markets list from Supabase 'markets' table
  const fetchMarkets = useCallback(async (): Promise<Market[]> => {
    try {
      const { data, error } = await fetchSupabaseTableWithRetry('markets', {
        orderCol: 'name',
        ascending: true
      });

      if (error) {
        console.warn('[Supabase SQL Notice] Markets fetch notice:', error.message);
        return marketsRef.current;
      }
      if (data) {
        const mapped = sortMarketsByOpenTime(
          data.map(row => {
            const m = mapMarketFromRow(row);
            const override = autoSyncMapRef.current[m.id];
            return {
              ...m,
              autoSync: override !== undefined ? override : (m.autoSync ?? true)
            };
          })
        );
        setMarkets(mapped);
        return mapped;
      }
      return marketsRef.current;
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network notice fetching markets:', err?.message || err);
      return marketsRef.current;
    }
  }, []);

  const fetchAutoSyncStatus = useCallback(async () => {
    const res = await autoSyncService.fetchStatus();
    if (res) {
      autoSyncMapRef.current = res.marketAutoSyncMap;
      setAutoSyncMap(res.marketAutoSyncMap);
      setAutoSyncStatus(res.status);
      setMarkets(prev => prev.map(m => ({
        ...m,
        autoSync: res.marketAutoSyncMap[m.id] !== undefined ? res.marketAutoSyncMap[m.id] : (m.autoSync ?? true)
      })));
    }
  }, []);

  // Fetch fresh bids list from Supabase 'bids' table, matched with real users & markets
  const fetchBids = useCallback(async (currentMarkets?: Market[], currentUsers?: User[]): Promise<Bet[]> => {
    try {
      const { data, error } = await fetchSupabaseTableWithRetry('bids', {
        orderCol: 'created_at',
        ascending: false
      });

      if (error) {
        console.warn('[Supabase SQL Notice] Bids fetch notice:', error.message);
        return betsRef.current;
      }
      if (data) {
        let resolvedUsers = currentUsers || usersRef.current;
        const hasUnmatchedUserId = data.some((row: any) => {
          const uid = row.user_id ? String(row.user_id).trim() : '';
          if (!uid || uid === '00000000-0000-0000-0000-000000000000') return false;
          return !resolvedUsers.some(u => u.id === uid || (u.uid && u.uid === uid));
        });

        if (hasUnmatchedUserId || resolvedUsers.length === 0) {
          const freshUsersRes = await usersService.fetchAllSafe();
          if (freshUsersRes.ok && freshUsersRes.items.length > 0) {
            resolvedUsers = freshUsersRes.items;
            usersRef.current = freshUsersRes.items;
            setUsers(freshUsersRes.items);
            reconcileLedgers(freshUsersRes.items);
          }
        }

        let resolvedMarkets = currentMarkets || marketsRef.current;
        const hasUnmatchedMarketId = data.some((row: any) => {
          const mid = String(row.market_id ?? row.marketId ?? '').trim().toLowerCase();
          if (!mid) return false;
          return !resolvedMarkets.some(m => m.id.trim().toLowerCase() === mid);
        });

        if (hasUnmatchedMarketId || resolvedMarkets.length === 0) {
          resolvedMarkets = await fetchMarkets();
        }

        const mapped = data.map((row: any) =>
          mapBidFromRow(row, resolvedMarkets, resolvedUsers)
        );
        betsRef.current = mapped;
        setBets(mapped);
        return mapped;
      }
      return betsRef.current;
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network notice fetching bids:', err?.message || err);
      return betsRef.current;
    }
  }, [fetchMarkets, reconcileLedgers]);

  // Fetch fresh passbook records directly from Supabase 'passbook' table
  const fetchPassbook = useCallback(async (): Promise<PassbookItem[]> => {
    try {
      const res = await passbookService.fetchAll(usersRef.current);
      if (res.ok) {
        setPassbook(res.items);
        return res.items;
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Passbook fetch note:', err?.message || err);
    }
    return passbookRef.current;
  }, []);

  // Fetch fresh deposits & deposit requests directly from Supabase 'deposits' table
  const fetchDeposits = useCallback(async () => {
    try {
      const res = await depositsService.fetchAll(usersRef.current);
      if (res.ok) {
        rawDepositsRef.current = res.deposits;
        reconcileLedgers();
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Deposits fetch note:', err?.message || err);
    }
  }, [reconcileLedgers]);

  // Fetch fresh withdrawals & withdrawal requests directly from Supabase 'withdrawals' table
  const fetchWithdrawals = useCallback(async () => {
    try {
      const res = await withdrawalsService.fetchAll(usersRef.current);
      if (res.ok) {
        rawWithdrawalsRef.current = res.withdrawals;
        reconcileLedgers();
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Withdrawals fetch note:', err?.message || err);
    }
  }, [reconcileLedgers]);

  // Fetch fresh transactions list from Supabase 'transactions' table & reconcile with deposits/withdrawals
  const fetchTransactions = useCallback(async () => {
    try {
      const res = await transactionsService.fetchAll(usersRef.current);
      if (res.ok) {
        rawTxDepositsRef.current = res.deposits;
        rawTxWithdrawalsRef.current = res.withdrawals;
        reconcileLedgers();
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] transactions fetch note:', err?.message || err);
    }
  }, [reconcileLedgers]);

  // Fetch fresh users list from Supabase
  const fetchUsers = useCallback(async (): Promise<User[]> => {
    try {
      const res = await usersService.fetchAllSafe();
      if (res.ok) {
        usersRef.current = res.items;
        setUsers(res.items);
        reconcileLedgers(res.items);
        setBets(prev => prev.map(b => enrichBetWithUsers(b, res.items)));
        return res.items;
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] User fetch note:', err?.message || err);
    }
    return usersRef.current;
  }, [reconcileLedgers]);

  // Fetch fresh agents list from Supabase
  const fetchAgents = useCallback(async (): Promise<Agent[]> => {
    try {
      const data = await agentsService.fetchAll();
      if (data && data.length > 0) {
        setAgents(data);
        return data;
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Agent fetch note:', err?.message || err);
    }
    return agentsRef.current;
  }, []);

  // Fetch fresh password reset requests from Supabase
  const fetchPasswordResetRequests = useCallback(async (): Promise<PasswordResetRequest[]> => {
    try {
      const data = await passwordResetService.fetchAll();
      if (data && data.length > 0) {
        setPasswordResetRequests(data);
        return data;
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Password reset fetch note:', err?.message || err);
    }
    return passwordResetRef.current;
  }, []);

  // Fetch fresh notifications from Supabase 'notifications' table
  const fetchNotifications = useCallback(async (): Promise<NotificationItem[]> => {
    try {
      const res = await notificationsService.fetchAll(usersRef.current);
      if (res.ok) {
        setNotifications(res.items);
        return res.items;
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Notifications fetch note:', err?.message || err);
    }
    return notificationsRef.current;
  }, []);

  // Fetch fresh game rates from Supabase ('game_rates' or 'notifications' config)
  const fetchGameRates = useCallback(async (): Promise<GameRate[]> => {
    try {
      const data = await gameRatesService.fetchAll();
      if (data && data.length > 0) {
        setGameRates(data);
        localStorage.setItem(`${LOCAL_STORAGE_KEY_PREFIX}game_rates`, JSON.stringify(data));
        return data;
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Game rates fetch notice:', err?.message || err);
    }
    return gameRatesRef.current;
  }, []);

  const updateGameRate = async (id: string, rateMultiplier: number): Promise<boolean> => {
    const success = await gameRatesService.updateRate(id, rateMultiplier);
    if (success) {
      const label = `1 ka ${rateMultiplier}`;
      setGameRates(prev => {
        const updated = prev.map(r => r.id === id ? { ...r, rateMultiplier, label, updatedAt: new Date().toISOString() } : r);
        localStorage.setItem(`${LOCAL_STORAGE_KEY_PREFIX}game_rates`, JSON.stringify(updated));
        return updated;
      });
      await fetchGameRates();
      broadcastEvent('game_rates_update', { id, rateMultiplier, label });
      setSyncConfig(prev => ({
        ...prev,
        lastSyncTimestamp: `Game rate updated in Supabase (${id}: ${rateMultiplier}x)`
      }));
    }
    return success;
  };

  const resetGameRatesToDefaults = async (): Promise<boolean> => {
    try {
      await gameRatesService.seedDefaults();
      setGameRates(DEFAULT_GAME_RATES);
      localStorage.setItem(`${LOCAL_STORAGE_KEY_PREFIX}game_rates`, JSON.stringify(DEFAULT_GAME_RATES));
      await fetchGameRates();
      broadcastEvent('game_rates_update', { reset: true });
      return true;
    } catch {
      return false;
    }
  };

  const getRateMultiplier = useCallback((gameType: string): number => {
    return getMultiplierForBet(gameType, gameRates);
  }, [gameRates]);

  // Payment Gateway Settings & Webhook Monitoring Handlers
  const fetchPaymentSettings = useCallback(async () => {
    try {
      const { settings, isSupabaseTable } = await paymentSettingsService.fetch();
      setPaymentSettings(settings);
      setIsSupabasePaymentSettings(isSupabaseTable);
    } catch {
      // fallback
    }
  }, []);

  const updatePaymentSettings = async (newSettings: Partial<PaymentSettings>): Promise<boolean> => {
    try {
      const normalizedSettings: Partial<PaymentSettings> = {
        ...newSettings,
        ...(newSettings.tn !== undefined ? { tn: newSettings.tn.trim() || 'Payment' } : {})
      };
      const res = await paymentSettingsService.save(normalizedSettings);
      setPaymentSettings(prev => ({
        ...prev,
        ...normalizedSettings,
        tn: (normalizedSettings.tn ?? prev.tn ?? '').trim() || 'Payment',
        updatedAt: new Date().toISOString()
      }));
      setIsSupabasePaymentSettings(res.isSupabaseTable);
      await fetchPaymentSettings();
      broadcastEvent('payment_settings_update', normalizedSettings);
      return true;
    } catch {
      return false;
    }
  };

  const fetchWebhookLogs = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/payment/webhook-logs');
      if (res.ok) {
        const json = await res.json();
        if (json.logs) {
          setWebhookLogs(json.logs);
        }
      }
    } catch {
      // fallback
    }
  }, []);

  const simulateAutomatedWebhook = async (payload: any) => {
    const rawOrderId = payload.order_id || payload.orderId || `ORD-${Date.now().toString().slice(-6)}`;
    const rawMobile = String(payload.mobile || payload.userMobile || '').trim();
    const rawUserId = payload.user_id || payload.userId;
    const numericAmount = Number(payload.amount) || 0;
    const rawUtr = payload.utr || payload.reference || payload.utrNo || `UTR${Date.now().toString().slice(-8)}`;
    const rawStatus = String(payload.status || 'SUCCESS').toUpperCase();
    const normalizedStatus: 'SUCCESS' | 'PENDING' | 'FAILED' = 
      (rawStatus === 'SUCCESS' || rawStatus === 'COMPLETED' || rawStatus === 'APPROVED' || rawStatus === 'PAID')
        ? 'SUCCESS'
        : (rawStatus === 'FAILED' || rawStatus === 'REJECTED' ? 'FAILED' : 'PENDING');

    // 1. Try sending to server webhook endpoint if available
    try {
      fetch('/api/v1/payment/simulate-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).catch(() => {});
    } catch {
      // ignore
    }

    // 2. Direct Supabase operations
    const depositId = ensureUuid();
    const nowIso = new Date().toISOString();
    const combinedUtr = `${rawOrderId} | ${rawUtr}`;
    const matchedUser = usersRef.current.find(u => u.mobile === rawMobile || (rawUserId && u.id === rawUserId));
    const resolvedUserId = matchedUser?.id || (rawUserId && String(rawUserId).length > 10 ? String(rawUserId) : undefined);

    try {
      // Insert into Supabase 'deposits' & 'transactions'
      await depositsService.upsert({
        id: depositId,
        user: matchedUser?.name || `Player (${rawMobile.slice(-4)})`,
        mobile: rawMobile,
        amount: numericAmount,
        paymentType: 'UPI',
        wallet: 'Wallet',
        status: normalizedStatus === 'SUCCESS' ? 'Completed' : (normalizedStatus === 'FAILED' ? 'Rejected' : 'Pending'),
        utrNo: combinedUtr,
        orderId: rawOrderId,
        userId: resolvedUserId,
        source: 'AUTOMATED_WEBHOOK'
      });

      await transactionsService.upsert({
        id: depositId,
        userId: resolvedUserId,
        amount: numericAmount,
        type: 'DEPOSIT',
        status: normalizedStatus === 'SUCCESS' ? 'APPROVED' : (normalizedStatus === 'FAILED' ? 'REJECTED' : 'PENDING'),
        payment_gateway: 'UPI_INTENT_GATEWAY'
      });

      // If status is 'SUCCESS', automatically credit unified wallet_balance and log in 'passbook'
      if (normalizedStatus === 'SUCCESS' && numericAmount > 0) {
        await usersService.creditWalletFresh({
          userId: resolvedUserId,
          mobile: rawMobile,
          payout: numericAmount,
          fallbackName: matchedUser?.name || `Player (${rawMobile.slice(-4)})`
        });

        // Insert into Supabase 'passbook'
        await passbookService.upsert({
          id: ensureUuid(),
          userId: resolvedUserId,
          user: matchedUser?.name || `Player (${rawMobile.slice(-4)})`,
          mobile: rawMobile,
          type: 'Deposit',
          amount: numericAmount,
          status: 'Completed',
          gateway: 'UPI',
          wallet: 'Wallet',
          utr: rawUtr,
          orderId: rawOrderId,
          description: `Automated UPI Intent Deposit | Order: ${rawOrderId} | UTR: ${rawUtr}`
        });

        // Insert notification
        if (matchedUser || resolvedUserId) {
          await notificationsService.insert({
            id: ensureUuid(),
            userId: resolvedUserId,
            target_user: matchedUser?.mobile || rawMobile || resolvedUserId || 'ALL',
            title: 'Deposit Received',
            message: `₹${numericAmount} credited to Wallet via automated UPI Gateway. Order: ${rawOrderId}`,
            type: 'DEPOSIT_SUCCESS',
            created_at: nowIso
          });
        }
      }

      // Add to in-memory webhook logs
      const logItem: WebhookLogItem = {
        id: `wh-${Date.now()}`,
        orderId: rawOrderId,
        userId: resolvedUserId || rawUserId,
        mobile: rawMobile,
        amount: numericAmount,
        utr: rawUtr,
        status: normalizedStatus,
        receivedAt: nowIso,
        source: payload.source || 'UPI_INTENT_GATEWAY',
        rawPayload: payload
      };
      setWebhookLogs(prev => [logItem, ...prev.slice(0, 49)]);

      await Promise.all([fetchDeposits(), fetchTransactions(), fetchPassbook(), fetchUsers()]);
      broadcastEvent('deposit_update', payload);
      broadcastEvent('transaction_update', payload);
      broadcastEvent('passbook_update', payload);
      broadcastEvent('user_update', { mobile: rawMobile, amount: numericAmount });

      return { success: true, depositId, status: normalizedStatus };
    } catch (err: any) {
      console.warn('[Webhook Sim Error]:', err);
      return { success: false, error: err?.message || String(err) };
    }
  };

  const verifyAndCreditDeposit = async (depositId: string) => {
    await approveDeposit(depositId);
  };

  const lastCheckedDateRef = useRef<string>(
    localStorage.getItem(LAST_DAILY_RESET_KEY) || getLocalDateKey()
  );

  // Automatic Daily Market Reset:
  // Resets previous day's declared results, open/close panas, jodis, and active status
  // while preserving all placed bids in Supabase 'bids' table and local state.
  const performDailyMarketReset = useCallback(async (targetDateKey?: string) => {
    const todayKey = targetDateKey || getLocalDateKey();
    const nowIso = new Date().toISOString();

    // 1. Reset local markets state immediately
    setMarkets(prev => prev.map(m => ({
      ...m,
      openPana: '',
      closePana: '',
      jodi: '',
      lastResult: '***-**-***',
      status: 'SCHEDULED',
      isActive: true
    })));

    // 2. Sync market reset to Supabase 'markets' table (never delete or hide live bids)
    try {
      const { data: marketRows } = await supabase.from('markets').select('*');
      if (marketRows && marketRows.length > 0) {
        const rowsToReset = marketRows.filter((row: any) => {
          const updatedKey = row.updated_at ? getLocalDateKey(row.updated_at) : '';
          const hasPreviousResult = Boolean(
            row.open_pana || row.close_pana || row.jodi ||
            String(row.status || '').toUpperCase() === 'CLOSED' ||
            String(row.status || '').toUpperCase() === 'RUNNING'
          );
          return (updatedKey && updatedKey < todayKey) || hasPreviousResult;
        });

        if (rowsToReset.length > 0) {
          const resetPayloads = rowsToReset.map((row: any) => ({
            id: row.id,
            name: row.name,
            open_time: row.open_time,
            close_time: row.close_time,
            status: 'SCHEDULED',
            open_pana: '',
            close_pana: '',
            jodi: '',
            updated_at: nowIso
          }));
          await safeSupabaseUpsert('markets', resetPayloads, 'id');
        }
      }
    } catch (err: any) {
      console.warn('[Daily Reset] Supabase markets reset notice:', err?.message || err);
    }

    // 3. Persist reset date & broadcast to connected clients
    localStorage.setItem(LAST_DAILY_RESET_KEY, todayKey);
    lastCheckedDateRef.current = todayKey;
    broadcastEvent('market_update', { dailyReset: true, date: todayKey });
  }, [broadcastEvent]);

  const fetchersRef = useRef({
    fetchMarkets,
    fetchBids,
    fetchPassbook,
    fetchDeposits,
    fetchWithdrawals,
    fetchNotifications,
    fetchGameRates,
    fetchTransactions,
    fetchUsers,
    fetchAgents,
    fetchPasswordResetRequests,
    performDailyMarketReset,
    fetchPaymentSettings,
    fetchWebhookLogs
  });
  fetchersRef.current = {
    fetchMarkets,
    fetchBids,
    fetchPassbook,
    fetchDeposits,
    fetchWithdrawals,
    fetchNotifications,
    fetchGameRates,
    fetchTransactions,
    fetchUsers,
    fetchAgents,
    fetchPasswordResetRequests,
    performDailyMarketReset,
    fetchPaymentSettings,
    fetchWebhookLogs
  };

  // Initial Direct Load on Mount + Realtime Channels + Daily Reset Check
  useEffect(() => {
    let isMounted = true;

    const loadDirectSqlData = async () => {
      const todayKey = getLocalDateKey();
      const storedResetDate = localStorage.getItem(LAST_DAILY_RESET_KEY);
      let needsDailyReset = storedResetDate !== todayKey;

      // Also check Supabase 'markets' & 'bids' timestamps in case another device/session didn't reset yet
      if (!needsDailyReset) {
        try {
          const { data: mRows } = await supabase.from('markets').select('updated_at, open_pana, close_pana, jodi, status');
          if (mRows && mRows.some((r: any) => {
            const uKey = r.updated_at ? getLocalDateKey(r.updated_at) : '';
            const hasPrev = Boolean(r.open_pana || r.close_pana || r.jodi || String(r.status || '').toUpperCase() === 'CLOSED');
            return uKey && uKey < todayKey && hasPrev;
          })) {
            needsDailyReset = true;
          }
        } catch {
          // ignore offline check
        }
      }

      if (needsDailyReset) {
        await performDailyMarketReset(todayKey);
      }

      const loadedUsers = await fetchUsers();
      const loadedMarkets = await fetchMarkets();
      await Promise.all([
        fetchBids(loadedMarkets, loadedUsers),
        fetchPassbook(),
        fetchDeposits(),
        fetchWithdrawals(),
        fetchTransactions(),
        fetchNotifications(),
        fetchGameRates(),
        fetchAgents(),
        fetchPasswordResetRequests(),
        fetchPaymentSettings(),
        fetchWebhookLogs(),
        fetchAutoSyncStatus()
      ]);

      if (isMounted) {
        setIsSupabaseConnected(true);
        setSyncConfig(prev => ({
          ...prev,
          connectionStatus: 'Connected',
          lastSyncTimestamp: new Date().toLocaleTimeString('en-IN')
        }));
      }
    };

    loadDirectSqlData();

    // Midnight rollover cron check every 60 seconds
    const dailyResetInterval = setInterval(() => {
      const currentKey = getLocalDateKey();
      if (currentKey !== lastCheckedDateRef.current) {
        fetchersRef.current.performDailyMarketReset(currentKey);
      }
    }, 60 * 1000);

    // Live polling fallback for Supabase 'bids' every 6 seconds while viewing Bets / Analytics / Dashboard
    const liveBidsPollInterval = setInterval(() => {
      const tab = activeTabRef.current;
      if (tab === 'bets' || tab === 'bet-analytics' || tab === 'dashboard') {
        fetchersRef.current.fetchBids();
      }
    }, 6000);

    // Supabase Realtime Channel
    const channel = supabase.channel('ratan567-admin-realtime', {
      config: {
        broadcast: { ack: false, self: false },
      },
    });

    realtimeChannelRef.current = channel;

    channel
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'markets' },
        async () => {
          await fetchMarkets();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bids' },
        async () => {
          await fetchBids();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'passbook' },
        async () => {
          await fetchPassbook();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'deposits' },
        async () => {
          await fetchDeposits();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'withdrawals' },
        async () => {
          await fetchWithdrawals();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications' },
        async () => {
          await fetchNotifications();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'game_rates' },
        async () => {
          await fetchGameRates();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transactions' },
        async () => {
          await fetchTransactions();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'users' },
        async () => {
          await fetchUsers();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'agents' },
        async () => {
          await fetchAgents();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'password_reset_requests' },
        async () => {
          await fetchPasswordResetRequests();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'payment_settings' },
        async () => {
          await fetchPaymentSettings();
        }
      )
      .on('broadcast', { event: 'market_update' }, async () => {
        await fetchMarkets();
      })
      .on('broadcast', { event: 'result_declared' }, async () => {
        await fetchMarkets();
        await fetchBids();
        await fetchUsers();
        await fetchPassbook();
        await fetchAutoSyncStatus();
      })
      .on('broadcast', { event: 'bid_placed' }, async () => {
        await fetchBids();
      })
      .on('broadcast', { event: 'passbook_update' }, async () => {
        await fetchPassbook();
      })
      .on('broadcast', { event: 'deposit_update' }, async () => {
        await fetchDeposits();
      })
      .on('broadcast', { event: 'withdrawal_update' }, async () => {
        await fetchWithdrawals();
      })
      .on('broadcast', { event: 'notification_sent' }, async () => {
        await fetchNotifications();
      })
      .on('broadcast', { event: 'notification_update' }, async () => {
        await fetchNotifications();
      })
      .on('broadcast', { event: 'game_rates_update' }, async () => {
        await fetchGameRates();
      })
      .on('broadcast', { event: 'transaction_update' }, async () => {
        await fetchTransactions();
      })
      .on('broadcast', { event: 'user_update' }, async () => {
        await fetchUsers();
      })
      .on('broadcast', { event: 'agent_update' }, async () => {
        await fetchAgents();
      })
      .on('broadcast', { event: 'password_reset_update' }, async () => {
        await fetchPasswordResetRequests();
      })
      .on('broadcast', { event: 'payment_settings_update' }, async () => {
        await fetchPaymentSettings();
      })
      .subscribe((status: any) => {
        if (status === 'SUBSCRIBED') {
          setIsSupabaseConnected(true);
        }
      });

    return () => {
      isMounted = false;
      clearInterval(dailyResetInterval);
      clearInterval(liveBidsPollInterval);
      supabase.removeChannel(channel);
    };
  }, []);

  // Auth Methods
  const login = (mobile: string, _pass: string): boolean => {
    if (mobile === '9999999999' || mobile.length >= 10) {
      setIsLoggedIn(true);
      return true;
    }
    return false;
  };

  const logout = () => {
    setIsLoggedIn(false);
  };

  // =========================================================================
  // 1. MARKET CREATION & TIMINGS: Direct SQL write via supabase.from('markets').upsert()
  // =========================================================================
  const createMarket = async (newMarketData: Omit<Market, 'id' | 'lastResult'>) => {
    const id = ensureUuid();
    const payload = marketToDbRow({
      ...newMarketData,
      id,
      status: 'RUNNING'
    });

    // Optimistic update in local state
    const mapped = mapMarketFromRow(payload);
    setMarkets(prev => sortMarketsByOpenTime([mapped, ...prev.filter(m => m.id !== id)]));

    // Direct SQL database query: schema-resilient upsert into Supabase 'markets' table
    try {
      const { error } = await safeSupabaseUpsert('markets', payload, 'id');

      if (error) {
        console.warn('[Supabase SQL Notice] Market create notice:', error.message);
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network notice creating market:', err?.message || err);
    }

    // Trigger immediate fetch refreshed list from Supabase
    await fetchMarkets();

    // Broadcast update across realtime channel
    broadcastEvent('market_update', payload);
    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `Market "${payload.name}" created via direct SQL upsert`
    }));
  };

  const updateMarket = async (updated: Market) => {
    const payload = marketToDbRow(updated);

    // Optimistic update in local state
    setMarkets(prev => sortMarketsByOpenTime(prev.map(m => m.id === updated.id ? updated : m)));

    // Direct SQL database query: schema-resilient upsert into Supabase 'markets' table
    try {
      const { error } = await safeSupabaseUpsert('markets', payload, 'id');

      if (error) {
        console.warn('[Supabase SQL Notice] Market update notice:', error.message);
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network notice updating market timings:', err?.message || err);
    }

    // Trigger immediate fetch refreshed list from Supabase
    await fetchMarkets();

    // Broadcast update across realtime channel
    broadcastEvent('market_update', payload);
    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `Market timings updated via direct SQL: ${payload.name}`
    }));
  };

  const toggleMarketActive = async (id: string) => {
    const target = markets.find(m => m.id === id);
    const isCurrentlyActive = target ? (target.status === 'RUNNING' || target.isActive) : true;
    const newStatus = isCurrentlyActive ? 'CLOSED' : 'ACTIVE';

    // Direct SQL database query: update 'markets' status
    try {
      const { error } = await safeSupabaseUpdate(
        'markets',
        {
          status: newStatus,
          updated_at: new Date().toISOString()
        },
        'id',
        id
      );

      if (error) {
        console.warn('[Supabase SQL Notice] Failed to toggle market active:', error.message);
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network notice toggling market active:', err?.message || err);
    }

    // Trigger immediate fetch refreshed list from Supabase
    await fetchMarkets();

    broadcastEvent('market_update', { id, status: newStatus });
  };

  const toggleMarketAutoSync = async (id: string, explicitEnabled?: boolean) => {
    const target = marketsRef.current.find(m => m.id === id);
    const currentEnabled = target?.autoSync !== undefined
      ? target.autoSync
      : (autoSyncMapRef.current[id] !== undefined ? autoSyncMapRef.current[id] : true);
    const nextEnabled = explicitEnabled !== undefined ? explicitEnabled : !currentEnabled;

    // Optimistic UI update
    autoSyncMapRef.current = { ...autoSyncMapRef.current, [id]: nextEnabled };
    setAutoSyncMap(autoSyncMapRef.current);
    setMarkets(prev => prev.map(m => m.id === id ? { ...m, autoSync: nextEnabled } : m));

    const updatedMap = await autoSyncService.setMarketEnabled(id, nextEnabled);
    if (updatedMap) {
      autoSyncMapRef.current = updatedMap;
      setAutoSyncMap(updatedMap);
    }

    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `Auto-Result Sync ${nextEnabled ? 'enabled' : 'disabled'} for ${target?.name || id}`
    }));
  };

  const triggerAutoResultSync = async (): Promise<{ success: boolean; updatedCount: number; message: string }> => {
    setAutoSyncStatus(prev => ({ ...prev, isRunning: true }));
    const res = await autoSyncService.triggerNow();
    await fetchAutoSyncStatus();

    if (!res || !res.success) {
      const errMsg = res?.error || 'Could not reach dpboss.media sync service';
      return { success: false, updatedCount: 0, message: errMsg };
    }

    const updatedCount = Array.isArray(res.updatedMarkets) ? res.updatedMarkets.length : 0;
    if (updatedCount > 0) {
      await fetchMarkets();
      await fetchBids();
      await fetchUsers();
      await fetchPassbook();
      await fetchTransactions();
    }

    const msg = updatedCount > 0
      ? `Synced ${res.parsedCount} live markets from dpboss.media and auto-declared ${updatedCount} new market result${updatedCount > 1 ? 's' : ''}!`
      : `Checked ${res.parsedCount} live markets on dpboss.media — all enabled markets are already up to date.`;

    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: msg
    }));

    return { success: true, updatedCount, message: msg };
  };

  const deleteMarket = async (id: string): Promise<boolean> => {
    // Direct deletion query against Supabase 'markets' table
    try {
      const { error } = await supabase
        .from('markets')
        .delete()
        .eq('id', id);

      if (error) {
        console.warn(`[Supabase SQL Notice] Failed to delete market ${id}:`, error.message);
        return false;
      }
    } catch (err: any) {
      console.warn(`[Supabase SQL Notice] Network notice deleting market ${id}:`, err?.message || err);
      return false;
    }

    // Instantly refresh the UI list in real time
    await fetchMarkets();

    // Broadcast deletion across realtime channel
    broadcastEvent('market_update', { id, deleted: true });
    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `Market deleted directly from Supabase (ID: ${id})`
    }));
    return true;
  };

  // =========================================================================
  // 2. DECLARE MARKET RESULTS: Direct SQL write via supabase.from('markets').upsert()
  // =========================================================================
  const declareMarketResult = async (
    marketId: string, 
    openPana: string, 
    closePana: string, 
    mode: 'full' | 'open_only' | 'close_only' | 'auto' = 'auto'
  ) => {
    const targetMarket = markets.find(m => m.id === marketId);
    if (!targetMarket) return { success: false, message: 'Market not found' };

    const cleanOpen = (openPana || '').trim();
    const cleanClose = (closePana || '').trim();

    const hasNewOpen = Boolean(cleanOpen && cleanOpen !== '***' && cleanOpen.length === 3);
    const hasNewClose = Boolean(cleanClose && cleanClose !== '***' && cleanClose.length === 3);

    // Existing values from market record
    const existingOpen = targetMarket.openPana && targetMarket.openPana !== '***' ? targetMarket.openPana.trim() : '';
    const existingClose = targetMarket.closePana && targetMarket.closePana !== '***' ? targetMarket.closePana.trim() : '';

    // Final Pana values
    const finalOpenPana = hasNewOpen ? cleanOpen : existingOpen;
    const finalClosePana = hasNewClose ? cleanClose : existingClose;

    const hasEffectiveOpen = Boolean(finalOpenPana && finalOpenPana.length === 3);
    const hasEffectiveClose = Boolean(finalClosePana && finalClosePana.length === 3);

    const openDigit = hasEffectiveOpen ? calculateMatkaPanaDigit(finalOpenPana) : '*';
    const closeDigit = hasEffectiveClose ? calculateMatkaPanaDigit(finalClosePana) : '*';
    const jodi = `${openDigit}${closeDigit}`;

    let fullResult = '***-**-***';
    if (hasEffectiveOpen && hasEffectiveClose) {
      fullResult = `${finalOpenPana}-${openDigit}${closeDigit}-${finalClosePana}`;
    } else if (hasEffectiveOpen) {
      fullResult = `${finalOpenPana}-${openDigit}*-***`;
    } else if (hasEffectiveClose) {
      fullResult = `***-*${closeDigit}-${finalClosePana}`;
    }

    // Determine declaration mode
    let effectiveMode = mode;
    if (effectiveMode === 'auto') {
      if (hasNewOpen && hasNewClose) effectiveMode = 'full';
      else if (hasNewOpen) effectiveMode = 'open_only';
      else if (hasNewClose) effectiveMode = 'close_only';
      else effectiveMode = hasEffectiveOpen && hasEffectiveClose ? 'full' : (hasEffectiveOpen ? 'open_only' : 'close_only');
    }

    // Market status: CLOSED if both open & close are known, otherwise RUNNING
    const isMarketFullyClosed = hasEffectiveOpen && hasEffectiveClose;
    const marketStatus: 'CLOSED' | 'RUNNING' = isMarketFullyClosed ? 'CLOSED' : 'RUNNING';

    // Immediately update local markets state so UI reflects declared result even if Supabase is offline
    setMarkets(prev => prev.map(m =>
      m.id === marketId
        ? {
            ...m,
            openPana: finalOpenPana || '***',
            closePana: finalClosePana || '***',
            jodi,
            lastResult: fullResult,
            status: marketStatus
          }
        : m
    ));

    const marketPayload = {
      id: marketId,
      name: targetMarket.name,
      open_time: targetMarket.openTime,
      close_time: targetMarket.closeTime,
      status: marketStatus,
      open_pana: finalOpenPana,
      close_pana: finalClosePana,
      jodi,
      updated_at: new Date().toISOString()
    };

    // 1. Write directly to the database via schema-resilient upsert
    try {
      const { error: mError } = await safeSupabaseUpsert('markets', marketPayload, 'id');

      if (mError) {
        console.warn('[Supabase SQL Notice] Market result upsert note:', mError.message);
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network note upserting market result:', err?.message || err);
    }

    // 2. Evaluate and settle pending bets directly in 'bids' table via SQL updates
    let totalWinsDistributed = 0;
    const userPayoutMap: Record<string, { userId?: string; mobile?: string; name?: string; payout: number }> = {};
    const settledBetUpdates: Record<string, { status: 'Won' | 'Lost'; winAmount: number }> = {};
    let settledBetsCount = 0;

    for (const bet of bets) {
      if (bet.marketId === marketId && bet.status === 'Pending') {
        const betSession = resolveBetSession(bet.betType, bet.session);
        const isOpenSession = betSession === 'OPEN';
        const isCloseSession = betSession === 'CLOSE';
        const isJodiSession = betSession === 'FULL';

        // Check if this bet can be evaluated right now
        let shouldEvaluate = false;
        if (isOpenSession && hasEffectiveOpen && (hasNewOpen || effectiveMode === 'full')) {
          shouldEvaluate = true;
        } else if (isCloseSession && hasEffectiveClose && (hasNewClose || effectiveMode === 'full')) {
          shouldEvaluate = true;
        } else if (isJodiSession && hasEffectiveOpen && hasEffectiveClose && (hasNewClose || hasNewOpen || effectiveMode === 'full')) {
          shouldEvaluate = true;
        }

        if (!shouldEvaluate) {
          continue;
        }

        const isWin = evaluateMatkaBetWin({
          betType: bet.betType,
          session: betSession,
          number: bet.number,
          openPana: finalOpenPana,
          closePana: finalClosePana,
          openDigit,
          closeDigit,
          jodi
        });

        // Dynamic multiplier engine: winning_points = bet_points * rate_multiplier
        const rateMultiplier = getMultiplierForBet(bet.betType, gameRates, bet.number);
        settledBetsCount++;
        const winAmount = isWin ? Math.round(bet.amount * rateMultiplier) : 0;
        if (isWin) {
          totalWinsDistributed += winAmount;
          const cleanMob = bet.mobile && bet.mobile !== '—' ? bet.mobile : undefined;
          const payoutKey = bet.userId || cleanMob || bet.id;
          if (!userPayoutMap[payoutKey]) {
            userPayoutMap[payoutKey] = {
              userId: bet.userId,
              mobile: cleanMob,
              name: bet.user,
              payout: 0
            };
          }
          userPayoutMap[payoutKey].payout += winAmount;
        }

        settledBetUpdates[bet.id] = {
          status: isWin ? 'Won' : 'Lost',
          winAmount
        };

        // Direct schema-resilient SQL update on bids table
        try {
          await safeSupabaseUpdate(
            'bids',
            {
              status: isWin ? 'WON' : 'LOST',
              win_amount: winAmount
            },
            'id',
            bet.id
          );
        } catch {
          // Local state still updated below
        }
      }
    }

    if (Object.keys(settledBetUpdates).length > 0) {
      setBets(prev => prev.map(b =>
        settledBetUpdates[b.id]
          ? { ...b, status: settledBetUpdates[b.id].status, winAmount: settledBetUpdates[b.id].winAmount }
          : b
      ));
    }

    // 3. Trigger immediate fetch refreshed list from Supabase
    await fetchMarkets();
    await fetchBids();

    // 4. Update user wallet states for winners and record passbook & transaction credits
    if (Object.keys(userPayoutMap).length > 0) {
      // Update wallets in Supabase users table and insert passbook & transaction credits
      for (const entry of Object.values(userPayoutMap)) {
        const targetUser = usersRef.current.find(u =>
          (entry.userId && (u.id === entry.userId || u.uid === entry.userId)) ||
          (entry.mobile && u.mobile === entry.mobile)
        );
        const resolvedUserId = targetUser?.id || entry.userId;
        const resolvedMobile = targetUser?.mobile || entry.mobile || '—';
        const resolvedName = targetUser?.name || entry.name || (resolvedMobile !== '—' ? `Player (${resolvedMobile.slice(-4)})` : 'Unknown User');

        await usersService.creditWalletFresh({
          userId: resolvedUserId,
          mobile: resolvedMobile !== '—' ? resolvedMobile : undefined,
          payout: entry.payout,
          fallbackName: resolvedName
        });

        // Record passbook credit
        await passbookService.upsert({
          id: ensureUuid(),
          userId: resolvedUserId,
          user: resolvedName,
          mobile: resolvedMobile,
          role: 'user',
          amount: entry.payout,
          type: 'Credit',
          wallet: 'Wallet',
          description: `Winning payout: ${targetMarket.name} (${effectiveMode === 'open_only' ? 'Open Result' : (effectiveMode === 'close_only' ? 'Close Result' : 'Full Result')})`,
          status: 'Completed',
          date: new Date().toISOString()
        });

        // Record in transactions table for User App sync
        await transactionsService.upsert({
          id: ensureUuid(),
          userId: resolvedUserId,
          amount: entry.payout,
          type: 'DEPOSIT',
          status: 'APPROVED',
          payment_gateway: 'WINNING_PAYOUT'
        });
      }

      await Promise.all([fetchUsers(), fetchPassbook(), fetchTransactions(), fetchAutoSyncStatus()]);
      broadcastEvent('user_update', { userPayoutMap });
      broadcastEvent('passbook_update', { marketId, totalWinsDistributed });
      broadcastEvent('transaction_update', { marketId, totalWinsDistributed });
    }

    // 5. Real-time broadcast declared result
    broadcastEvent('result_declared', {
      marketId,
      marketName: targetMarket.name,
      mode: effectiveMode,
      openPana: finalOpenPana,
      openDigit,
      closePana: finalClosePana,
      closeDigit,
      jodi,
      fullResult,
      totalWinsDistributed,
      settledBetsCount,
      declaredAt: new Date().toISOString()
    });

    broadcastEvent('market_update', marketPayload);
    broadcastEvent('bid_update', { marketId, settledCount: settledBetsCount });

    let messageDesc = 'Full result';
    if (effectiveMode === 'open_only') messageDesc = 'Open session result';
    else if (effectiveMode === 'close_only') messageDesc = 'Close session result';

    const message = `${messageDesc} declared & written to Supabase: ${fullResult}. Settled ${settledBetsCount} bets with ₹${totalWinsDistributed.toLocaleString('en-IN')} winning payouts distributed!`;

    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `Result declared via direct SQL: ${fullResult}`
    }));

    return { 
      success: true, 
      message 
    };
  };

  const updateHistoryEntry = (date: string, openPana: string, closePana: string) => {
    const openDigit = calculateMatkaPanaDigit(openPana);
    const closeDigit = calculateMatkaPanaDigit(closePana);
    const jodi = `${openDigit}${closeDigit}`;

    setPanelChartWeeks(prev => {
      const copy = [...prev];
      if (copy.length > 0) {
        copy[0].days = {
          ...copy[0].days,
          fri: { date, openPana, jodi, closePana }
        };
      }
      return copy;
    });
  };

  // =========================================================================
  // 3. DEPOSIT APPROVAL / REJECTION: Direct SQL queries on 'deposits', 'transactions', 'users', & 'passbook'
  // =========================================================================
  const syncMatchingTransactionRows = useCallback(async (params: {
    id: string;
    userId?: string;
    amount?: number;
    type: 'DEPOSIT' | 'WITHDRAWAL';
    targetStatus: 'APPROVED' | 'REJECTED';
  }) => {
    try {
      await safeSupabaseUpdate('transactions', { status: params.targetStatus }, 'id', params.id);

      if (params.userId && params.userId !== '00000000-0000-0000-0000-000000000000' && params.amount !== undefined) {
        const { data: matchingTxs } = await supabase
          .from('transactions')
          .select('id, status')
          .eq('user_id', params.userId)
          .eq('amount', params.amount)
          .eq('type', params.type)
          .in('status', ['PENDING', 'pending', 'Pending']);

        if (matchingTxs && matchingTxs.length > 0) {
          for (const txRow of matchingTxs) {
            await safeSupabaseUpdate('transactions', { status: params.targetStatus }, 'id', txRow.id);
          }
        }
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] syncMatchingTransactionRows:', err?.message || err);
    }
  }, []);

  const approveDeposit = async (id: string) => {
    const request = depositRequests.find(r => r.id === id) || deposits.find(d => d.id === id);
    const targetUser = request
      ? usersRef.current.find(u => (request.userId && u.id === request.userId) || u.mobile === request.mobile)
      : undefined;
    const resolvedUserId = request?.userId || targetUser?.id;

    // 1. Direct SQL update on 'deposits' table & matching 'transactions' rows
    await depositsService.updateStatus(id, 'Approved');
    await syncMatchingTransactionRows({
      id,
      userId: resolvedUserId,
      amount: request?.amount,
      type: 'DEPOSIT',
      targetStatus: 'APPROVED'
    });

    // 2. Credit user's unified wallet_balance using live Supabase balance (guard against double-crediting non-pending)
    if (request && request.status === 'Pending') {
      await usersService.creditWalletFresh({
        userId: resolvedUserId,
        mobile: request.mobile,
        payout: request.amount,
        fallbackName: request.user
      });

      // Write direct entry to 'passbook' table
      const passbookPayload = {
        id: ensureUuid(),
        userId: resolvedUserId,
        user: targetUser?.name || request.user || 'Player',
        mobile: targetUser?.mobile || request.mobile,
        type: 'Deposit',
        amount: request.amount,
        status: 'Completed' as const,
        gateway: (request as any).paymentType || 'UPI',
        wallet: 'Wallet' as const,
        utr: request.utrNo || '',
        description: `Deposit recharge approved by admin (ID: ${id})`
      };
      await passbookService.upsert(passbookPayload);
    }

    // 3. Immediately refresh deposits, transactions, users, and passbook from Supabase
    await Promise.all([fetchDeposits(), fetchTransactions(), fetchUsers(), fetchPassbook()]);

    broadcastEvent('user_update', { mobile: request?.mobile, amount: request?.amount });
    broadcastEvent('deposit_update', { id, status: 'Approved', amount: request?.amount, mobile: request?.mobile });
    broadcastEvent('transaction_update', { id, status: 'APPROVED' });
    broadcastEvent('passbook_update', { id, type: 'Deposit', status: 'Completed' });
  };

  const rejectDeposit = async (id: string) => {
    const request = depositRequests.find(r => r.id === id) || deposits.find(d => d.id === id);
    const targetUser = request
      ? usersRef.current.find(u => (request.userId && u.id === request.userId) || u.mobile === request.mobile)
      : undefined;
    const resolvedUserId = request?.userId || targetUser?.id;

    // 1. Direct SQL update on 'deposits' & matching 'transactions' tables
    await depositsService.updateStatus(id, 'Rejected');
    await syncMatchingTransactionRows({
      id,
      userId: resolvedUserId,
      amount: request?.amount,
      type: 'DEPOSIT',
      targetStatus: 'REJECTED'
    });

    if (request && request.status === 'Pending') {
      const passbookPayload = {
        id: ensureUuid(),
        userId: resolvedUserId,
        user: targetUser?.name || request.user || 'Player',
        mobile: targetUser?.mobile || request.mobile,
        type: 'Deposit',
        amount: request.amount,
        status: 'Failed' as const,
        gateway: (request as any).paymentType || 'UPI',
        wallet: 'Wallet' as const,
        utr: request.utrNo || '',
        description: `Deposit rejected by admin (ID: ${id})`
      };
      await passbookService.upsert(passbookPayload);
    }

    await Promise.all([fetchDeposits(), fetchTransactions(), fetchPassbook()]);

    broadcastEvent('deposit_update', { id, status: 'Rejected', amount: request?.amount, mobile: request?.mobile });
    broadcastEvent('transaction_update', { id, status: 'REJECTED' });
    broadcastEvent('passbook_update', { id, type: 'Deposit', status: 'Failed' });
  };

  const deleteDeposit = async (id: string): Promise<boolean> => {
    const ok = await depositsService.delete(id);
    await supabase.from('transactions').delete().eq('id', id);
    await Promise.all([fetchDeposits(), fetchTransactions()]);
    broadcastEvent('deposit_update', { id, deleted: true });
    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `Deposit deleted directly from Supabase deposits table (ID: ${id})`
    }));
    return ok;
  };

  // =========================================================================
  // 4. WITHDRAWAL APPROVAL / REJECTION: Direct SQL queries on 'withdrawals', 'transactions', 'users', & 'passbook'
  // =========================================================================
  const approveWithdrawal = async (id: string) => {
    const request = withdrawalRequests.find(r => r.id === id) || withdrawals.find(w => w.id === id);
    const targetUser = request
      ? usersRef.current.find(u => (request.userId && u.id === request.userId) || u.mobile === request.mobile)
      : undefined;
    const resolvedUserId = request?.userId || targetUser?.id;

    // 1. Direct SQL update on 'withdrawals' & matching 'transactions' tables
    await withdrawalsService.updateStatus(id, 'Approved');
    await syncMatchingTransactionRows({
      id,
      userId: resolvedUserId,
      amount: request?.amount,
      type: 'WITHDRAWAL',
      targetStatus: 'APPROVED'
    });

    if (request && request.status === 'Pending') {
      const passbookPayload = {
        id: ensureUuid(),
        userId: resolvedUserId,
        user: targetUser?.name || request.user || 'Player',
        mobile: targetUser?.mobile || request.mobile,
        type: 'Withdrawal',
        amount: request.amount,
        status: 'Completed' as const,
        gateway: request.paymentDetails?.type || 'UPI',
        wallet: 'Wallet' as const,
        description: `Payout withdrawal approved by admin (ID: ${id})`
      };
      await passbookService.upsert(passbookPayload);
    }

    await Promise.all([fetchWithdrawals(), fetchTransactions(), fetchPassbook(), fetchUsers()]);

    broadcastEvent('withdrawal_update', { id, status: 'Approved', amount: request?.amount, mobile: request?.mobile });
    broadcastEvent('transaction_update', { id, status: 'APPROVED' });
    broadcastEvent('passbook_update', { id, type: 'Withdrawal', status: 'Completed' });
  };

  const rejectWithdrawal = async (id: string) => {
    const request = withdrawalRequests.find(r => r.id === id) || withdrawals.find(w => w.id === id);
    const targetUser = request
      ? usersRef.current.find(u => (request.userId && u.id === request.userId) || u.mobile === request.mobile)
      : undefined;
    const resolvedUserId = request?.userId || targetUser?.id;

    // 1. Direct SQL update on 'withdrawals' & matching 'transactions' tables
    await withdrawalsService.updateStatus(id, 'Rejected');
    await syncMatchingTransactionRows({
      id,
      userId: resolvedUserId,
      amount: request?.amount,
      type: 'WITHDRAWAL',
      targetStatus: 'REJECTED'
    });

    if (request && request.status === 'Pending') {
      // Refund balance using live Supabase unified wallet_balance row
      await usersService.creditWalletFresh({
        userId: resolvedUserId,
        mobile: request.mobile,
        payout: request.amount,
        fallbackName: request.user
      });

      const passbookPayload = {
        id: ensureUuid(),
        userId: resolvedUserId,
        user: targetUser?.name || request.user || 'Player',
        mobile: targetUser?.mobile || request.mobile,
        type: 'Withdrawal',
        amount: request.amount,
        status: 'Failed' as const,
        gateway: request.paymentDetails?.type || 'UPI',
        wallet: 'Wallet' as const,
        description: `Payout withdrawal rejected & refunded to wallet (ID: ${id})`
      };
      await passbookService.upsert(passbookPayload);
    }

    await Promise.all([fetchWithdrawals(), fetchTransactions(), fetchUsers(), fetchPassbook()]);

    broadcastEvent('user_update', { mobile: request?.mobile, amount: request?.amount });
    broadcastEvent('withdrawal_update', { id, status: 'Rejected', amount: request?.amount, mobile: request?.mobile });
    broadcastEvent('transaction_update', { id, status: 'REJECTED' });
    broadcastEvent('passbook_update', { id, type: 'Withdrawal', status: 'Failed' });
  };

  const deleteWithdrawal = async (id: string): Promise<boolean> => {
    const ok = await withdrawalsService.delete(id);
    await supabase.from('transactions').delete().eq('id', id);
    await Promise.all([fetchWithdrawals(), fetchTransactions()]);
    broadcastEvent('withdrawal_update', { id, deleted: true });
    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `Withdrawal deleted directly from Supabase withdrawals table (ID: ${id})`
    }));
    return ok;
  };

  // =========================================================================
  // 5. PASSBOOK CRUD: Direct SQL queries on 'passbook' table
  // =========================================================================
  const deletePassbookItem = async (id: string): Promise<boolean> => {
    const ok = await passbookService.delete(id);
    await supabase.from('transactions').delete().eq('id', id);
    await Promise.all([fetchPassbook(), fetchTransactions()]);
    broadcastEvent('passbook_update', { id, deleted: true });
    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `Passbook record deleted directly from Supabase (ID: ${id})`
    }));
    return ok;
  };

  const createPassbookEntry = async (entry: Partial<PassbookItem>): Promise<boolean> => {
    const id = ensureUuid(entry.id);
    const ok = await passbookService.upsert({ ...entry, id });
    await fetchPassbook();
    broadcastEvent('passbook_update', { ...entry, id });
    return ok;
  };

  const deleteTransaction = async (id: string): Promise<boolean> => {
    // Delete from all relevant tables for backwards compatibility
    await passbookService.delete(id);
    await depositsService.delete(id);
    await withdrawalsService.delete(id);
    await supabase.from('transactions').delete().eq('id', id);

    await Promise.all([fetchPassbook(), fetchDeposits(), fetchWithdrawals(), fetchTransactions()]);
    broadcastEvent('transaction_update', { id, deleted: true });
    return true;
  };

  // =========================================================================
  // DEPOSIT & WITHDRAWAL REQUEST SIMULATION (Direct SQL write)
  // =========================================================================
  const createDepositRequest = async (req: { user: string; mobile: string; amount: number; paymentType?: string; utrNo?: string }): Promise<boolean> => {
    const id = ensureUuid();
    const matchedUser = usersRef.current.find(u => u.mobile === req.mobile);
    const payload: Partial<Deposit> = {
      id,
      userId: matchedUser?.id,
      user: matchedUser?.name || req.user,
      mobile: req.mobile,
      role: matchedUser?.role || 'user',
      amount: req.amount,
      paymentType: (req.paymentType || 'UPI') as any,
      wallet: 'Main',
      status: 'Pending',
      date: new Date().toLocaleString('en-IN'),
      utrNo: req.utrNo || ('UTR' + Math.floor(10000000 + Math.random() * 90000000))
    };

    // Direct SQL insert into 'deposits' & 'transactions' tables
    await depositsService.upsert(payload);
    await transactionsService.upsert({
      id,
      userId: matchedUser?.id,
      amount: req.amount,
      type: 'DEPOSIT',
      status: 'PENDING',
      payment_gateway: req.paymentType || 'UPI'
    });

    await Promise.all([fetchDeposits(), fetchTransactions()]);
    broadcastEvent('deposit_update', payload);
    return true;
  };

  const createWithdrawalRequest = async (req: { user: string; mobile: string; amount: number; paymentDetails?: Withdrawal['paymentDetails'] }): Promise<boolean> => {
    const id = ensureUuid();
    let resolvedPaymentDetails: Withdrawal['paymentDetails'] | undefined = req.paymentDetails;
    const matchedUser = usersRef.current.find(u => u.mobile === req.mobile);

    // If paymentDetails not explicitly provided, look up user's saved bank/UPI details from profile
    if (!resolvedPaymentDetails || (!resolvedPaymentDetails.bankName && !resolvedPaymentDetails.accountNumber && !resolvedPaymentDetails.upiId)) {
      if (!matchedUser?.bankDetails) {
        try {
          const { data: userRow } = await supabase
            .from('users')
            .select('*')
            .eq('mobile', req.mobile)
            .maybeSingle();
          if (userRow) {
            const rawBank = typeof userRow.bank_details === 'string'
              ? (() => { try { return JSON.parse(userRow.bank_details); } catch { return {}; } })()
              : (userRow.bank_details || {});
            const bankName = rawBank.bankName || rawBank.bank_name || userRow.bank_name;
            const accountNumber = rawBank.accountNumber || rawBank.account_number || rawBank.acc_no || userRow.account_number || userRow.acc_no;
            const ifsc = rawBank.ifsc || rawBank.ifsc_code || userRow.ifsc || userRow.ifsc_code;
            const accountHolder = rawBank.accountHolder || rawBank.account_holder || rawBank.holder_name || userRow.account_holder || userRow.holder_name || userRow.name || req.user;
            const upiId = rawBank.upiId || rawBank.upi_id || userRow.upi_id || userRow.upi;

            if (bankName || accountNumber || ifsc) {
              resolvedPaymentDetails = {
                type: 'Bank',
                bankName: bankName || 'Bank Account',
                accountHolder: accountHolder || req.user,
                accountNumber: accountNumber || '',
                ifsc: ifsc || '',
                upiId
              };
            } else if (upiId) {
              resolvedPaymentDetails = {
                type: 'UPI',
                upiId
              };
            }
          }
        } catch {
          // fallback below
        }
      } else {
        const saved = matchedUser.bankDetails;
        if (saved.bankName || saved.accountNumber || saved.ifsc) {
          resolvedPaymentDetails = {
            type: 'Bank',
            bankName: saved.bankName || 'Bank Account',
            accountHolder: saved.accountHolder || matchedUser.name || req.user,
            accountNumber: saved.accountNumber || '',
            ifsc: saved.ifsc || '',
            upiId: saved.upiId
          };
        } else if (saved.upiId) {
          resolvedPaymentDetails = {
            type: 'UPI',
            upiId: saved.upiId
          };
        }
      }
    }

    if (!resolvedPaymentDetails) {
      resolvedPaymentDetails = { type: 'UPI', upiId: `${req.mobile}@paytm` };
    }

    const nowStr = new Date().toLocaleString('en-IN');
    const payload: Partial<Withdrawal> = {
      id,
      userId: matchedUser?.id,
      user: matchedUser?.name || req.user,
      mobile: req.mobile,
      role: matchedUser?.role || 'user',
      amount: req.amount,
      wallet: 'Wallet',
      status: 'Pending',
      paymentDetails: resolvedPaymentDetails,
      date: nowStr
    };

    // Direct SQL insert into 'withdrawals' & 'transactions' tables
    await withdrawalsService.upsert(payload);
    await transactionsService.upsert({
      id,
      userId: matchedUser?.id,
      amount: req.amount,
      type: 'WITHDRAWAL',
      status: 'PENDING',
      payment_gateway: resolvedPaymentDetails.type || 'UPI'
    });

    await Promise.all([fetchWithdrawals(), fetchTransactions()]);
    broadcastEvent('withdrawal_update', payload);
    return true;
  };

  // =========================================================================
  // NOTIFICATIONS MODULE: Direct SQL operations on 'notifications' table
  // =========================================================================
  const sendNotification = async (data: { title: string; message: string; target_user: string; type?: string }): Promise<boolean> => {
    const id = ensureUuid();
    const targetUser = data.target_user.trim().toUpperCase() === 'ALL' ? 'ALL' : data.target_user.trim();
    const matchedUser = targetUser !== 'ALL'
      ? users.find(u => u.mobile === targetUser || u.id === targetUser || u.name.toLowerCase() === targetUser.toLowerCase())
      : undefined;

    const notifPayload: NotificationItem = {
      id,
      title: data.title.trim(),
      message: data.message.trim(),
      target_user: targetUser,
      created_at: new Date().toISOString(),
      type: (data.type as any) || (targetUser === 'ALL' ? 'BROADCAST' : 'TARGETED'),
      status: 'SENT',
      sender: adminProfile?.name || 'Admin'
    };

    // 1. Direct SQL insert to Supabase 'notifications' table
    await notificationsService.insert({ ...notifPayload, userId: matchedUser?.id });

    // 2. Real-time broadcast to connected mobile users and admin listeners
    broadcastEvent('notification_sent', notifPayload);

    // 3. Immediately update UI state & sync
    setNotifications(prev => [notifPayload, ...prev]);
    await fetchNotifications();

    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `Notification "${notifPayload.title}" sent directly to Supabase`
    }));

    return true;
  };

  const deleteNotification = async (id: string): Promise<boolean> => {
    const ok = await notificationsService.delete(id);
    setNotifications(prev => prev.filter(n => n.id !== id));
    broadcastEvent('notification_update', { id, deleted: true });
    await fetchNotifications();
    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `Notification deleted directly from Supabase (ID: ${id})`
    }));
    return ok;
  };

  // =========================================================================
  // PASSWORD RESET REQUESTS: Direct SQL database queries
  // =========================================================================
  const approvePasswordReset = async (id: string) => {
    await passwordResetService.updateStatus(id, 'Approved');
    setPasswordResetRequests(prev => prev.map(r => r.id === id ? { ...r, status: 'Approved' } : r));
    broadcastEvent('password_reset_update', { id, status: 'Approved' });
    await fetchPasswordResetRequests();
  };

  const rejectPasswordReset = async (id: string) => {
    await passwordResetService.updateStatus(id, 'Rejected');
    setPasswordResetRequests(prev => prev.map(r => r.id === id ? { ...r, status: 'Rejected' } : r));
    broadcastEvent('password_reset_update', { id, status: 'Rejected' });
    await fetchPasswordResetRequests();
  };

  const createPasswordResetRequest = async (name: string, mobile: string): Promise<boolean> => {
    const id = ensureUuid();
    const payload = { id, name, mobile, status: 'PENDING' as const };
    await passwordResetService.upsert(payload);
    setPasswordResetRequests(prev => [
      { id, name, mobile, status: 'PENDING', requestedAt: new Date().toLocaleString('en-IN') },
      ...prev
    ]);
    broadcastEvent('password_reset_update', payload);
    await fetchPasswordResetRequests();
    return true;
  };

  // =========================================================================
  // USER MANAGEMENT ACTIONS: Direct SQL database queries on 'users' table
  // =========================================================================
  const deleteUser = async (userId: string): Promise<boolean> => {
    try {
      await usersService.delete(userId);
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] user delete note:', err?.message || err);
    }

    setUsers(prev => prev.filter(u => u.id !== userId));
    await fetchUsers();
    broadcastEvent('user_update', { id: userId, deleted: true });
    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `User removed from database (ID: ${userId})`
    }));
    return true;
  };

  const adjustUserWallet = async (
    userId: string,
    amount: number,
    isAddition: boolean,
    _reason: string
  ) => {
    const user = usersRef.current.find(u => u.id === userId);
    if (!user) return;

    const currentBal = Number(user.walletBalance) || 0;
    const optimisticBal = isAddition ? currentBal + amount : Math.max(0, currentBal - amount);

    // Direct SQL update to Supabase 'users' table (reads fresh wallet_balance first)
    const adjustRes = await usersService.adjustWalletFresh({ userId, amount, isAddition });
    const finalBalance = adjustRes.user?.walletBalance ?? optimisticBal;

    // Direct SQL transaction insertion in Supabase 'passbook' table for audit trail
    await passbookService.upsert({
      id: ensureUuid(),
      userId,
      user: user.name,
      mobile: user.mobile,
      type: isAddition ? 'Credit Adjustment' : 'Debit Adjustment',
      amount,
      wallet: 'Wallet',
      status: 'Completed',
      gateway: 'ADMIN_WALLET_ADJUSTMENT',
      description: _reason || `Admin adjusted wallet balance by ₹${amount}`
    });

    // Also write into transactions table
    await transactionsService.upsert({
      id: ensureUuid(),
      userId,
      amount,
      type: isAddition ? 'DEPOSIT' : 'WITHDRAWAL',
      status: 'APPROVED',
      payment_gateway: 'WALLET_ADJUSTMENT'
    });

    await Promise.all([fetchUsers(), fetchPassbook(), fetchTransactions()]);
    broadcastEvent('user_update', { userId, walletBalance: finalBalance });
    broadcastEvent('passbook_update', { userId, amount, isAddition });
    broadcastEvent('transaction_update', { userId, amount, isAddition });
  };

  const toggleUserStatus = async (userId: string) => {
    const user = usersRef.current.find(u => u.id === userId);
    if (!user) return;
    const newStatus = user.status === 'Active' ? 'Blocked' : 'Active';
    await usersService.updateStatus(userId, newStatus);
    await fetchUsers();
    broadcastEvent('user_update', { userId, status: newStatus });
  };

  const toggleUserRole = async (userId: string) => {
    const user = usersRef.current.find(u => u.id === userId);
    if (!user) return;
    const newRole = user.role === 'user' ? 'agent' : 'user';
    await usersService.updateRole(userId, newRole);
    await fetchUsers();
    broadcastEvent('user_update', { userId, role: newRole });
  };

  // =========================================================================
  // AGENTS MANAGEMENT ACTIONS: Direct SQL database queries on 'agents' table
  // =========================================================================
  const createAgent = async (agentData: Omit<Agent, 'id' | 'totalReferred' | 'totalTurnover'>): Promise<boolean> => {
    const id = ensureUuid();
    const newAgent: Agent = {
      ...agentData,
      id,
      totalReferred: 0,
      totalTurnover: 0
    };
    await agentsService.upsert(newAgent);
    setAgents(prev => [newAgent, ...prev]);
    broadcastEvent('agent_update', newAgent);
    await fetchAgents();
    return true;
  };

  const updateAgent = async (agent: Agent): Promise<boolean> => {
    await agentsService.upsert(agent);
    setAgents(prev => prev.map(a => a.id === agent.id ? agent : a));
    broadcastEvent('agent_update', agent);
    await fetchAgents();
    return true;
  };

  const deleteAgent = async (id: string): Promise<boolean> => {
    await agentsService.delete(id);
    setAgents(prev => prev.filter(a => a.id !== id));
    broadcastEvent('agent_update', { id, deleted: true });
    await fetchAgents();
    return true;
  };

  const toggleAgentStatus = async (id: string): Promise<boolean> => {
    const agent = agents.find(a => a.id === id);
    if (!agent) return false;
    const newStatus = agent.status === 'Active' ? 'Suspended' : 'Active';
    await agentsService.updateStatus(id, newStatus);
    setAgents(prev => prev.map(a => a.id === id ? { ...a, status: newStatus } : a));
    broadcastEvent('agent_update', { id, status: newStatus });
    return true;
  };

  const updateAdminProfile = (profile: AdminProfile) => {
    setAdminProfile(profile);
  };

  const updateSyncConfig = (config: Partial<BackendSyncConfig>) => {
    setSyncConfig(prev => ({ ...prev, ...config }));
  };

  // Manual Supabase connectivity test & refresh
  const triggerManualSync = useCallback(async () => {
    setSyncConfig(prev => ({ ...prev, connectionStatus: 'Syncing' }));
    const result = await testSupabaseConnection();
    setIsSupabaseConnected(result.connected);

    // Fetch refreshed lists from all Supabase tables
    const freshUsers = await fetchUsers();
    const freshMkts = await fetchMarkets();
    await Promise.all([
      fetchBids(freshMkts, freshUsers),
      fetchPassbook(),
      fetchDeposits(),
      fetchWithdrawals(),
      fetchTransactions(),
      fetchNotifications(),
      fetchGameRates(),
      fetchPaymentSettings(),
      fetchAutoSyncStatus()
    ]);

    setSyncConfig(prev => ({
      ...prev,
      connectionStatus: result.connected ? 'Connected' : 'Offline',
      lastSyncTimestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    }));
  }, [fetchMarkets, fetchBids, fetchUsers, fetchPassbook, fetchDeposits, fetchWithdrawals, fetchTransactions, fetchNotifications, fetchGameRates, fetchPaymentSettings, fetchAutoSyncStatus]);

  // Real-time live incoming bid simulation directly inserted into Supabase 'bids' table with broadcast
  const simulateIncomingLiveActivity = useCallback(async () => {
    const randomUser = users[Math.floor(Math.random() * users.length)];
    const activeMarkets = markets.filter(m => m.isActive);
    if (!activeMarkets.length || !randomUser) return;

    const randomMarket = activeMarkets[Math.floor(Math.random() * activeMarkets.length)];
    const sampleOptions: { type: GameType; nums: string[] }[] = [
      { type: 'Single Digit', nums: ['0', '2', '5', '7', '9'] },
      { type: 'Single Digit Bulk', nums: ['3', '8'] },
      { type: 'Jodi Digits', nums: ['14', '47', '68', '92'] },
      { type: 'Jodi Bulk', nums: ['15', '51'] },
      { type: 'Single Pana', nums: ['128', '145', '368'] },
      { type: 'Single Pana Bulk', nums: ['239', '450'] },
      { type: 'Double Pana', nums: ['223', '447'] },
      { type: 'Triple Pana', nums: ['111', '777'] },
      { type: 'Half Sangam', nums: ['123-6', '4-678'] },
      { type: 'Full Sangam', nums: ['123-678', '145-239'] },
      { type: 'SP Motor', nums: ['128', '145'] },
      { type: 'DP Motor', nums: ['223', '447'] },
      { type: 'Red Brackets', nums: ['11', '55', '88'] },
      { type: 'Group Jodi', nums: ['14', '69'] },
      { type: 'Odd Even', nums: ['ODD', 'EVEN'] }
    ];
    const picked = sampleOptions[Math.floor(Math.random() * sampleOptions.length)];
    const chosenType = picked.type;
    const betAmount = [50, 100, 200, 500][Math.floor(Math.random() * 4)];
    const num = picked.nums[Math.floor(Math.random() * picked.nums.length)];

    const bidId = ensureUuid();
    const bidPayload = bidToDbRow({
      id: bidId,
      userId: randomUser.id,
      user: randomUser.name,
      mobile: randomUser.mobile,
      marketId: randomMarket.id,
      betType: chosenType,
      number: num,
      amount: betAmount,
      status: 'Pending'
    }, randomMarket.id);

    // Direct SQL insert into Supabase 'bids' table
    const { error } = await safeSupabaseUpsert('bids', bidPayload, 'id');

    if (error) {
      console.error('[Supabase SQL Error] Failed to insert simulated bid:', error.message);
    }

    // Trigger immediate fetch refreshed list from Supabase
    await fetchBids();

    broadcastEvent('bid_placed', {
      id: bidId,
      user: randomUser.name,
      mobile: randomUser.mobile,
      market: randomMarket.name,
      marketId: randomMarket.id,
      betType: chosenType,
      number: num,
      amount: betAmount,
      status: 'Pending',
      winAmount: 0,
      placedAt: new Date().toLocaleString('en-IN')
    });

    setSyncConfig(prev => ({
      ...prev,
      lastSyncTimestamp: `Live bid written directly to Supabase bids table (${randomMarket.name})`
    }));
  }, [markets, users, fetchBids, broadcastEvent]);

  return (
    <AdminDataContext.Provider
      value={{
        isLoggedIn,
        login,
        logout,
        activeTab,
        setActiveTab,
        selectedMarketForBets,
        setSelectedMarketForBets,
        selectedMarketForChart,
        setSelectedMarketForChart,
        betAnalyticsFilters,
        setBetAnalyticsFilters,
        resetBetAnalyticsFilters,
        betsViewFilters,
        setBetsViewFilters,
        openMarketAnalytics,

        markets,
        bets,
        users,
        agents,
        passbook,
        deposits,
        withdrawals,
        depositRequests,
        withdrawalRequests,
        passwordResetRequests,
        notifications,
        adminProfile,
        panelChartWeeks,
        syncConfig,

        isSupabaseConnected,
        isFirestoreConnected: isSupabaseConnected,
        supabaseProjectUrl,
        supabaseProjectRef,
        firestoreProjectId: supabaseProjectRef,

        fetchMarkets,
        fetchBids,
        createMarket,
        updateMarket,
        toggleMarketActive,
        toggleMarketAutoSync,
        autoSyncStatus,
        fetchAutoSyncStatus,
        triggerAutoResultSync,
        deleteMarket,
        declareMarketResult,
        updateHistoryEntry,

        deletePassbookItem,
        createPassbookEntry,
        fetchPassbook,

        deleteDeposit,
        approveDeposit,
        rejectDeposit,
        createDepositRequest,
        fetchDeposits,
        fetchTransactions,

        deleteWithdrawal,
        approveWithdrawal,
        rejectWithdrawal,
        createWithdrawalRequest,
        fetchWithdrawals,

        deleteTransaction,

        sendNotification,
        deleteNotification,
        fetchNotifications,

        approvePasswordReset,
        rejectPasswordReset,
        createPasswordResetRequest,

        fetchUsers,
        deleteUser,
        adjustUserWallet,
        toggleUserStatus,
        toggleUserRole,

        createAgent,
        updateAgent,
        deleteAgent,
        toggleAgentStatus,

        updateAdminProfile,
        updateSyncConfig,
        triggerManualSync,
        simulateIncomingLiveActivity,

        // Game Rates
        gameRates,
        fetchGameRates,
        updateGameRate,
        resetGameRatesToDefaults,
        getRateMultiplier,

        // Payment Gateway Settings & Webhook Monitoring
        paymentSettings,
        isSupabasePaymentSettings,
        fetchPaymentSettings,
        updatePaymentSettings,
        webhookLogs,
        fetchWebhookLogs,
        simulateAutomatedWebhook,
        verifyAndCreditDeposit
      }}
    >
      {children}
    </AdminDataContext.Provider>
  );
};

export const useAdminData = () => {
  const context = useContext(AdminDataContext);
  if (!context) {
    throw new Error('useAdminData must be used within an AdminDataProvider');
  }
  return context;
};
