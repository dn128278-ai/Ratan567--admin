/**
 * Supabase Data Service
 * Provides direct SQL database queries and CRUD operations on 'markets', 'bids', and 'transactions' tables
 * using direct Supabase client queries without enforcing authentication checks.
 */

import { supabase } from '../supabase';
import { 
  Market, 
  Bet, 
  Deposit, 
  Withdrawal, 
  DepositRequest, 
  WithdrawalRequest, 
  GameType, 
  BetGameCategory,
  User, 
  Agent, 
  PasswordResetRequest,
  PassbookItem,
  TransactionStatus,
  NotificationItem,
  GameRate,
  GameCategory,
  DEFAULT_GAME_RATES,
  PaymentSettings
} from '../types';

/**
 * Format helper for single digit pana calculation
 */
export function calculateMatkaPanaDigit(pana: string): string {
  if (!pana || pana.length !== 3) return '0';
  const sum = pana.split('').reduce((acc, char) => acc + (parseInt(char, 10) || 0), 0);
  return (sum % 10).toString();
}

export function normalizeMarketName(name?: string): string {
  return String(name || '')
    .trim()
    .toUpperCase()
    .replace(/\bKARNATAK\b/g, 'KARNATAKA')
    .replace(/\bBAZAAR\b/g, 'BAZAR')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

export function doesBetMatchMarket(
  bet: { marketId?: string; market?: string },
  targetMarketId?: string,
  targetMarketName?: string
): boolean {
  const id = String(targetMarketId || '').trim();
  if (!id || id === 'ALL') return true;
  const bidMarketId = String(bet.marketId || '').trim().toLowerCase();
  const normId = id.toLowerCase();
  if (bidMarketId && bidMarketId === normId) return true;

  const normTargetName = normalizeMarketName(targetMarketName);
  const normBidName = normalizeMarketName(bet.market);
  if (normTargetName && normBidName && normBidName === normTargetName) return true;
  // Also handle cases where Supabase stored the market name inside market_id
  const normBidMarketIdAsName = normalizeMarketName(bet.marketId);
  if (normTargetName && normBidMarketIdAsName && normBidMarketIdAsName === normTargetName) return true;

  return false;
}

/**
 * Validates or converts ID to a valid UUID string
 */
export function ensureUuid(id?: string): string {
  if (id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return id;
  }
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000000';
}

export function extractMissingColumn(errMsg?: string): string | null {
  if (!errMsg) return null;
  const pgrstMatch = errMsg.match(/Could not find the ['"]([a-zA-Z0-9_]+)['"] column/i);
  if (pgrstMatch?.[1]) return pgrstMatch[1];
  const pgMatch = errMsg.match(/column\s+["']?([a-zA-Z0-9_]+)["']?\s+(?:of relation\s+["']?[a-zA-Z0-9_]+["']?\s+)?does not exist/i);
  if (pgMatch?.[1]) return pgMatch[1];
  return null;
}

export function isMissingTableError(err?: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('Could not find the table') ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

export async function safeSupabaseUpsert(
  table: string,
  payload: Record<string, any> | Record<string, any>[],
  onConflict = 'id'
): Promise<{ data: any; error: any }> {
  const isArray = Array.isArray(payload);
  let current: any = isArray ? payload.map(item => ({ ...item })) : { ...payload };

  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, error } = await supabase
      .from(table)
      .upsert(current, { onConflict });

    if (!error) return { data, error: null };
    if (isMissingTableError(error)) return { data: null, error };

    const missingCol = extractMissingColumn(error.message);
    if (!missingCol) return { data: null, error };

    if (isArray) {
      let stripped = false;
      current = current.map((row: Record<string, any>) => {
        if (missingCol in row) {
          stripped = true;
          const copy = { ...row };
          delete copy[missingCol];
          return copy;
        }
        return row;
      });
      if (!stripped) return { data: null, error };
    } else {
      if (!(missingCol in current)) return { data: null, error };
      delete current[missingCol];
    }
  }

  return { data: null, error: { message: `Exhausted column fallback retries on ${table}` } };
}

export async function safeSupabaseInsert(
  table: string,
  payload: Record<string, any>
): Promise<{ data: any; error: any }> {
  const current: Record<string, any> = { ...payload };

  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, error } = await supabase
      .from(table)
      .insert(current)
      .select()
      .maybeSingle();

    if (!error) return { data, error: null };
    if (isMissingTableError(error)) return { data: null, error };

    const missingCol = extractMissingColumn(error.message);
    if (!missingCol || !(missingCol in current)) return { data: null, error };
    delete current[missingCol];
  }

  return { data: null, error: { message: `Exhausted column fallback retries inserting into ${table}` } };
}

export async function safeSupabaseUpdate(
  table: string,
  payload: Record<string, any>,
  eqCol: string,
  eqVal: any
): Promise<{ data: any; error: any }> {
  const current: Record<string, any> = { ...payload };

  for (let attempt = 0; attempt < 8; attempt++) {
    if (Object.keys(current).length === 0) return { data: null, error: null };
    const { data, error } = await supabase
      .from(table)
      .update(current)
      .eq(eqCol, eqVal);

    if (!error) return { data, error: null };
    if (isMissingTableError(error)) return { data: null, error };

    const missingCol = extractMissingColumn(error.message);
    if (!missingCol || !(missingCol in current)) return { data: null, error };
    delete current[missingCol];
  }

  return { data: null, error: { message: `Exhausted column fallback retries updating ${table}` } };
}

function isNetworkFetchErrorMessage(msg?: string): boolean {
  const lower = String(msg || '').toLowerCase();
  return (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('network request failed') ||
    lower.includes('fetch failed')
  );
}

export async function fetchSupabaseTableWithRetry(
  table: string,
  options?: { orderCol?: string; ascending?: boolean; limit?: number }
): Promise<{ data: any[] | null; error: { message: string } | null }> {
  const orderCol = options?.orderCol;
  const ascending = options?.ascending ?? false;
  const maxIdx = Math.max(0, (options?.limit ?? 5000) - 1);

  const runDirectQuery = async () => {
    let query = supabase.from(table).select('*');
    if (orderCol) {
      query = query.order(orderCol, { ascending });
    }
    query = query.range(0, maxIdx);
    let res = await query;
    if (res.error && orderCol && !isNetworkFetchErrorMessage(res.error.message)) {
      res = await supabase.from(table).select('*').range(0, maxIdx);
    }
    return res;
  };

  let lastErrorMsg = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await runDirectQuery();
      if (!error) {
        return { data: data || [], error: null };
      }
      lastErrorMsg = error.message || 'Unknown Supabase error';
      if (!isNetworkFetchErrorMessage(lastErrorMsg)) {
        return { data: null, error: { message: lastErrorMsg } };
      }
    } catch (err: any) {
      lastErrorMsg = err?.message || String(err);
      if (!isNetworkFetchErrorMessage(lastErrorMsg)) {
        return { data: null, error: { message: lastErrorMsg } };
      }
    }
    if (attempt === 0) {
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }

  // Browser same-origin fallback via backend Express server when direct cross-origin fetch fails
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      const qs = orderCol
        ? `?orderCol=${encodeURIComponent(orderCol)}&ascending=${ascending ? 'true' : 'false'}`
        : '';
      const res = await fetch(`/api/v1/supabase-read/${encodeURIComponent(table)}${qs}`);
      if (res.ok) {
        const json = await res.json();
        if (json?.ok && Array.isArray(json.data)) {
          return { data: json.data, error: null };
        }
      }
    } catch {
      // ignore fallback network error
    }
  }

  return { data: null, error: { message: lastErrorMsg || `Failed to fetch ${table}` } };
}

function findUserForRow(row: any, usersList?: User[]): User | undefined {
  if (!usersList || usersList.length === 0 || !row) return undefined;
  const rawUid = row.user_id ?? row.userId ?? row.uid;
  const uid = rawUid ? String(rawUid).trim() : '';
  const mob = String(row.mobile || row.user_mobile || row.phone || '').trim();

  if (uid && uid !== '00000000-0000-0000-0000-000000000000') {
    const byIdOrUid = usersList.find(u => u.id === uid || (u.uid && u.uid === uid));
    if (byIdOrUid) return byIdOrUid;
  }
  if (mob && mob !== '—') {
    const byMobile = usersList.find(u => u.mobile === mob);
    if (byMobile) return byMobile;
  }
  return undefined;
}

/**
 * Parses both 12-hour ("10:00 AM", "03:35 PM", "12:05 AM") and
 * 24-hour ("10:00", "14:55", "21:50") time strings into minutes since midnight (0..1439).
 * Returns Number.MAX_SAFE_INTEGER for invalid/missing values so they sort last.
 */
export function parseTimeToMinutes(timeStr?: string | null): number {
  if (!timeStr || typeof timeStr !== 'string') return Number.MAX_SAFE_INTEGER;
  const trimmed = timeStr.trim();
  if (!trimmed) return Number.MAX_SAFE_INTEGER;

  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM|A\.M\.|P\.M\.)?$/i);
  if (!match) return Number.MAX_SAFE_INTEGER;

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const meridiem = match[3] ? match[3].replace(/\./g, '').toUpperCase() : null;

  if (Number.isNaN(hours) || Number.isNaN(minutes) || minutes < 0 || minutes > 59) {
    return Number.MAX_SAFE_INTEGER;
  }

  if (meridiem) {
    if (hours < 1 || hours > 12) return Number.MAX_SAFE_INTEGER;
    if (meridiem === 'AM') {
      hours = hours === 12 ? 0 : hours;
    } else if (meridiem === 'PM') {
      hours = hours === 12 ? 12 : hours + 12;
    }
  } else {
    if (hours < 0 || hours > 23) return Number.MAX_SAFE_INTEGER;
  }

  return hours * 60 + minutes;
}

/**
 * Sorts markets chronologically by openTime (ascending from morning to night),
 * using closeTime and alphabetical name as deterministic tie-breakers.
 */
export function sortMarketsByOpenTime(markets: Market[]): Market[] {
  return [...markets].sort((a, b) => {
    const openDiff = parseTimeToMinutes(a.openTime) - parseTimeToMinutes(b.openTime);
    if (openDiff !== 0) return openDiff;
    const closeDiff = parseTimeToMinutes(a.closeTime) - parseTimeToMinutes(b.closeTime);
    if (closeDiff !== 0) return closeDiff;
    return a.name.localeCompare(b.name);
  });
}

// Map database row to Market model
export function mapMarketFromRow(row: any): Market {
  const openPana = String(row.open_pana || row.openPana || '');
  const closePana = String(row.close_pana || row.closePana || '');
  const jodi = String(row.jodi || '');
  
  let lastResult = row.last_result ? String(row.last_result) : '***-**-***';
  if (!row.last_result) {
    if (openPana && closePana && jodi) {
      lastResult = `${openPana}-${jodi}-${closePana}`;
    } else if (openPana || closePana || jodi) {
      lastResult = `${openPana || '***'}-${jodi || '**'}-${closePana || '***'}`;
    }
  }

  const rawStatus = String(row.status || '').toUpperCase();
  const isClosed = rawStatus === 'CLOSED';
  const isActive = rawStatus === 'ACTIVE' || rawStatus === 'RUNNING';

  return {
    id: String(row.id),
    name: String(row.name || 'MARKET'),
    openTime: String(row.open_time || row.openTime || '10:00 AM'),
    closeTime: String(row.close_time || row.closeTime || '12:00 PM'),
    lastResult,
    openPana,
    closePana,
    jodi,
    status: isClosed ? 'CLOSED' : (isActive ? 'RUNNING' : 'SCHEDULED'),
    isActive: !isClosed,
    autoSync: row.auto_sync !== undefined ? Boolean(row.auto_sync) : true,
    daysActive: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  };
}

// Convert Market model to Supabase table row
export function marketToDbRow(market: Partial<Market>): Record<string, any> {
  const id = ensureUuid(market.id);
  const status = market.status === 'CLOSED' ? 'CLOSED' : 'ACTIVE';

  return {
    id,
    name: String(market.name || 'MARKET').trim().toUpperCase(),
    open_time: String(market.openTime || '10:00 AM'),
    close_time: String(market.closeTime || '12:00 PM'),
    status,
    open_pana: String(market.openPana || ''),
    close_pana: String(market.closePana || ''),
    jodi: String(market.jodi || ''),
    auto_sync: market.autoSync !== undefined ? Boolean(market.autoSync) : true,
    updated_at: new Date().toISOString()
  };
}

export const BET_GAME_CATEGORIES: string[] = [
  'Single Digit',
  'Single Digit Bulk',
  'Jodi Digits',
  'Jodi Bulk',
  'Single Pana',
  'Single Pana Bulk',
  'Double Pana',
  'Double Pana Bulk',
  'Triple Pana',
  'Triple Pana Bulk',
  'Half Sangam',
  'Full Sangam',
  'SP Motor',
  'DP Motor',
  'Red Brackets',
  'Group Jodi',
  'Odd Even'
];

function inferCategoryFromDigits(rawDigits?: string, isBulkContext = false): BetGameCategory | null {
  const str = String(rawDigits || '').trim();
  if (!str || str === '—') return null;

  const upper = str.toUpperCase();
  if (upper === 'ODD' || upper === 'EVEN' || upper === 'ODD/EVEN' || upper === 'ODD-EVEN') {
    return 'Odd Even';
  }

  // Sangam compound patterns: XXX-XXX or XXX-X or X-XXX
  if (/^\d{3}\s*[-/xX:\s]+\s*\d{3}$/.test(str)) {
    return 'Full Sangam';
  }
  if (/^(\d{3}\s*[-/xX:\s]+\s*\d|\d\s*[-/xX:\s]+\s*\d{3})$/.test(str)) {
    return 'Half Sangam';
  }

  // Split comma/space separated tokens for bulk or multi-number bets
  const tokens = str.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
  if (tokens.length === 0) return null;

  const sample = tokens[0];
  const hasMultiple = tokens.length > 1 || isBulkContext;

  if (/^\d{3}$/.test(sample)) {
    const allSame = tokens.every(tok => /^\d{3}$/.test(tok) && tok[0] === tok[1] && tok[1] === tok[2]);
    if (allSame) return hasMultiple ? 'Triple Pana Bulk' : 'Triple Pana';
    const anyDouble = tokens.some(tok => /^\d{3}$/.test(tok) && new Set(tok.split('')).size === 2);
    if (anyDouble) return hasMultiple ? 'Double Pana Bulk' : 'Double Pana';
    return hasMultiple ? 'Single Pana Bulk' : 'Single Pana';
  }

  if (/^\d{2}$/.test(sample)) {
    return hasMultiple ? 'Jodi Bulk' : 'Jodi Digits';
  }

  if (/^\d$/.test(sample)) {
    return hasMultiple ? 'Single Digit Bulk' : 'Single Digit';
  }

  return null;
}

/**
 * Normalize raw game type strings (e.g. 'SINGLE DIGIT', 'single_pana_bulk', 'SP_MOTOR', 'Half Sangam A')
 * and optionally digits into canonical Matka game categories without collapsing distinct games into 'Single'.
 */
export function normalizeGameCategory(rawGameType: string, rawDigits?: string): BetGameCategory {
  const cleaned = String(rawGameType || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .replace(/\((open|close|full)\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const t = cleaned.toLowerCase();
  const isBulk = /\bbulk\b/.test(t);

  // If raw game_type is empty or generic placeholder, infer from digits when possible
  if (!cleaned || t === 'bet' || t === 'bid' || t === 'game' || t === 'matka' || t === 'unknown') {
    return inferCategoryFromDigits(rawDigits, isBulk) || 'Single Digit';
  }

  // Sangam variants (check Full vs Half, plus generic 'Sangam' disambiguated by digits)
  if (t.includes('full sangam') || t === 'fs' || t.startsWith('fs ')) return 'Full Sangam';
  if (t.includes('half sangam') || t === 'hs' || t.startsWith('hs ')) return 'Half Sangam';
  if (t === 'sangam') {
    const inferred = inferCategoryFromDigits(rawDigits, false);
    if (inferred === 'Full Sangam' || inferred === 'Half Sangam') return inferred;
    return 'Half Sangam';
  }

  // Motor variants
  if (t.includes('sp motor') || t.includes('motor sp') || t.includes('s p motor') || t.includes('single pana motor') || t.includes('single panna motor')) {
    return 'SP Motor';
  }
  if (t.includes('dp motor') || t.includes('motor dp') || t.includes('d p motor') || t.includes('double pana motor') || t.includes('double panna motor')) {
    return 'DP Motor';
  }
  if (t === 'motor') {
    const inferred = inferCategoryFromDigits(rawDigits, false);
    return inferred === 'Double Pana' ? 'DP Motor' : 'SP Motor';
  }

  // Special Jodi & Odd Even variants
  if (t.includes('red bracket') || t.includes('red jodi') || t.includes('full red') || t.includes('half red') || t.includes('bracket')) {
    return 'Red Brackets';
  }
  if (t.includes('group jodi') || t.includes('jodi group') || t.includes('family jodi') || t.includes('jodi family')) return 'Group Jodi';
  if (
    t.includes('odd even') ||
    t.includes('even odd') ||
    t === 'odd/even' ||
    t === 'even/odd' ||
    t === 'oddeven' ||
    t.includes('odd and even') ||
    t === 'odd' ||
    t === 'even'
  ) {
    return 'Odd Even';
  }

  // Pana / Panna / Patti variants (including SP/DP/TP abbreviations with Open/Close/Bulk)
  if (t.includes('triple') || /\btp\b/.test(t)) {
    return isBulk ? 'Triple Pana Bulk' : 'Triple Pana';
  }
  if (t.includes('double') || /\bdp\b/.test(t)) {
    return isBulk ? 'Double Pana Bulk' : 'Double Pana';
  }
  if (t.includes('pana') || t.includes('panna') || t.includes('patti') || /\bsp\b/.test(t)) {
    if (t === 'pana' || t === 'panna' || t === 'patti' || t === 'pana bulk' || t === 'panna bulk' || t === 'bulk pana' || t === 'bulk panna') {
      const inferred = inferCategoryFromDigits(rawDigits, isBulk);
      if (inferred && inferred.includes('Pana')) return inferred;
    }
    return isBulk ? 'Single Pana Bulk' : 'Single Pana';
  }

  // Jodi
  if (t.includes('jodi') || /\bjd\b/.test(t)) {
    return isBulk ? 'Jodi Bulk' : 'Jodi Digits';
  }

  // Ambiguous bare 'single' (e.g. 'Single' or 'Single (Open)'): disambiguate if digits clearly show Pana/Jodi/Sangam/OddEven
  if (t === 'single' || t === 'single open' || t === 'single close' || t === 'single bet' || t === 'single game') {
    const inferred = inferCategoryFromDigits(rawDigits, isBulk);
    if (inferred) return inferred;
    return isBulk ? 'Single Digit Bulk' : 'Single Digit';
  }

  // Single Digit / Ank
  if (t.includes('single') || t.includes('digit') || t.includes('ank') || /\bsd\b/.test(t)) {
    return isBulk ? 'Single Digit Bulk' : 'Single Digit';
  }

  // Generic Bulk (e.g. "Bulk", "Bulk Bet", "Bulk Bets")
  if (isBulk) {
    const inferred = inferCategoryFromDigits(rawDigits, true);
    if (inferred) return inferred;
    return 'Bulk Bet';
  }

  // Fallback for any other custom named variant from Supabase: keep readable Title Case
  return cleaned
    .split(' ')
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Shared category badge colors across All Bets, Bet Analytics, and Trends
 */
export function getBetTypeBadgeClass(type: string): string {
  const cat = normalizeGameCategory(type);
  switch (cat) {
    case 'Single Digit':
    case 'Single Digit Bulk':
      return 'bg-blue-500/10 text-blue-400 border-blue-500/20';
    case 'Jodi Digits':
    case 'Jodi Bulk':
    case 'Group Jodi':
      return 'bg-purple-500/10 text-purple-400 border-purple-500/20';
    case 'Red Brackets':
      return 'bg-rose-500/10 text-rose-400 border-rose-500/20';
    case 'Single Pana':
    case 'Single Pana Bulk':
    case 'SP Motor':
      return 'bg-amber-500/10 text-amber-400 border-amber-500/20';
    case 'Double Pana':
    case 'Double Pana Bulk':
    case 'DP Motor':
      return 'bg-orange-500/10 text-orange-400 border-orange-500/20';
    case 'Triple Pana':
    case 'Triple Pana Bulk':
      return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
    case 'Half Sangam':
      return 'bg-pink-500/10 text-pink-400 border-pink-500/20';
    case 'Full Sangam':
      return 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30';
    case 'Odd Even':
      return 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20';
    default:
      return 'bg-teal-500/10 text-teal-300 border-teal-500/20';
  }
}

/**
 * Shared filter matcher used by All Bets & Bet Analytics so no bet is hidden by naming/session variations.
 */
export function doesBetMatchCategoryFilter(
  bet: { betType: string; gameCategory?: string; number?: string },
  filterValue: string
): boolean {
  if (!filterValue || filterValue === 'All') return true;
  const normCat = normalizeGameCategory(bet.gameCategory || bet.betType, bet.number);
  const normCatLower = normCat.toLowerCase();
  const rawTypeLower = String(bet.betType || '').trim().toLowerCase();
  const filterLower = filterValue.trim().toLowerCase();

  if (filterLower === 'bulk variants' || filterLower === 'bulk') {
    return normCatLower.includes('bulk') || rawTypeLower.includes('bulk');
  }

  if (normCatLower === filterLower || rawTypeLower === filterLower) return true;

  const normFilterLower = normalizeGameCategory(filterValue).toLowerCase();
  return normCatLower === normFilterLower;
}

/**
 * Format raw database game_type + optional session into a clean display label
 * while preserving exact variant details (e.g. "Half Sangam A", "Single Pana (Close)", "SP Motor", "Single Digit Bulk").
 */
export function formatDisplayGameType(rawGameType: string, explicitSession?: string, rawDigits?: string): string {
  const raw = String(rawGameType || '').trim();
  const sess = String(explicitSession || '').trim().toUpperCase();
  const baseCategory = normalizeGameCategory(raw, rawDigits);

  // Preserve explicit Open/Close suffix if present in raw or explicit session column (for session-scoped games)
  const rawLower = raw.toLowerCase();
  const hasOpenTag = /\(\s*open\s*\)|\bopen\b/i.test(rawLower);
  const hasCloseTag = /\(\s*close\s*\)|\bclose\b/i.test(rawLower);
  const isFullGame =
    baseCategory === 'Jodi Digits' ||
    baseCategory === 'Jodi Bulk' ||
    baseCategory === 'Half Sangam' ||
    baseCategory === 'Full Sangam' ||
    baseCategory === 'Red Brackets' ||
    baseCategory === 'Group Jodi';

  if (baseCategory === 'Half Sangam') {
    if (/\bhalf\s*sangam\s*a\b/i.test(raw)) return 'Half Sangam A';
    if (/\bhalf\s*sangam\s*b\b/i.test(raw)) return 'Half Sangam B';
    if (hasOpenTag) return 'Half Sangam (Open)';
    if (hasCloseTag) return 'Half Sangam (Close)';
    return 'Half Sangam';
  }

  if (!isFullGame) {
    if (hasCloseTag || sess === 'CLOSE') return `${baseCategory} (Close)`;
    if (hasOpenTag || sess === 'OPEN') return `${baseCategory} (Open)`;
  }

  return baseCategory;
}

/**
 * Determine whether a bet is evaluated against OPEN session, CLOSE session, or FULL market (Open + Close).
 */
export function resolveBetSession(betType: string, explicitSession?: string, rawDigits?: string): 'OPEN' | 'CLOSE' | 'FULL' {
  const sess = String(explicitSession || '').trim().toUpperCase();
  if (sess === 'CLOSE') return 'CLOSE';
  if (sess === 'FULL' || sess === 'JODI') return 'FULL';

  const cat = normalizeGameCategory(betType, rawDigits);
  if (
    cat === 'Jodi Digits' ||
    cat === 'Jodi Bulk' ||
    cat === 'Half Sangam' ||
    cat === 'Full Sangam' ||
    cat === 'Red Brackets' ||
    cat === 'Group Jodi'
  ) {
    return 'FULL';
  }

  const lower = String(betType || '').toLowerCase();
  if (lower.includes('close')) return 'CLOSE';
  if (sess === 'OPEN') return 'OPEN';
  return 'OPEN';
}

function extractTokenFromValue(v: any): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') {
    const oPana = v.open_pana ?? v.openPana;
    const cPana = v.close_pana ?? v.closePana;
    const oDigit = v.open_digit ?? v.openDigit ?? v.openAnk ?? v.open_ank;
    const cDigit = v.close_digit ?? v.closeDigit ?? v.closeAnk ?? v.close_ank;
    if (oPana && cPana) return `${oPana}-${cPana}`;
    if (oPana && cDigit !== undefined) return `${oPana}-${cDigit}`;
    if (oDigit !== undefined && cPana) return `${oDigit}-${cPana}`;
    const candidate = v.digits ?? v.number ?? v.digit ?? v.pana ?? v.panna ?? v.jodi ?? v.ank ?? v.value;
    if (candidate !== undefined && candidate !== null) return String(candidate).trim();
    return '';
  }
  return String(v).trim();
}

/**
 * Safely extract exact wagered digits / pana / sangam / bracket / motor / odd-even value from a Supabase bid row.
 * Never drops '0' or numeric 0.
 */
export function resolveExactBidNumber(row: any): string {
  const candidateFields = [
    row?.digits,
    row?.number,
    row?.digit,
    row?.pana,
    row?.panna,
    row?.jodi,
    row?.sangam,
    row?.ank,
    row?.bid_number,
    row?.bid_digits,
    row?.game_digits,
    row?.selected_number,
    row?.bet_number,
    row?.numbers,
    row?.selection,
    row?.value
  ];

  for (const val of candidateFields) {
    if (val === undefined || val === null) continue;
    if (Array.isArray(val)) {
      const joined = val.map(extractTokenFromValue).filter(Boolean).join(', ');
      if (joined) return joined;
      continue;
    }
    const str = String(val).trim();
    if (!str) continue;

    // If stored as JSON string (e.g., Sangam object or Bulk array)
    if ((str.startsWith('{') && str.endsWith('}')) || (str.startsWith('[') && str.endsWith(']'))) {
      try {
        const parsed = JSON.parse(str);
        if (Array.isArray(parsed)) {
          const joined = parsed.map(extractTokenFromValue).filter(Boolean).join(', ');
          if (joined) return joined;
        } else if (parsed && typeof parsed === 'object') {
          const oPana = parsed.open_pana ?? parsed.openPana;
          const cPana = parsed.close_pana ?? parsed.closePana;
          const oDigit = parsed.open_digit ?? parsed.openDigit ?? parsed.openAnk ?? parsed.open_ank;
          const cDigit = parsed.close_digit ?? parsed.closeDigit ?? parsed.closeAnk ?? parsed.close_ank;
          if (oPana && cPana) return `${oPana}-${cPana}`;
          if (oPana && cDigit !== undefined) return `${oPana}-${cDigit}`;
          if (oDigit !== undefined && cPana) return `${oDigit}-${cPana}`;
          if (Array.isArray(parsed.numbers)) {
            const joined = parsed.numbers.map(extractTokenFromValue).filter(Boolean).join(', ');
            if (joined) return joined;
          }
          if (Array.isArray(parsed.list)) {
            const joined = parsed.list.map(extractTokenFromValue).filter(Boolean).join(', ');
            if (joined) return joined;
          }
          if (parsed.digits !== undefined) return String(parsed.digits);
          if (parsed.number !== undefined) return String(parsed.number);
          if (parsed.pana !== undefined) return String(parsed.pana);
          if (parsed.panna !== undefined) return String(parsed.panna);
          if (parsed.jodi !== undefined) return String(parsed.jodi);
          if (parsed.digit !== undefined) return String(parsed.digit);
          if (parsed.ank !== undefined) return String(parsed.ank);
        }
      } catch {
        // Keep original string if not JSON
      }
    }

    return str;
  }

  // Compound columns fallback (Sangam / split Open-Close columns)
  const openPana = row?.open_pana ?? row?.openPana;
  const closePana = row?.close_pana ?? row?.closePana;
  const openDigit = row?.open_digit ?? row?.openDigit ?? row?.open_ank ?? row?.openAnk;
  const closeDigit = row?.close_digit ?? row?.closeDigit ?? row?.close_ank ?? row?.closeAnk;

  if (openPana !== undefined && openPana !== null && String(openPana).trim() &&
      closePana !== undefined && closePana !== null && String(closePana).trim()) {
    return `${String(openPana).trim()}-${String(closePana).trim()}`;
  }
  if (openPana !== undefined && openPana !== null && String(openPana).trim() &&
      closeDigit !== undefined && closeDigit !== null && String(closeDigit).trim() !== '') {
    return `${String(openPana).trim()}-${String(closeDigit).trim()}`;
  }
  if (openDigit !== undefined && openDigit !== null && String(openDigit).trim() !== '' &&
      closePana !== undefined && closePana !== null && String(closePana).trim()) {
    return `${String(openDigit).trim()}-${String(closePana).trim()}`;
  }

  return '—';
}

/**
 * Evaluate whether a placed bet wins against declared Matka results across ALL game categories.
 */
export function evaluateMatkaBetWin(params: {
  betType: string;
  session?: 'OPEN' | 'CLOSE' | 'FULL';
  number: string;
  openPana: string;
  closePana: string;
  openDigit: string;
  closeDigit: string;
  jodi: string;
}): boolean {
  const category = normalizeGameCategory(params.betType);
  const session = params.session || resolveBetSession(params.betType);
  const rawNum = String(params.number || '').trim();
  if (!rawNum || rawNum === '—') return false;

  const targetPana = session === 'CLOSE' ? params.closePana : params.openPana;
  const targetDigit = session === 'CLOSE' ? params.closeDigit : params.openDigit;

  // Split tokens for comma/space-separated multi-number tickets if applicable
  const listTokens = rawNum.split(/[\s,]+/).map(s => s.trim()).filter(Boolean);

  if (category === 'Odd Even') {
    const upper = rawNum.toUpperCase();
    const numericDigit = parseInt(targetDigit, 10);
    if (Number.isNaN(numericDigit)) return false;
    if (upper === 'ODD' || upper === 'O') return numericDigit % 2 === 1;
    if (upper === 'EVEN' || upper === 'E') return numericDigit % 2 === 0;
    return listTokens.includes(targetDigit);
  }

  if (category === 'Single Digit' || category === 'Single Digit Bulk') {
    return listTokens.includes(targetDigit);
  }

  if (category === 'Single Pana' || category === 'Single Pana Bulk' || category === 'SP Motor') {
    if (listTokens.includes(targetPana)) return true;
    // If SP Motor wager was saved as raw digit pool >= 4 unique digits (e.g. "12345")
    if (category === 'SP Motor' && /^\d{4,10}$/.test(rawNum) && targetPana.length === 3) {
      const panaDigits = targetPana.split('');
      const uniquePanaDigits = new Set(panaDigits);
      if (uniquePanaDigits.size === 3 && panaDigits.every(d => rawNum.includes(d))) {
        return true;
      }
    }
    return false;
  }

  if (category === 'Double Pana' || category === 'Double Pana Bulk' || category === 'DP Motor') {
    if (listTokens.includes(targetPana)) return true;
    // If DP Motor wager was saved as raw digit pool >= 3 digits (e.g. "1234")
    if (category === 'DP Motor' && /^\d{3,10}$/.test(rawNum) && targetPana.length === 3) {
      const panaDigits = targetPana.split('');
      const uniquePanaDigits = new Set(panaDigits);
      if (uniquePanaDigits.size === 2 && panaDigits.every(d => rawNum.includes(d))) {
        return true;
      }
    }
    return false;
  }

  if (category === 'Triple Pana' || category === 'Triple Pana Bulk') {
    return listTokens.includes(targetPana);
  }

  if (category === 'Jodi Digits' || category === 'Jodi Bulk' || category === 'Red Brackets' || category === 'Group Jodi') {
    return listTokens.includes(params.jodi);
  }

  if (category === 'Half Sangam') {
    const parts = rawNum.split(/[-/xX:\s]+/).map(s => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const [p1, p2] = parts;
      if (p1.length === 3 && p2.length === 1) {
        return p1 === params.openPana && p2 === params.closeDigit;
      }
      if (p1.length === 1 && p2.length === 3) {
        return p1 === params.openDigit && p2 === params.closePana;
      }
    }
    return false;
  }

  if (category === 'Full Sangam') {
    const parts = rawNum.split(/[-/xX:\s]+/).map(s => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      return parts[0] === params.openPana && parts[1] === params.closePana;
    }
    return false;
  }

  return listTokens.includes(targetDigit) || listTokens.includes(targetPana) || listTokens.includes(params.jodi);
}

function parseNumericAmount(rawVal: any): number {
  if (typeof rawVal === 'number') return Number.isFinite(rawVal) ? rawVal : 0;
  if (rawVal === undefined || rawVal === null) return 0;
  const cleaned = String(rawVal).replace(/[₹,\s]/g, '').trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

// Map database row to Bet/Bid model
export function mapBidFromRow(row: any, marketsList?: Market[], usersList?: User[]): Bet {
  const rowMarketId = String(row.market_id ?? row.marketId ?? '').trim();
  const rowMarketName = String(row.market_name ?? row.marketName ?? row.market ?? '').trim();
  const mkt = marketsList?.find(m =>
    (rowMarketId && m.id.trim().toLowerCase() === rowMarketId.toLowerCase()) ||
    (rowMarketName && normalizeMarketName(m.name) === normalizeMarketName(rowMarketName)) ||
    (rowMarketId && normalizeMarketName(m.name) === normalizeMarketName(rowMarketId))
  );
  const rawStatus = String(row.status || '').toUpperCase();
  const status: 'Won' | 'Lost' | 'Pending' = rawStatus === 'WON' ? 'Won' : (rawStatus === 'LOST' ? 'Lost' : 'Pending');
  const amount = parseNumericAmount(
    row.points ?? row.amount ?? row.bet_points ?? row.point ?? row.total_points ?? row.total_amount ?? row.bid_amount ?? row.betAmount ?? row.stake ?? 0
  );

  const rawGameType = String(
    row.game_type ??
    row.gameType ??
    row.bet_type ??
    row.betType ??
    row.game_name ??
    row.gameName ??
    row.play_type ??
    row.game ??
    row.mode ??
    row.type ??
    row.category ??
    ''
  ).trim();

  const exactNumber = resolveExactBidNumber(row);
  const explicitSession = row.session ?? row.bid_session ?? row.game_session ?? row.session_type;
  const displayGameType = formatDisplayGameType(rawGameType, explicitSession, exactNumber);
  const gameCategory = normalizeGameCategory(displayGameType, exactNumber);
  const session = resolveBetSession(displayGameType, explicitSession, exactNumber);

  const multiplier = getMultiplierForBet(displayGameType, DEFAULT_GAME_RATES, exactNumber);
  const winAmount = parseNumericAmount(row.win_amount ?? (status === 'Won' ? Math.round(amount * multiplier) : 0));

  const matchedUser = findUserForRow(row, usersList);
  const rawUserId = row.user_id && String(row.user_id) !== '00000000-0000-0000-0000-000000000000'
    ? String(row.user_id)
    : (row.userId ? String(row.userId) : matchedUser?.id);

  const rowMobile = String(row.mobile || row.user_mobile || row.phone || '').trim();
  const userMobile = (matchedUser?.mobile && matchedUser.mobile !== '—')
    ? matchedUser.mobile
    : (rowMobile || '—');

  const rowUserName = String(row.user_name || row.user || '').trim();
  const userName = matchedUser?.name || rowUserName || (
    rawUserId
      ? `User-${rawUserId.slice(0, 6)}`
      : (userMobile !== '—' ? `Player (${userMobile.slice(-4)})` : 'Unknown User')
  );

  return {
    id: String(row.id),
    userId: rawUserId,
    user: userName,
    mobile: userMobile,
    market: mkt?.name || rowMarketName || 'LIVE MARKET',
    marketId: String(rowMarketId || mkt?.id || ''),
    betType: displayGameType as GameType,
    gameCategory,
    session,
    number: exactNumber,
    amount,
    status,
    winAmount,
    placedAt: row.created_at ? new Date(row.created_at).toLocaleString('en-IN') : new Date().toLocaleString('en-IN'),
    createdAt: row.created_at || new Date().toISOString()
  };
}

export function enrichBetWithUsers(bet: Bet, usersList?: User[]): Bet {
  if (!usersList || usersList.length === 0) return bet;
  const matched = findUserForRow(
    { user_id: bet.userId, mobile: bet.mobile === '—' ? '' : bet.mobile },
    usersList
  );
  if (!matched) return bet;

  return {
    ...bet,
    userId: bet.userId || matched.id,
    user: matched.name || bet.user,
    mobile: matched.mobile || bet.mobile
  };
}

// Convert Bet model to Supabase 'bids' table row
export function bidToDbRow(bid: Partial<Bet>, defaultMarketId?: string): Record<string, any> {
  const id = ensureUuid(bid.id);
  const market_id = ensureUuid(bid.marketId || defaultMarketId || '55199de8-b5fd-41e3-9ecd-5698a38aecb3');
  const user_id = bid.userId && bid.userId.length > 10
    ? ensureUuid(bid.userId)
    : '00000000-0000-0000-0000-000000000000';
  
  let status = 'PENDING';
  if (bid.status === 'Won') status = 'WON';
  else if (bid.status === 'Lost') status = 'LOST';

  return {
    id,
    user_id,
    market_id,
    game_type: bid.betType || 'Single Digit',
    digits: bid.number !== undefined && bid.number !== null && String(bid.number).trim() !== '' ? String(bid.number).trim() : '0',
    points: Number(bid.amount) || 100,
    status,
    created_at: new Date().toISOString()
  };
}

// Map database row to PassbookItem
export function mapPassbookFromRow(row: any, usersList?: User[]): PassbookItem {
  const matchedUser = findUserForRow(row, usersList);
  const rowMobile = String(row.mobile || row.user_mobile || row.phone || '').trim();
  const userMobile = (matchedUser?.mobile && matchedUser.mobile !== '—')
    ? matchedUser.mobile
    : (rowMobile || '—');
  const userName = matchedUser?.name || row.user || row.user_name || (
    row.user_id && row.user_id !== '00000000-0000-0000-0000-000000000000'
      ? `User-${String(row.user_id).slice(0, 6)}`
      : (userMobile !== '—' ? `Player (${userMobile.slice(-4)})` : 'Unknown User')
  );
  const rawStatus = String(row.status || '').toUpperCase();
  const status: TransactionStatus = (rawStatus === 'APPROVED' || rawStatus === 'COMPLETED' || rawStatus === 'SUCCESS')
    ? 'Completed'
    : (rawStatus === 'REJECTED' || rawStatus === 'FAILED' ? 'Failed' : 'Pending');
  
  const rawType = String(row.type || 'Deposit');
  let type = 'Deposit';
  if (rawType.toLowerCase().includes('withdraw') || rawType.toLowerCase().includes('debit')) {
    type = 'Withdrawal';
  } else if (rawType.toLowerCase().includes('deposit') || rawType.toLowerCase().includes('credit') || rawType.toLowerCase().includes('bonus')) {
    type = 'Deposit';
  } else if (rawType.toLowerCase().includes('bet')) {
    type = 'Bet';
  } else if (rawType.toLowerCase().includes('win')) {
    type = 'Win';
  } else {
    type = rawType;
  }

  const dateFormatted = row.created_at ? new Date(row.created_at).toLocaleString('en-IN') : (row.date || new Date().toLocaleString('en-IN'));
  const amount = Number(row.amount ?? row.points ?? 0);

  return {
    id: String(row.id),
    user: userName,
    mobile: userMobile,
    role: (matchedUser?.role || row.role || 'user') as any,
    type,
    amount,
    gateway: row.gateway || row.payment_gateway || row.payment_type || 'UPI',
    wallet: row.wallet || 'Wallet',
    status,
    date: dateFormatted,
    utr: row.utr || row.utr_no || row.utrNo || '',
    description: row.description || row.remarks || '',
    userId: row.user_id ? String(row.user_id) : matchedUser?.id
  };
}

export function passbookToDbRow(item: Partial<PassbookItem>): Record<string, any> {
  const id = ensureUuid(item.id);
  const typeStr = String(item.type || '').toLowerCase().includes('withdraw') || String(item.type || '').toLowerCase().includes('debit')
    ? 'debit' 
    : 'credit';

  const desc = item.description || (
    item.orderId || item.utr
      ? `UPI Intent Deposit | ${item.orderId ? `Order: ${item.orderId}` : ''} ${item.utr ? `UTR: ${item.utr}` : ''}`.trim()
      : `Transaction ${item.type || 'Entry'}`
  );

  return {
    id,
    user_id: item.userId && item.userId.length > 10 ? ensureUuid(item.userId) : '00000000-0000-0000-0000-000000000000',
    mobile: item.mobile || '9876543210',
    type: typeStr,
    amount: Number(item.amount) || 0,
    status: (item.status === 'Completed' || item.status === 'Approved' || !item.status || String(item.status).toUpperCase() === 'SUCCESS') ? 'SUCCESS' : String(item.status).toUpperCase(),
    description: desc,
    created_at: new Date().toISOString()
  };
}

// Map database row to Deposit model
export function mapDepositFromRow(row: any, usersList?: User[]): Deposit {
  const matchedUser = findUserForRow(row, usersList);
  const rowMobile = String(row.mobile || row.user_mobile || row.phone || '').trim();
  const userMobile = (matchedUser?.mobile && matchedUser.mobile !== '—')
    ? matchedUser.mobile
    : (rowMobile || '—');
  const userName = matchedUser?.name || row.user || row.user_name || (
    row.user_id && row.user_id !== '00000000-0000-0000-0000-000000000000'
      ? `User-${String(row.user_id).slice(0, 6)}`
      : (userMobile !== '—' ? `Player (${userMobile.slice(-4)})` : 'Unknown User')
  );
  const rawStatus = String(row.status || '').toUpperCase();
  const status: TransactionStatus = (rawStatus === 'APPROVED' || rawStatus === 'COMPLETED' || rawStatus === 'SUCCESS')
    ? 'Completed'
    : (rawStatus === 'REJECTED' ? 'Rejected' : (rawStatus === 'FAILED' ? 'Failed' : 'Pending'));
  const dateFormatted = row.created_at ? new Date(row.created_at).toLocaleString('en-IN') : (row.date || new Date().toLocaleString('en-IN'));
  const amount = Number(row.amount ?? row.points ?? 0);

  const rawUtr = String(row.utr || row.utr_no || row.utrNo || '');
  let extractedOrderId: string | undefined = row.order_id || row.orderId;
  let extractedUtr = rawUtr;

  if (!extractedOrderId && rawUtr.includes('|')) {
    const parts = rawUtr.split('|').map(s => s.trim());
    if (parts[0] && (parts[0].startsWith('ORD') || parts[0].includes('-'))) {
      extractedOrderId = parts[0];
      extractedUtr = parts[1] || parts[0];
    }
  } else if (!extractedOrderId && (rawUtr.startsWith('ORD-') || rawUtr.startsWith('ORDER_') || rawUtr.startsWith('TXN_'))) {
    extractedOrderId = rawUtr;
  }

  const isAutomated = Boolean(
    extractedOrderId || 
    row.source === 'AUTOMATED_WEBHOOK' || 
    row.source === 'UPI_INTENT' || 
    (row.payment_gateway && String(row.payment_gateway).toUpperCase().includes('GATEWAY')) ||
    rawUtr.toLowerCase().includes('intent') ||
    rawUtr.toLowerCase().includes('order')
  );

  return {
    id: String(row.id),
    user: userName,
    mobile: userMobile,
    role: (matchedUser?.role || row.role || 'user') as any,
    amount,
    paymentType: (row.payment_type || row.paymentType || row.payment_gateway || 'UPI') as any,
    wallet: (row.wallet || 'Wallet') as any,
    status,
    date: dateFormatted,
    createdAtIso: row.created_at ? String(row.created_at) : undefined,
    utrNo: extractedUtr || ('UTR' + String(row.id).slice(0, 8).toUpperCase()),
    orderId: extractedOrderId || (isAutomated ? `ORD-${String(row.id).slice(0, 8).toUpperCase()}` : undefined),
    userId: row.user_id ? String(row.user_id) : matchedUser?.id,
    source: isAutomated ? 'AUTOMATED_WEBHOOK' : 'MANUAL'
  };
}

export function depositToDbRow(dep: Partial<Deposit>): Record<string, any> {
  const id = ensureUuid(dep.id);
  const utrCombined = dep.orderId && dep.utrNo && !dep.utrNo.includes(dep.orderId)
    ? `${dep.orderId} | ${dep.utrNo}`
    : (dep.utrNo || dep.orderId || '');

  return {
    id,
    user_id: dep.userId && dep.userId.length > 10 ? ensureUuid(dep.userId) : '00000000-0000-0000-0000-000000000000',
    mobile: dep.mobile || '9876543210',
    amount: Number(dep.amount) || 0,
    status: (dep.status === 'Completed' || dep.status === 'Approved') ? 'SUCCESS' : (dep.status || 'Pending').toUpperCase(),
    utr: utrCombined,
    created_at: new Date().toISOString()
  };
}

// Map database row to Withdrawal model
export function mapWithdrawalFromRow(row: any, usersList?: User[]): Withdrawal {
  const matchedUser = findUserForRow(row, usersList);
  const rowMobile = String(row.mobile || row.user_mobile || row.phone || '').trim();
  const userMobile = (matchedUser?.mobile && matchedUser.mobile !== '—')
    ? matchedUser.mobile
    : (rowMobile || '—');
  const userName = matchedUser?.name || row.user || row.user_name || (
    row.user_id && row.user_id !== '00000000-0000-0000-0000-000000000000'
      ? `User-${String(row.user_id).slice(0, 6)}`
      : (userMobile !== '—' ? `Player (${userMobile.slice(-4)})` : 'Unknown User')
  );
  const rawStatus = String(row.status || '').toUpperCase();
  const status: TransactionStatus = (rawStatus === 'APPROVED' || rawStatus === 'COMPLETED' || rawStatus === 'SUCCESS')
    ? 'Completed'
    : (rawStatus === 'REJECTED' ? 'Rejected' : (rawStatus === 'FAILED' ? 'Failed' : 'Pending'));
  const dateFormatted = row.created_at ? new Date(row.created_at).toLocaleString('en-IN') : (row.date || new Date().toLocaleString('en-IN'));
  const amount = Number(row.amount ?? row.points ?? 0);

  const parseJsonObj = (val: any): Record<string, any> => {
    if (!val) return {};
    if (typeof val === 'object') return val;
    if (typeof val === 'string' && val.trim()) {
      try {
        const parsed = JSON.parse(val);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch {
        return {};
      }
    }
    return {};
  };

  let parsedDetails: Record<string, any> = {
    ...parseJsonObj(row.bank_details),
    ...parseJsonObj(row.bankDetails),
    ...parseJsonObj(row.payment_details),
    ...parseJsonObj(row.paymentDetails),
  };

  if (parsedDetails.bank_details && typeof parsedDetails.bank_details === 'object') {
    parsedDetails = { ...parsedDetails.bank_details, ...parsedDetails };
  }
  if (parsedDetails.bankDetails && typeof parsedDetails.bankDetails === 'object') {
    parsedDetails = { ...parsedDetails.bankDetails, ...parsedDetails };
  }

  if (
    Object.keys(parsedDetails).length === 0 &&
    typeof row.payment_details === 'string' &&
    row.payment_details.trim()
  ) {
    parsedDetails = { type: 'UPI', upiId: row.payment_details.trim() };
  }

  const bankName =
    parsedDetails.bankName ||
    parsedDetails.bank_name ||
    row.bank_name ||
    row.bankName ||
    matchedUser?.bankDetails?.bankName ||
    '';
  const accountNumber =
    parsedDetails.accountNumber ||
    parsedDetails.account_number ||
    parsedDetails.acc_no ||
    parsedDetails.accountNo ||
    row.account_number ||
    row.accountNumber ||
    row.acc_no ||
    row.accountNo ||
    matchedUser?.bankDetails?.accountNumber ||
    '';
  const ifsc =
    parsedDetails.ifsc ||
    parsedDetails.ifsc_code ||
    parsedDetails.ifscCode ||
    row.ifsc ||
    row.ifsc_code ||
    row.ifscCode ||
    matchedUser?.bankDetails?.ifsc ||
    '';
  const accountHolder =
    parsedDetails.accountHolder ||
    parsedDetails.account_holder ||
    parsedDetails.holderName ||
    parsedDetails.holder_name ||
    parsedDetails.account_holder_name ||
    row.account_holder ||
    row.holder_name ||
    row.account_holder_name ||
    row.accountHolder ||
    row.holderName ||
    matchedUser?.bankDetails?.accountHolder ||
    userName;
  const upiId =
    parsedDetails.upiId ||
    parsedDetails.upi_id ||
    parsedDetails.upi ||
    row.upi_id ||
    row.upiId ||
    row.upi ||
    matchedUser?.bankDetails?.upiId ||
    '';

  const rawType = String(
    parsedDetails.type || row.payment_method || row.payment_type || row.method || ''
  ).toUpperCase();

  let paymentDetails: Withdrawal['paymentDetails'];
  if (rawType === 'BANK' || bankName || accountNumber || ifsc) {
    paymentDetails = {
      type: 'Bank',
      bankName: bankName || 'Bank Account',
      accountHolder: accountHolder || userName,
      accountNumber: accountNumber || '—',
      ifsc: ifsc || '—',
      ...(upiId ? { upiId } : {})
    };
  } else if (upiId) {
    paymentDetails = {
      type: 'UPI',
      upiId
    };
  } else {
    paymentDetails = {
      type: 'UPI',
      upiId: `${userMobile}@paytm`
    };
  }

  return {
    id: String(row.id),
    user: userName,
    mobile: userMobile,
    role: (matchedUser?.role || row.role || 'user') as any,
    amount,
    wallet: (row.wallet || 'Wallet') as any,
    status,
    date: dateFormatted,
    createdAtIso: row.created_at ? String(row.created_at) : undefined,
    userId: row.user_id ? String(row.user_id) : matchedUser?.id,
    paymentDetails
  };
}

export function withdrawalToDbRow(w: Partial<Withdrawal> & { userId?: string }): Record<string, any> {
  const id = ensureUuid(w.id);
  return {
    id,
    user_id: w.userId && w.userId.length > 10 ? ensureUuid(w.userId) : '00000000-0000-0000-0000-000000000000',
    mobile: w.mobile || '9876543210',
    amount: Number(w.amount) || 0,
    status: (w.status || 'Pending').toUpperCase(),
    bank_details: JSON.stringify(w.paymentDetails || { type: 'UPI', upiId: `${w.mobile || 'user'}@paytm` }),
    created_at: new Date().toISOString()
  };
}

// Map database row to Deposit or Withdrawal (for backward compatibility)
export function mapTransactionFromRow(row: any, usersList?: User[]): { isDeposit: boolean; deposit?: Deposit; withdrawal?: Withdrawal } {
  const rawType = String(row.type || '').toUpperCase();
  const isWithdrawal = rawType.includes('WITHDRAW') || rawType.includes('DEBIT');
  const isDeposit = !isWithdrawal;
  const rawStatus = String(row.status || '').toUpperCase();
  const status: TransactionStatus = (rawStatus === 'APPROVED' || rawStatus === 'COMPLETED' || rawStatus === 'SUCCESS')
    ? 'Completed'
    : (rawStatus === 'REJECTED' ? 'Rejected' : (rawStatus === 'FAILED' ? 'Failed' : 'Pending'));

  const matchedUser = findUserForRow(row, usersList);
  const rowMobile = String(row.mobile || row.user_mobile || row.phone || '').trim();
  const userMobile = (matchedUser?.mobile && matchedUser.mobile !== '—')
    ? matchedUser.mobile
    : (rowMobile || '—');
  const userName = matchedUser?.name || row.user || row.user_name || (
    row.user_id && row.user_id !== '00000000-0000-0000-0000-000000000000'
      ? `User-${String(row.user_id).slice(0, 6)}`
      : (userMobile !== '—' ? `Player (${userMobile.slice(-4)})` : 'Unknown User')
  );
  const dateFormatted = row.created_at ? new Date(row.created_at).toLocaleString('en-IN') : new Date().toLocaleString('en-IN');
  const amount = Number(row.amount ?? row.points ?? 0);
  const gatewayStr = String(row.payment_gateway || row.payment_type || row.gateway || 'UPI');
  const isAutomated = gatewayStr.toUpperCase().includes('INTENT') || gatewayStr.toUpperCase().includes('GATEWAY') || gatewayStr.toUpperCase().includes('WEBHOOK');

  if (isDeposit) {
    return {
      isDeposit: true,
      deposit: {
        id: String(row.id),
        user: userName,
        mobile: userMobile,
        role: (matchedUser?.role || 'user') as any,
        amount,
        paymentType: gatewayStr as any,
        wallet: 'Wallet',
        status,
        date: dateFormatted,
        createdAtIso: row.created_at ? String(row.created_at) : undefined,
        userId: row.user_id ? String(row.user_id) : matchedUser?.id,
        utrNo: row.utr || row.reference || `${rawType || 'TXN'}-${String(row.id).slice(0, 8).toUpperCase()}`,
        orderId: row.order_id || (isAutomated ? `ORD-${String(row.id).slice(0, 8).toUpperCase()}` : undefined),
        source: isAutomated ? 'AUTOMATED_WEBHOOK' : 'MANUAL'
      }
    };
  } else {
    const savedBank = matchedUser?.bankDetails;
    const paymentDetails: Withdrawal['paymentDetails'] = savedBank && (savedBank.bankName || savedBank.accountNumber || savedBank.ifsc)
      ? {
          type: 'Bank',
          bankName: savedBank.bankName || 'Bank Account',
          accountHolder: savedBank.accountHolder || userName,
          accountNumber: savedBank.accountNumber || '—',
          ifsc: savedBank.ifsc || '—',
          ...(savedBank.upiId ? { upiId: savedBank.upiId } : {})
        }
      : {
          type: 'UPI',
          upiId: savedBank?.upiId || `${userMobile}@paytm`
        };

    return {
      isDeposit: false,
      withdrawal: {
        id: String(row.id),
        user: userName,
        mobile: userMobile,
        role: (matchedUser?.role || 'user') as any,
        amount,
        wallet: 'Wallet',
        status,
        date: dateFormatted,
        createdAtIso: row.created_at ? String(row.created_at) : undefined,
        userId: row.user_id ? String(row.user_id) : matchedUser?.id,
        paymentDetails
      }
    };
  }
}

// =========================================================================
// DIRECT SQL DATABASE QUERIES SERVICE
// =========================================================================

export const marketsService = {
  async fetchAll(): Promise<Market[]> {
    try {
      const { data, error } = await fetchSupabaseTableWithRetry('markets', {
        orderCol: 'name',
        ascending: true
      });

      if (error) {
        console.warn('[Supabase SQL Notice] markets table select:', error.message);
        return [];
      }
      return sortMarketsByOpenTime((data || []).map(mapMarketFromRow));
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network failure fetching markets:', err?.message || err);
      return [];
    }
  },

  async upsert(market: Partial<Market>): Promise<boolean> {
    try {
      const payload = marketToDbRow(market);
      const { error } = await safeSupabaseUpsert('markets', payload, 'id');

      if (error) {
        console.warn('[Supabase SQL Notice] Failed to upsert market:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network failure upserting market:', err?.message || err);
      return false;
    }
  },

  async toggleActive(marketId: string, isActive: boolean): Promise<boolean> {
    try {
      const { error } = await safeSupabaseUpdate(
        'markets',
        {
          status: isActive ? 'ACTIVE' : 'CLOSED',
          updated_at: new Date().toISOString()
        },
        'id',
        marketId
      );

      if (error) {
        console.warn('[Supabase SQL Notice] Failed to toggle market:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network failure toggling market:', err?.message || err);
      return false;
    }
  },

  async delete(marketId: string): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('markets')
        .delete()
        .eq('id', marketId);

      if (error) {
        console.warn(`[Supabase SQL Notice] Failed to delete market ${marketId}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Notice] Network failure deleting market ${marketId}:`, err?.message || err);
      return false;
    }
  }
};

export const bidsService = {
  async fetchAll(marketsList?: Market[], usersList?: User[]): Promise<Bet[]> {
    try {
      const { data, error } = await fetchSupabaseTableWithRetry('bids', {
        orderCol: 'created_at',
        ascending: false
      });

      if (error) {
        console.warn('[Supabase SQL Notice] bids table select:', error.message);
        return [];
      }
      return (data || []).map((row: any) => mapBidFromRow(row, marketsList, usersList));
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network failure fetching bids:', err?.message || err);
      return [];
    }
  },

  async upsert(bid: Partial<Bet>, defaultMarketId?: string): Promise<boolean> {
    try {
      const payload = bidToDbRow(bid, defaultMarketId);
      const { error } = await safeSupabaseUpsert('bids', payload, 'id');

      if (error) {
        console.warn('[Supabase SQL Notice] Failed to upsert bid:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network failure upserting bid:', err?.message || err);
      return false;
    }
  },

  async updateOutcome(bidId: string, status: 'Won' | 'Lost'): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('bids')
        .update({
          status: status === 'Won' ? 'WON' : 'LOST'
        })
        .eq('id', bidId);

      if (error) {
        console.warn(`[Supabase SQL Notice] Failed to update bid ${bidId}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Notice] Network failure updating bid ${bidId}:`, err?.message || err);
      return false;
    }
  }
};

export const transactionsService = {
  async fetchAll(usersList?: User[]): Promise<{
    ok: boolean;
    deposits: Deposit[];
    withdrawals: Withdrawal[];
    depositRequests: DepositRequest[];
    withdrawalRequests: WithdrawalRequest[];
  }> {
    try {
      const { data, error } = await fetchSupabaseTableWithRetry('transactions', {
        orderCol: 'created_at',
        ascending: false
      });

      if (error) {
        console.warn('[Supabase SQL Notice] transactions table select:', error.message);
        return { ok: false, deposits: [], withdrawals: [], depositRequests: [], withdrawalRequests: [] };
      }

      const deposits: Deposit[] = [];
      const depositRequests: DepositRequest[] = [];
      const withdrawals: Withdrawal[] = [];
      const withdrawalRequests: WithdrawalRequest[] = [];

      (data || []).forEach((row: any) => {
        const mapped = mapTransactionFromRow(row, usersList);
        if (mapped.isDeposit && mapped.deposit) {
          deposits.push(mapped.deposit);
          depositRequests.push({
            id: mapped.deposit.id,
            user: mapped.deposit.user,
            mobile: mapped.deposit.mobile,
            role: mapped.deposit.role,
            amount: mapped.deposit.amount,
            utrNo: mapped.deposit.utrNo || '',
            requestedAt: mapped.deposit.date,
            createdAtIso: mapped.deposit.createdAtIso,
            userId: mapped.deposit.userId,
            orderId: mapped.deposit.orderId,
            source: mapped.deposit.source,
            status: (mapped.deposit.status === 'Approved' || mapped.deposit.status === 'Completed')
              ? 'Approved'
              : (mapped.deposit.status === 'Rejected' || mapped.deposit.status === 'Failed' ? 'Rejected' : 'Pending')
          });
        } else if (!mapped.isDeposit && mapped.withdrawal) {
          withdrawals.push(mapped.withdrawal);
          withdrawalRequests.push({
            id: mapped.withdrawal.id,
            user: mapped.withdrawal.user,
            mobile: mapped.withdrawal.mobile,
            role: mapped.withdrawal.role,
            amount: mapped.withdrawal.amount,
            requestedAt: mapped.withdrawal.date,
            createdAtIso: mapped.withdrawal.createdAtIso,
            userId: mapped.withdrawal.userId,
            status: (mapped.withdrawal.status === 'Approved' || mapped.withdrawal.status === 'Completed')
              ? 'Approved'
              : (mapped.withdrawal.status === 'Rejected' || mapped.withdrawal.status === 'Failed' ? 'Rejected' : 'Pending'),
            paymentDetails: mapped.withdrawal.paymentDetails
          });
        }
      });

      return { ok: true, deposits, withdrawals, depositRequests, withdrawalRequests };
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network failure fetching transactions:', err?.message || err);
      return { ok: false, deposits: [], withdrawals: [], depositRequests: [], withdrawalRequests: [] };
    }
  },

  async upsert(tx: { id?: string; userId?: string; amount: number; type: 'DEPOSIT' | 'WITHDRAWAL'; status?: string; payment_gateway?: string }): Promise<boolean> {
    try {
      const id = ensureUuid(tx.id);
      const payload = {
        id,
        user_id: tx.userId && tx.userId.length > 10 ? ensureUuid(tx.userId) : '00000000-0000-0000-0000-000000000000',
        amount: tx.amount,
        type: tx.type,
        status: (tx.status || 'PENDING').toUpperCase(),
        payment_gateway: tx.payment_gateway || 'UPI',
        created_at: new Date().toISOString()
      };

      const { error } = await safeSupabaseUpsert('transactions', payload, 'id');

      if (error) {
        console.warn('[Supabase SQL Notice] Failed to upsert transaction:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network failure upserting transaction:', err?.message || err);
      return false;
    }
  },

  async updateStatus(id: string, status: 'Approved' | 'Rejected'): Promise<boolean> {
    try {
      const { error } = await safeSupabaseUpdate(
        'transactions',
        { status: status.toUpperCase() },
        'id',
        id
      );

      if (error) {
        console.warn(`[Supabase SQL Notice] Failed to update transaction ${id}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Notice] Network failure updating transaction ${id}:`, err?.message || err);
      return false;
    }
  },

  async delete(id: string): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('transactions')
        .delete()
        .eq('id', id);

      if (error) {
        console.warn(`[Supabase SQL Notice] Failed to delete transaction ${id}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Notice] Network failure deleting transaction ${id}:`, err?.message || err);
      return false;
    }
  }
};

// =========================================================================
// PASSBOOK SERVICE (Direct queries on 'passbook' table)
// =========================================================================
export const passbookService = {
  async fetchAll(usersList?: User[]): Promise<{ ok: boolean; items: PassbookItem[] }> {
    try {
      const { data, error } = await fetchSupabaseTableWithRetry('passbook', {
        orderCol: 'created_at',
        ascending: false
      });

      if (error) {
        console.warn('[Supabase SQL Notice] passbook table select:', error.message);
        return { ok: false, items: [] };
      }
      return { ok: true, items: (data || []).map((row: any) => mapPassbookFromRow(row, usersList)) };
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure fetching passbook:', err?.message || err);
      return { ok: false, items: [] };
    }
  },

  async upsert(item: Partial<PassbookItem>): Promise<boolean> {
    try {
      const payload = passbookToDbRow(item);
      const { error } = await safeSupabaseUpsert('passbook', payload, 'id');

      if (error) {
        console.warn('[Supabase SQL Notice] passbook table upsert:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure upserting passbook item:', err?.message || err);
      return false;
    }
  },

  async delete(id: string): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('passbook')
        .delete()
        .eq('id', id);

      if (error) {
        console.warn(`[Supabase SQL Notice] passbook delete ${id}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Warning] Network failure deleting passbook ${id}:`, err?.message || err);
      return false;
    }
  }
};

// =========================================================================
// DEPOSITS SERVICE (Direct queries on 'deposits' table)
// =========================================================================
export const depositsService = {
  async fetchAll(usersList?: User[]): Promise<{ ok: boolean; deposits: Deposit[]; depositRequests: DepositRequest[] }> {
    try {
      const { data, error } = await fetchSupabaseTableWithRetry('deposits', {
        orderCol: 'created_at',
        ascending: false
      });

      if (error) {
        console.warn('[Supabase SQL Notice] deposits table select:', error.message);
        return { ok: false, deposits: [], depositRequests: [] };
      }

      const deposits: Deposit[] = (data || []).map((row: any) => mapDepositFromRow(row, usersList));
      const depositRequests: DepositRequest[] = deposits.map(dep => ({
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

      return { ok: true, deposits, depositRequests };
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure fetching deposits:', err?.message || err);
      return { ok: false, deposits: [], depositRequests: [] };
    }
  },

  async upsert(deposit: Partial<Deposit>): Promise<boolean> {
    try {
      const payload = depositToDbRow(deposit);
      const { error } = await safeSupabaseUpsert('deposits', payload, 'id');

      if (error) {
        console.warn('[Supabase SQL Notice] deposits table upsert:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure upserting deposit:', err?.message || err);
      return false;
    }
  },

  async updateStatus(id: string, status: 'Approved' | 'Rejected' | 'Completed' | 'Pending'): Promise<boolean> {
    try {
      const { error } = await safeSupabaseUpdate(
        'deposits',
        { status: status.toUpperCase() },
        'id',
        id
      );

      if (error) {
        console.warn(`[Supabase SQL Notice] deposits updateStatus ${id}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Warning] Network failure updating deposit status ${id}:`, err?.message || err);
      return false;
    }
  },

  async delete(id: string): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('deposits')
        .delete()
        .eq('id', id);

      if (error) {
        console.warn(`[Supabase SQL Notice] deposits delete ${id}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Warning] Network failure deleting deposit ${id}:`, err?.message || err);
      return false;
    }
  }
};

// =========================================================================
// WITHDRAWALS SERVICE (Direct queries on 'withdrawals' table)
// =========================================================================
export const withdrawalsService = {
  async fetchAll(usersList?: User[]): Promise<{ ok: boolean; withdrawals: Withdrawal[]; withdrawalRequests: WithdrawalRequest[] }> {
    try {
      const { data, error } = await fetchSupabaseTableWithRetry('withdrawals', {
        orderCol: 'created_at',
        ascending: false
      });

      if (error) {
        console.warn('[Supabase SQL Notice] withdrawals table select:', error.message);
        return { ok: false, withdrawals: [], withdrawalRequests: [] };
      }

      const withdrawals: Withdrawal[] = (data || []).map((row: any) => mapWithdrawalFromRow(row, usersList));
      const withdrawalRequests: WithdrawalRequest[] = withdrawals.map(w => ({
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

      return { ok: true, withdrawals, withdrawalRequests };
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure fetching withdrawals:', err?.message || err);
      return { ok: false, withdrawals: [], withdrawalRequests: [] };
    }
  },

  async upsert(withdrawal: Partial<Withdrawal>): Promise<boolean> {
    try {
      const payload = withdrawalToDbRow(withdrawal);
      const { error } = await safeSupabaseUpsert('withdrawals', payload, 'id');

      if (error) {
        console.warn('[Supabase SQL Notice] withdrawals table upsert:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure upserting withdrawal:', err?.message || err);
      return false;
    }
  },

  async updateStatus(id: string, status: 'Approved' | 'Rejected' | 'Completed' | 'Pending'): Promise<boolean> {
    try {
      const { error } = await safeSupabaseUpdate(
        'withdrawals',
        { status: status.toUpperCase() },
        'id',
        id
      );

      if (error) {
        console.warn(`[Supabase SQL Notice] withdrawals updateStatus ${id}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Warning] Network failure updating withdrawal status ${id}:`, err?.message || err);
      return false;
    }
  },

  async delete(id: string): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('withdrawals')
        .delete()
        .eq('id', id);

      if (error) {
        console.warn(`[Supabase SQL Notice] withdrawals delete ${id}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Warning] Network failure deleting withdrawal ${id}:`, err?.message || err);
      return false;
    }
  }
};

// =========================================================================
// USERS SERVICE & MAPPING
// =========================================================================

export function mapUserFromRow(row: any): User {
  let rawBank: Record<string, any> = {};
  if (row.bank_details && typeof row.bank_details === 'object') {
    rawBank = row.bank_details;
  } else if (typeof row.bank_details === 'string' && row.bank_details.trim()) {
    try {
      rawBank = JSON.parse(row.bank_details);
    } catch {
      rawBank = {};
    }
  }

  const bankName = rawBank.bankName || rawBank.bank_name || row.bank_name || row.bankName;
  const accountHolder =
    rawBank.accountHolder ||
    rawBank.account_holder ||
    rawBank.holderName ||
    rawBank.holder_name ||
    row.account_holder ||
    row.holder_name ||
    row.account_holder_name;
  const accountNumber =
    rawBank.accountNumber ||
    rawBank.account_number ||
    rawBank.acc_no ||
    row.account_number ||
    row.accountNumber ||
    row.acc_no;
  const ifsc = rawBank.ifsc || rawBank.ifsc_code || row.ifsc || row.ifsc_code;
  const upiId = rawBank.upiId || rawBank.upi_id || row.upi_id || row.upiId;

  const hasBankInfo = Boolean(bankName || accountHolder || accountNumber || ifsc || upiId);

  const resolveUnifiedWalletBalance = (r: any): number => {
    if (r?.wallet_balance !== undefined && r?.wallet_balance !== null) {
      return Number(r.wallet_balance) || 0;
    }
    if (r?.walletBalance !== undefined && r?.walletBalance !== null) {
      return Number(r.walletBalance) || 0;
    }
    return Number(r?.gaming_wallet ?? r?.main_wallet ?? r?.winning_wallet ?? 0) || 0;
  };

  return {
    id: String(row.id),
    uid: row.uid ? String(row.uid) : undefined,
    name: String(row.name || row.username || 'User'),
    mobile: String(row.mobile || row.phone || '—'),
    role: (String(row.role || 'user').toLowerCase() === 'agent' ? 'agent' : (String(row.role || '').toLowerCase() === 'admin' ? 'admin' : 'user')),
    status: (String(row.status || 'Active').toLowerCase() === 'blocked' ? 'Blocked' : 'Active'),
    walletBalance: resolveUnifiedWalletBalance(row),
    createdAt: row.created_at ? String(row.created_at).slice(0, 10) : '2026-08-12',
    email: row.email ? String(row.email) : undefined,
    agentReferredBy: row.agent_referred_by ? String(row.agent_referred_by) : undefined,
    ...(hasBankInfo
      ? {
          bankDetails: {
            bankName: bankName ? String(bankName) : undefined,
            accountHolder: accountHolder ? String(accountHolder) : undefined,
            accountNumber: accountNumber ? String(accountNumber) : undefined,
            ifsc: ifsc ? String(ifsc) : undefined,
            upiId: upiId ? String(upiId) : undefined
          }
        }
      : {})
  };
}

export function userToDbRow(user: Partial<User>): Record<string, any> {
  const id = ensureUuid(user.id);
  return {
    id,
    name: user.name || 'User',
    mobile: user.mobile || '9876543210',
    role: user.role || 'user',
    status: user.status || 'Active',
    wallet_balance: Number(user.walletBalance) || 0
  };
}

export const usersService = {
  async fetchAll(): Promise<User[]> {
    try {
      const { data, error } = await fetchSupabaseTableWithRetry('users', {
        orderCol: 'created_at',
        ascending: false
      });

      if (error) {
        console.warn('[Supabase SQL Notice] users table check:', error.message);
        return [];
      }
      return (data || []).map(mapUserFromRow);
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure fetching users:', err?.message || err);
      return [];
    }
  },

  async fetchAllSafe(): Promise<{ ok: boolean; items: User[] }> {
    try {
      const { data, error } = await fetchSupabaseTableWithRetry('users', {
        orderCol: 'created_at',
        ascending: false
      });

      if (error) {
        console.warn('[Supabase SQL Notice] users table check:', error.message);
        return { ok: false, items: [] };
      }
      return { ok: true, items: (data || []).map(mapUserFromRow) };
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure fetching users:', err?.message || err);
      return { ok: false, items: [] };
    }
  },

  async upsert(user: Partial<User>): Promise<boolean> {
    try {
      const payload = userToDbRow(user);
      const { error } = await safeSupabaseUpsert('users', payload, 'id');

      if (error) {
        console.warn('[Supabase SQL Notice] users table upsert:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure upserting user:', err?.message || err);
      return false;
    }
  },

  async updateWallet(userId: string, walletBalance: number): Promise<boolean> {
    try {
      const { error } = await safeSupabaseUpdate('users', { wallet_balance: Math.max(0, Number(walletBalance) || 0) }, 'id', userId);

      if (error) {
        console.warn('[Supabase SQL Notice] users table wallet update:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure updating user wallet:', err?.message || err);
      return false;
    }
  },

  async adjustWalletFresh(params: {
    userId: string;
    amount: number;
    isAddition: boolean;
  }): Promise<{ ok: boolean; user?: User }> {
    const delta = params.isAddition ? Math.abs(params.amount) : -Math.abs(params.amount);
    return this.creditWalletFresh({ userId: params.userId, payout: delta });
  },

  async creditWalletFresh(params: {
    userId?: string;
    mobile?: string;
    payout: number;
    fallbackName?: string;
  }): Promise<{ ok: boolean; user?: User }> {
    try {
      let row: any = null;
      if (params.userId && params.userId !== '00000000-0000-0000-0000-000000000000') {
        const { data } = await supabase.from('users').select('*').eq('id', params.userId).limit(1);
        if (data && data.length > 0) row = data[0];
        if (!row) {
          const { data: uidData } = await supabase.from('users').select('*').eq('uid', params.userId).limit(1);
          if (uidData && uidData.length > 0) row = uidData[0];
        }
      }
      if (!row && params.mobile && params.mobile !== '—') {
        const { data } = await supabase.from('users').select('*').eq('mobile', params.mobile).limit(1);
        if (data && data.length > 0) row = data[0];
      }

      if (row) {
        const currentBalance =
          row.wallet_balance !== undefined && row.wallet_balance !== null
            ? Number(row.wallet_balance) || 0
            : Number(row.gaming_wallet ?? row.main_wallet ?? row.winning_wallet ?? 0) || 0;

        const updatedBalance = Math.max(0, currentBalance + params.payout);
        const updatePayload = {
          wallet_balance: updatedBalance
        };

        const { error: updateErr } = await safeSupabaseUpdate('users', updatePayload, 'id', row.id);
        if (updateErr) {
          console.warn('[Supabase SQL Notice] users creditWalletFresh update:', updateErr.message);
          return { ok: false };
        }
        return {
          ok: true,
          user: mapUserFromRow({ ...row, ...updatePayload })
        };
      }

      if (!params.mobile || params.mobile === '—') {
        return { ok: false };
      }

      const mobile = params.mobile;
      const newId = params.userId && params.userId !== '00000000-0000-0000-0000-000000000000'
        ? ensureUuid(params.userId)
        : ensureUuid();
      const newPayload = {
        id: newId,
        name: params.fallbackName || `Player (${mobile.slice(-4)})`,
        mobile,
        role: 'user',
        status: 'Active',
        wallet_balance: Math.max(0, params.payout)
      };
      const { error: upsertErr } = await safeSupabaseUpsert('users', newPayload, 'id');
      if (upsertErr) {
        console.warn('[Supabase SQL Notice] users creditWalletFresh upsert:', upsertErr.message);
        return { ok: false };
      }
      return { ok: true, user: mapUserFromRow(newPayload) };
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure crediting user wallet fresh:', err?.message || err);
      return { ok: false };
    }
  },

  async creditWalletByMobile(
    mobile: string,
    payout: number,
    fallbackName?: string
  ): Promise<boolean> {
    const res = await this.creditWalletFresh({ mobile, payout, fallbackName });
    return res.ok;
  },

  async updateStatus(userId: string, status: 'Active' | 'Blocked'): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('users')
        .update({ status })
        .eq('id', userId);

      if (error) {
        console.warn('[Supabase SQL Notice] users table status update:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure updating user status:', err?.message || err);
      return false;
    }
  },

  async updateRole(userId: string, role: 'user' | 'agent' | 'admin'): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('users')
        .update({ role })
        .eq('id', userId);

      if (error) {
        console.warn('[Supabase SQL Notice] users table role update:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure updating user role:', err?.message || err);
      return false;
    }
  },

  async delete(userId: string): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('users')
        .delete()
        .eq('id', userId);

      if (error) {
        console.warn(`[Supabase SQL Notice] users delete ${userId}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Warning] Network failure deleting user ${userId}:`, err?.message || err);
      return false;
    }
  }
};

// =========================================================================
// AGENTS SERVICE & MAPPING
// =========================================================================

export function mapAgentFromRow(row: any): Agent {
  return {
    id: String(row.id),
    name: String(row.name || 'Agent'),
    mobile: String(row.mobile || '9876543210'),
    commissionRate: Number(row.commission_rate ?? row.commissionRate ?? 5),
    totalReferred: Number(row.total_referred ?? row.totalReferred ?? 0),
    totalTurnover: Number(row.total_turnover ?? row.totalTurnover ?? 0),
    walletBalance: Number(row.wallet_balance ?? row.walletBalance ?? 0),
    status: (String(row.status || 'Active').toLowerCase() === 'suspended' ? 'Suspended' : 'Active')
  };
}

export function agentToDbRow(agent: Partial<Agent>): Record<string, any> {
  const id = ensureUuid(agent.id);
  return {
    id,
    name: agent.name || 'Agent',
    mobile: agent.mobile || '9876543210',
    commission_rate: Number(agent.commissionRate) || 5,
    total_referred: Number(agent.totalReferred) || 0,
    total_turnover: Number(agent.totalTurnover) || 0,
    wallet_balance: Number(agent.walletBalance) || 0,
    status: agent.status || 'Active',
    updated_at: new Date().toISOString()
  };
}

export const agentsService = {
  async fetchAll(): Promise<Agent[]> {
    try {
      const { data, error } = await supabase
        .from('agents')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        console.warn('[Supabase SQL Notice] agents table check:', error.message);
        return [];
      }
      return (data || []).map(mapAgentFromRow);
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure fetching agents:', err?.message || err);
      return [];
    }
  },

  async upsert(agent: Partial<Agent>): Promise<boolean> {
    try {
      const payload = agentToDbRow(agent);
      const { error } = await supabase
        .from('agents')
        .upsert(payload, { onConflict: 'id' });

      if (error) {
        console.warn('[Supabase SQL Notice] agents table upsert:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure upserting agent:', err?.message || err);
      return false;
    }
  },

  async updateStatus(id: string, status: 'Active' | 'Suspended'): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('agents')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', id);

      if (error) {
        console.warn('[Supabase SQL Notice] agents status update:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure updating agent status:', err?.message || err);
      return false;
    }
  },

  async delete(id: string): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('agents')
        .delete()
        .eq('id', id);

      if (error) {
        console.warn(`[Supabase SQL Notice] agents delete ${id}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Warning] Network failure deleting agent ${id}:`, err?.message || err);
      return false;
    }
  }
};

// =========================================================================
// PASSWORD RESET REQUESTS SERVICE & MAPPING
// =========================================================================

export function mapPasswordResetFromRow(row: any): PasswordResetRequest {
  const rawStatus = String(row.status || 'PENDING');
  let status: 'PENDING' | 'Approved' | 'Rejected' = 'PENDING';
  if (rawStatus.toUpperCase() === 'APPROVED') status = 'Approved';
  else if (rawStatus.toUpperCase() === 'REJECTED') status = 'Rejected';

  return {
    id: String(row.id),
    name: String(row.name || row.user_name || 'User'),
    mobile: String(row.mobile || row.user_mobile || '9876543210'),
    status,
    requestedAt: row.created_at ? new Date(row.created_at).toLocaleString('en-IN') : new Date().toLocaleString('en-IN')
  };
}

export function passwordResetToDbRow(req: Partial<PasswordResetRequest>): Record<string, any> {
  const id = ensureUuid(req.id);
  return {
    id,
    name: req.name || 'User',
    mobile: req.mobile || '9876543210',
    status: (req.status || 'PENDING').toUpperCase(),
    created_at: new Date().toISOString()
  };
}

export const passwordResetService = {
  async fetchAll(): Promise<PasswordResetRequest[]> {
    try {
      const { data, error } = await supabase
        .from('password_reset_requests')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        console.warn('[Supabase SQL Notice] password_reset_requests table check:', error.message);
        return [];
      }
      return (data || []).map(mapPasswordResetFromRow);
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure fetching password resets:', err?.message || err);
      return [];
    }
  },

  async upsert(req: Partial<PasswordResetRequest>): Promise<boolean> {
    try {
      const payload = passwordResetToDbRow(req);
      const { error } = await supabase
        .from('password_reset_requests')
        .upsert(payload, { onConflict: 'id' });

      if (error) {
        console.warn('[Supabase SQL Notice] password_reset_requests upsert:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure upserting password reset:', err?.message || err);
      return false;
    }
  },

  async updateStatus(id: string, status: 'Approved' | 'Rejected'): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('password_reset_requests')
        .update({
          status: status.toUpperCase(),
          updated_at: new Date().toISOString()
        })
        .eq('id', id);

      if (error) {
        console.warn(`[Supabase SQL Notice] password reset status update ${id}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Warning] Network failure updating password reset ${id}:`, err?.message || err);
      return false;
    }
  },

  async delete(id: string): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('password_reset_requests')
        .delete()
        .eq('id', id);

      if (error) {
        console.warn(`[Supabase SQL Notice] password reset delete ${id}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Warning] Network failure deleting password reset ${id}:`, err?.message || err);
      return false;
    }
  }
};

// =========================================================================
// NOTIFICATIONS SERVICE (Direct queries on 'notifications' table)
// =========================================================================
export function mapNotificationFromRow(row: any, usersList?: User[]): NotificationItem {
  const userIdStr = row.user_id ? String(row.user_id) : '';
  const isZeroUuid = !userIdStr || userIdStr === '00000000-0000-0000-0000-000000000000';
  const matchedUser = !isZeroUuid && usersList ? usersList.find(u => u.id === userIdStr) : undefined;
  const resolvedTarget = matchedUser ? (matchedUser.mobile || matchedUser.name) : userIdStr;
  const targetUser = row.target_user
    ? String(row.target_user)
    : (row.targetUser ? String(row.targetUser) : (isZeroUuid ? 'ALL' : resolvedTarget));

  return {
    id: String(row.id),
    title: String(row.title || 'System Notification'),
    message: String(row.message || ''),
    target_user: targetUser,
    created_at: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    type: (row.type as any) || (targetUser.toUpperCase() === 'ALL' ? 'BROADCAST' : 'TARGETED'),
    status: (row.status as any) || 'SENT',
    sender: String(row.sender || 'Admin')
  };
}

export function notificationToDbRow(notif: Partial<NotificationItem> & { userId?: string }): Record<string, any> {
  const id = ensureUuid(notif.id);
  const isBroadcast = !notif.target_user || notif.target_user.toUpperCase() === 'ALL';
  const userId = notif.userId && notif.userId.length > 10
    ? ensureUuid(notif.userId)
    : (!isBroadcast && notif.target_user && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(notif.target_user)
        ? notif.target_user
        : '00000000-0000-0000-0000-000000000000');

  return {
    id,
    user_id: userId,
    title: notif.title || 'Announcement',
    message: notif.message || '',
    type: notif.type || (isBroadcast ? 'BROADCAST' : 'TARGETED'),
    created_at: notif.created_at || new Date().toISOString()
  };
}

export const notificationsService = {
  async fetchAll(usersList?: User[]): Promise<{ ok: boolean; items: NotificationItem[] }> {
    try {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        console.warn('[Supabase SQL Notice] notifications table select:', error.message);
        return { ok: false, items: [] };
      }
      return {
        ok: true,
        items: (data || [])
          .filter((row: any) => !String(row.type || '').startsWith('SYSTEM_'))
          .map((row: any) => mapNotificationFromRow(row, usersList))
      };
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure fetching notifications:', err?.message || err);
      return { ok: false, items: [] };
    }
  },

  async insert(notif: Partial<NotificationItem> & { userId?: string }): Promise<NotificationItem | null> {
    try {
      const payload = notificationToDbRow(notif);
      const { data, error } = await safeSupabaseInsert('notifications', payload);

      if (error) {
        const { error: upsertErr } = await safeSupabaseUpsert('notifications', payload, 'id');

        if (upsertErr) {
          console.warn('[Supabase SQL Notice] notifications upsert error:', upsertErr.message);
          return mapNotificationFromRow({ ...payload, target_user: notif.target_user });
        }
        return mapNotificationFromRow({ ...payload, target_user: notif.target_user });
      }
      return mapNotificationFromRow({ ...(data || payload), target_user: notif.target_user || (data as any)?.target_user });
    } catch (err: any) {
      console.warn('[Supabase SQL Warning] Network failure inserting notification:', err?.message || err);
      return null;
    }
  },

  async delete(id: string): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('notifications')
        .delete()
        .eq('id', id);

      if (error) {
        console.warn(`[Supabase SQL Notice] notifications delete ${id}:`, error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Supabase SQL Warning] Network failure deleting notification ${id}:`, err?.message || err);
      return false;
    }
  }
};

// =========================================================================
// GAME RATES SERVICE & MULTIPLIER ENGINE (Direct queries on 'game_rates' table)
// =========================================================================

export function mapGameRateFromRow(row: any): GameRate {
  const rateMultiplier = Number(row.rate_multiplier ?? row.rateMultiplier ?? 10);
  return {
    id: String(row.id),
    gameType: String(row.game_type || row.gameType || 'Single Digit'),
    gameCategory: (String(row.game_category || row.gameCategory || 'MAIN').toUpperCase()) as GameCategory,
    rateMultiplier,
    label: String(row.label || `1 ka ${rateMultiplier}`),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined
  };
}

export function gameRateToDbRow(rate: Partial<GameRate>): Record<string, any> {
  const multiplier = Number(rate.rateMultiplier) || 10;
  return {
    id: rate.id || ensureUuid(),
    game_type: rate.gameType || 'Single Digit',
    game_category: (rate.gameCategory || 'MAIN').toUpperCase(),
    rate_multiplier: multiplier,
    label: rate.label || `1 ka ${multiplier}`,
    updated_at: new Date().toISOString()
  };
}

/**
 * Calculates the exact dynamic rate multiplier for a given bet type based on Supabase game rates
 */
export function getMultiplierForBet(
  betType: string,
  rates: GameRate[] = DEFAULT_GAME_RATES,
  betNumber?: string
): number {
  const t = (betType || '').toLowerCase().trim();
  const cat = normalizeGameCategory(betType);

  // 1. Bombay Jackpot
  if (t.includes('jackpot')) {
    const found = rates.find(r => r.gameCategory === 'JACKPOT' && r.gameType.toLowerCase() === 'jackpot');
    return found ? Number(found.rateMultiplier) : 10;
  }

  // 2. Bombay Starline
  if (t.includes('starline')) {
    if (cat === 'Triple Pana' || cat === 'Triple Pana Bulk') {
      const found = rates.find(r => r.gameCategory === 'STARLINE' && r.gameType.toLowerCase().includes('triple'));
      return found ? Number(found.rateMultiplier) : 1000;
    }
    if (cat === 'Double Pana' || cat === 'Double Pana Bulk' || cat === 'DP Motor') {
      const found = rates.find(r => r.gameCategory === 'STARLINE' && r.gameType.toLowerCase().includes('double'));
      return found ? Number(found.rateMultiplier) : 320;
    }
    if (cat === 'Single Pana' || cat === 'Single Pana Bulk' || cat === 'SP Motor') {
      const found = rates.find(r => r.gameCategory === 'STARLINE' && r.gameType.toLowerCase().includes('single pana'));
      return found ? Number(found.rateMultiplier) : 160;
    }
    const found = rates.find(r => r.gameCategory === 'STARLINE' && r.gameType.toLowerCase().includes('single digit'));
    return found ? Number(found.rateMultiplier) : 10;
  }

  // 3. Main Games across all categories & bulk variants
  if (cat === 'Full Sangam') {
    const found = rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('full sangam'));
    return found ? Number(found.rateMultiplier) : 10000;
  }
  if (cat === 'Half Sangam') {
    if (t.includes('half sangam b')) {
      const found = rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('half sangam b'));
      return found ? Number(found.rateMultiplier) : 1000;
    }
    const found =
      rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('half sangam a')) ||
      rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('half sangam'));
    return found ? Number(found.rateMultiplier) : 1000;
  }
  if (cat === 'SP Motor') {
    const found =
      rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('sp motor')) ||
      rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('single pana'));
    return found ? Number(found.rateMultiplier) : 160;
  }
  if (cat === 'DP Motor') {
    const found =
      rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('dp motor')) ||
      rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('double pana'));
    return found ? Number(found.rateMultiplier) : 300;
  }
  if (cat === 'Red Brackets') {
    const found = rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('red bracket'));
    return found ? Number(found.rateMultiplier) : 100;
  }
  if (cat === 'Group Jodi') {
    const found =
      rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('group jodi')) ||
      rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('jodi'));
    return found ? Number(found.rateMultiplier) : 100;
  }
  if (cat === 'Odd Even') {
    const upperNum = String(betNumber || '').trim().toUpperCase();
    // If ticket was expanded into a single 0-9 digit row, Single Digit multiplier applies; if ODD/EVEN pool, Odd Even (1 ka 2) applies
    if (/^\d$/.test(upperNum)) {
      const singleRate = rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('single digit'));
      return singleRate ? Number(singleRate.rateMultiplier) : 10;
    }
    const found = rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('odd even'));
    return found ? Number(found.rateMultiplier) : 2;
  }
  if (cat === 'Triple Pana' || cat === 'Triple Pana Bulk') {
    const found = rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('triple pana'));
    return found ? Number(found.rateMultiplier) : 900;
  }
  if (cat === 'Double Pana' || cat === 'Double Pana Bulk') {
    const found = rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('double pana'));
    return found ? Number(found.rateMultiplier) : 300;
  }
  if (cat === 'Single Pana' || cat === 'Single Pana Bulk') {
    const found = rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('single pana'));
    return found ? Number(found.rateMultiplier) : 160;
  }
  if (cat === 'Jodi Digits' || cat === 'Jodi Bulk') {
    const found = rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('jodi'));
    return found ? Number(found.rateMultiplier) : 100;
  }
  if (cat === 'Bulk Bet') {
    const inferred = inferCategoryFromDigits(betNumber, true);
    if (inferred && inferred !== 'Bulk Bet') {
      return getMultiplierForBet(inferred, rates, betNumber);
    }
  }

  // Single Digit / Single Digit Bulk
  const found = rates.find(r => r.gameCategory === 'MAIN' && r.gameType.toLowerCase().includes('single digit'));
  return found ? Number(found.rateMultiplier) : 10;
}

export const gameRatesService = {
  async fetchAll(): Promise<GameRate[]> {
    try {
      const { data, error } = await supabase
        .from('game_rates')
        .select('*')
        .order('id', { ascending: true });

      if (!error && data && data.length > 0) {
        return data.map(mapGameRateFromRow);
      }

      // Check for persistent rates stored in Supabase system notifications table
      try {
        const { data: sysData } = await supabase
          .from('notifications')
          .select('message')
          .eq('type', 'SYSTEM_GAME_RATES')
          .order('created_at', { ascending: false })
          .limit(1);

        if (sysData && sysData.length > 0 && sysData[0].message) {
          const parsed = JSON.parse(sysData[0].message);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        }
      } catch {
        // Fallback to defaults
      }

      // Attempt to seed default rates into Supabase (game_rates if present + notifications config)
      await this.seedDefaults();
      return DEFAULT_GAME_RATES;
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network notice fetching game rates:', err?.message || err);
      return DEFAULT_GAME_RATES;
    }
  },

  async seedDefaults(): Promise<void> {
    try {
      const rows = DEFAULT_GAME_RATES.map(gameRateToDbRow);
      await safeSupabaseUpsert('game_rates', rows, 'id');
    } catch {
      // ignore if game_rates table is not provisioned
    }

    try {
      await safeSupabaseInsert('notifications', {
        id: ensureUuid(),
        user_id: '00000000-0000-0000-0000-000000000000',
        title: 'GAME_RATES_CONFIG',
        message: JSON.stringify(DEFAULT_GAME_RATES),
        type: 'SYSTEM_GAME_RATES',
        created_at: new Date().toISOString()
      });
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Failed seeding default game rates config:', err?.message || err);
    }
  },

  async updateRate(id: string, rateMultiplier: number): Promise<boolean> {
    const label = `1 ka ${rateMultiplier}`;
    let updatedInSupabase = false;

    // 1. Direct update on Supabase 'game_rates' table if available
    try {
      const { error } = await safeSupabaseUpdate(
        'game_rates',
        {
          rate_multiplier: rateMultiplier,
          label,
          updated_at: new Date().toISOString()
        },
        'id',
        id
      );

      if (!error) {
        updatedInSupabase = true;
      }
    } catch {
      // Handled below
    }

    // 2. Persist full rates array to Supabase notifications table for shared real-time sync
    try {
      const currentRates = await this.fetchAll();
      const updatedRates = currentRates.map(r => 
        r.id === id ? { ...r, rateMultiplier, label, updatedAt: new Date().toISOString() } : r
      );

      const { error: notifErr } = await safeSupabaseInsert('notifications', {
        id: ensureUuid(),
        user_id: '00000000-0000-0000-0000-000000000000',
        title: 'GAME_RATES_CONFIG',
        message: JSON.stringify(updatedRates),
        type: 'SYSTEM_GAME_RATES',
        created_at: new Date().toISOString()
      });
      if (!notifErr) {
        updatedInSupabase = true;
      }
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Notice updating game rate:', err?.message || err);
    }

    return updatedInSupabase;
  },

  async upsert(rate: Partial<GameRate>): Promise<boolean> {
    try {
      const payload = gameRateToDbRow(rate);
      const { error } = await safeSupabaseUpsert('game_rates', payload, 'id');

      if (error) {
        console.warn('[Supabase SQL Notice] Notice upserting game rate:', error.message);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn('[Supabase SQL Notice] Network notice upserting game rate:', err?.message || err);
      return false;
    }
  }
};

// =========================================================================
// PAYMENT GATEWAY SETTINGS SERVICE (Supabase 'payment_settings' table)
// =========================================================================
export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = {
  id: '1',
  merchantUpiId: 'ratan567@icici',
  merchantName: 'RATAN567 ENTERPRISES',
  webhookSecret: 'whsec_ratan567_live_secret',
  tn: 'Payment',
  isActive: true,
  updatedAt: new Date().toISOString()
};

/**
 * Generates a standardized upi://pay intent URI using the saved Transaction Note (tn),
 * properly URI-encoded and falling back to "Payment" if empty.
 */
export function buildUpiPayUri(params: {
  merchantUpiId: string;
  merchantName: string;
  tn?: string | null;
  amount?: number | string;
}): string {
  const pa = (params.merchantUpiId || '').trim();
  const pn = (params.merchantName || '').trim();
  const tn = (params.tn ?? '').trim() || 'Payment';
  let uri = `upi://pay?pa=${encodeURIComponent(pa)}&pn=${encodeURIComponent(pn)}&cu=INR&tn=${encodeURIComponent(tn)}`;
  if (params.amount !== undefined && params.amount !== null && String(params.amount).trim() !== '' && Number(params.amount) > 0) {
    uri += `&am=${encodeURIComponent(String(params.amount).trim())}`;
  }
  return uri;
}

export const paymentSettingsService = {
  async fetch(): Promise<{ settings: PaymentSettings; isSupabaseTable: boolean }> {
    let settings = { ...DEFAULT_PAYMENT_SETTINGS };
    let isSupabaseTable = false;
    let supabaseHasTn = false;

    // 1. Try reading from Supabase 'payment_settings' table
    try {
      const { data, error } = await supabase
        .from('payment_settings')
        .select('*')
        .order('id', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (!error && data) {
        isSupabaseTable = true;
        const rowTn =
          typeof data.tn === 'string' && data.tn.trim()
            ? data.tn.trim()
            : typeof data.transaction_note === 'string' && data.transaction_note.trim()
              ? data.transaction_note.trim()
              : '';
        if (rowTn) {
          supabaseHasTn = true;
        }
        settings = {
          id: String(data.id ?? 1),
          merchantUpiId: data.merchant_upi_id || data.upi_id || DEFAULT_PAYMENT_SETTINGS.merchantUpiId,
          merchantName: data.merchant_name || data.name || DEFAULT_PAYMENT_SETTINGS.merchantName,
          webhookSecret: data.webhook_secret || data.secret || DEFAULT_PAYMENT_SETTINGS.webhookSecret,
          tn: rowTn || DEFAULT_PAYMENT_SETTINGS.tn,
          isActive: data.is_active !== false,
          updatedAt: data.updated_at || new Date().toISOString()
        };
      }
    } catch {
      // table not yet created in Supabase
    }

    // 2. Fetch from server API (merges full settings if Supabase didn't exist or tn column not yet migrated)
    try {
      const res = await fetch('/api/v1/payment-settings');
      if (res.ok) {
        const json = await res.json();
        if (json.settings) {
          if (!isSupabaseTable) {
            settings = {
              ...settings,
              ...json.settings,
              tn: (json.settings.tn ?? '').trim() || DEFAULT_PAYMENT_SETTINGS.tn
            };
            if (json.isSupabaseTable) isSupabaseTable = true;
          } else if (!supabaseHasTn && typeof json.settings.tn === 'string' && json.settings.tn.trim()) {
            settings.tn = json.settings.tn.trim();
          }
        }
      }
    } catch {
      // fallback
    }

    try {
      const saved = localStorage.getItem('ratan567_payment_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (!isSupabaseTable) {
          settings = {
            ...settings,
            ...parsed,
            tn: (parsed.tn ?? '').trim() || DEFAULT_PAYMENT_SETTINGS.tn
          };
        } else if (!supabaseHasTn && typeof parsed.tn === 'string' && parsed.tn.trim()) {
          settings.tn = parsed.tn.trim();
        }
      }
    } catch {
      // ignore
    }

    settings.tn = (settings.tn ?? '').trim() || DEFAULT_PAYMENT_SETTINGS.tn;
    return { settings, isSupabaseTable };
  },

  async save(newSettings: Partial<PaymentSettings>): Promise<{ success: boolean; isSupabaseTable: boolean; error?: string }> {
    const normalizedTn = (newSettings.tn ?? '').trim() || DEFAULT_PAYMENT_SETTINGS.tn;
    const basePayload = {
      id: 1,
      merchant_upi_id: (newSettings.merchantUpiId ?? '').trim() || DEFAULT_PAYMENT_SETTINGS.merchantUpiId,
      merchant_name: (newSettings.merchantName ?? '').trim() || DEFAULT_PAYMENT_SETTINGS.merchantName,
      webhook_secret: (newSettings.webhookSecret ?? '').trim() || DEFAULT_PAYMENT_SETTINGS.webhookSecret,
      tn: normalizedTn,
      is_active: newSettings.isActive !== false,
      updated_at: new Date().toISOString()
    };

    let isSupabaseTable = false;
    let errorMsg: string | undefined;

    // 1. Direct schema-resilient save to Supabase 'payment_settings'
    try {
      const { error } = await safeSupabaseUpsert('payment_settings', basePayload, 'id');

      if (!error) {
        isSupabaseTable = true;
      } else {
        errorMsg = error.message;
        console.error('Supabase payment_settings upsert error:', error);
      }
    } catch (err: any) {
      errorMsg = err?.message;
      console.error('Supabase payment_settings upsert exception:', err);
    }

    // 2. Save to backend API
    try {
      await fetch('/api/v1/payment-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...newSettings, tn: normalizedTn, isSupabaseTable })
      });
    } catch {
      // ignore
    }

    // 3. Save to localStorage
    try {
      localStorage.setItem('ratan567_payment_settings', JSON.stringify({
        ...newSettings,
        tn: normalizedTn,
        updatedAt: basePayload.updated_at
      }));
    } catch {
      // ignore
    }

    return { success: !errorMsg || isSupabaseTable, isSupabaseTable, error: errorMsg };
  }
};

// =========================================================================
// AUTO-RESULT SYNC SERVICE (dpboss.media backend sync + per-market toggle)
// =========================================================================
export const autoSyncService = {
  async fetchStatus(): Promise<{
    marketAutoSyncMap: Record<string, boolean>;
    status: {
      isRunning: boolean;
      lastSyncAt: string | null;
      lastError: string | null;
      parsedMarketsCount: number;
      intervalSeconds: number;
      recentLogs: any[];
    };
  } | null> {
    try {
      const res = await fetch('/api/v1/auto-sync/status');
      if (res.ok) {
        const json = await res.json();
        return {
          marketAutoSyncMap: json.marketAutoSyncMap || {},
          status: {
            isRunning: Boolean(json.isRunning),
            lastSyncAt: json.lastSyncAt || null,
            lastError: json.lastError || null,
            parsedMarketsCount: Number(json.parsedMarketsCount || 0),
            intervalSeconds: Number(json.intervalSeconds || 60),
            recentLogs: Array.isArray(json.recentLogs) ? json.recentLogs : []
          }
        };
      }
    } catch {
      // ignore
    }
    return null;
  },

  async setMarketEnabled(marketId: string, enabled: boolean): Promise<Record<string, boolean> | null> {
    try {
      const res = await fetch('/api/v1/auto-sync/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marketId, enabled })
      });
      if (res.ok) {
        const json = await res.json();
        return json.marketAutoSyncMap || null;
      }
    } catch {
      // ignore
    }
    return null;
  },

  async triggerNow(): Promise<any> {
    try {
      const res = await fetch('/api/v1/auto-sync/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // ignore
    }
    return null;
  }
};


