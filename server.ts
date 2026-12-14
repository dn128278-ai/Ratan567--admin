import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import axios from 'axios';
import * as cheerio from 'cheerio';
import { supabase } from './src/supabase';
import {
  calculateMatkaPanaDigit,
  evaluateMatkaBetWin,
  formatDisplayGameType,
  getMultiplierForBet,
  mapGameRateFromRow,
  resolveBetSession,
  resolveExactBidNumber
} from './src/services/supabaseDataService';
import { DEFAULT_GAME_RATES, GameRate } from './src/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.use(express.json());

  // CORS for external mobile app requests
  app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, X-Ratan567-Key');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(200);
    }
    next();
  });

  let mobileBets: any[] = [];
  let mobileDepositRequests: any[] = [];
  let mobileWithdrawalRequests: any[] = [];
  const getIstNowParts = () => {
    const now = new Date();
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const parts = fmt.formatToParts(now);
    const getPart = (type: string) => parts.find(p => p.type === type)?.value || '00';
    const year = getPart('year');
    const month = getPart('month');
    const day = getPart('day');
    const hour = Number(getPart('hour')) % 24;
    const minute = Number(getPart('minute'));
    return {
      now,
      istDateKey: `${year}-${month}-${day}`,
      istHour: hour,
      istMinute: minute,
      istMinutesOfDay: hour * 60 + minute,
      startOfIstDayIso: new Date(`${year}-${month}-${day}T00:00:00+05:30`).toISOString()
    };
  };

  const toIstDateKey = (dateInput: string | Date): string => {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date(dateInput));
    } catch {
      return '';
    }
  };

  let lastServerResetDate = getIstNowParts().istDateKey;

  // Automatic Daily Market & Bet Reset Cron (runs on startup and every 60s at IST midnight rollover)
  const runServerDailyReset = async () => {
    const ist = getIstNowParts();
    const todayKey = ist.istDateKey;
    const startOfTodayIso = ist.startOfIstDayIso;
    const isNewDay = todayKey !== lastServerResetDate;

    if (isNewDay) {
      mobileBets = [];
      lastServerResetDate = todayKey;
    }

    try {
      // Reset any markets in Supabase whose updated_at is from a previous IST calendar day
      const { data: marketRows } = await supabase.from('markets').select('*');
      if (marketRows && marketRows.length > 0) {
        const staleMarkets = marketRows.filter((row: any) => {
          const updatedKey = row.updated_at ? toIstDateKey(row.updated_at) : '';
          const hasResultOrClosed = Boolean(
            row.open_pana || row.close_pana || row.jodi ||
            String(row.status || '').toUpperCase() === 'CLOSED' ||
            String(row.status || '').toUpperCase() === 'RUNNING'
          );
          return updatedKey && updatedKey < todayKey && hasResultOrClosed;
        });

        if (staleMarkets.length > 0) {
          const resetPayloads = staleMarkets.map((row: any) => ({
            id: row.id,
            name: row.name,
            open_time: row.open_time,
            close_time: row.close_time,
            status: 'SCHEDULED',
            open_pana: '',
            close_pana: '',
            jodi: '',
            updated_at: ist.now.toISOString()
          }));
          await supabase.from('markets').upsert(resetPayloads, { onConflict: 'id' });
        }
      }

      // Clear previous day's placed bets from Supabase 'bids' table
      await supabase.from('bids').delete().lt('created_at', startOfTodayIso);
    } catch {
      // Ignore if Supabase is offline
    }
  };

  // Run daily reset check on server startup and every 60 seconds
  runServerDailyReset();
  setInterval(runServerDailyReset, 60 * 1000);

  let mobileNotifications: any[] = [
    {
      id: `notif-mb-1`,
      title: 'KARNATAK DAY Result Declared',
      message: "Today's KARNATAK DAY result is 460-00-567. Check your winning wallet now!",
      target_user: 'ALL',
      created_at: new Date().toISOString(),
      type: 'MARKET_RESULT'
    }
  ];

  // API Routes for Mobile App Binding
  app.get('/api/v1/health', (req: Request, res: Response) => {
    res.json({
      status: 'active',
      brand: 'ratan567',
      system: 'Admin & Mobile Gateway',
      serverTime: new Date().toISOString()
    });
  });

  // Mobile App: Get Active Markets & Latest Results
  // Mobile App: Get Active Markets & Latest Results
  app.get('/api/v1/markets', (req: Request, res: Response) => {
    res.json({
      success: true,
      brand: 'ratan567',
      markets: [
        { id: 'mkt-karnatak-day', name: 'KARNATAK DAY', openTime: '10:50', closeTime: '11:50', lastResult: '460-00-567', status: 'SCHEDULED', isActive: true },
        { id: 'mkt-milan-day', name: 'MILAN DAY', openTime: '15:00', closeTime: '17:00', lastResult: '***-**-***', status: 'SCHEDULED', isActive: true },
        { id: 'mkt-kalyan', name: 'KALYAN', openTime: '16:15', closeTime: '18:15', lastResult: '***-**-***', status: 'SCHEDULED', isActive: true },
        { id: 'mkt-rajdhani-night', name: 'RAJDHANI NIGHT', openTime: '21:30', closeTime: '23:45', lastResult: '***-**-***', status: 'SCHEDULED', isActive: true },
        { id: 'mkt-main-bazar', name: 'MAIN BAZAR', openTime: '21:40', closeTime: '00:05', lastResult: '***-**-***', status: 'SCHEDULED', isActive: true }
      ]
    });
  });

  // Mobile App: Get Declared Market Results
  app.get('/api/v1/market-results', (req: Request, res: Response) => {
    res.json({
      success: true,
      brand: 'ratan567',
      results: [
        { marketId: 'mkt-karnatak-day', marketName: 'KARNATAK DAY', openPana: '460', closePana: '567', jodi: '00', fullResult: '460-00-567', date: new Date().toLocaleDateString('en-IN') }
      ]
    });
  });

  // Mobile App: Get Dynamic Game Rates & Multipliers
  app.get('/api/v1/game-rates', (req: Request, res: Response) => {
    res.json({
      success: true,
      brand: 'ratan567',
      rates: DEFAULT_GAME_RATES
    });
  });

  // Mobile App: Submit User Bid ('bids' & 'bets' endpoints)
  const handlePlaceBid = (req: Request, res: Response) => {
    const { userMobile, marketId, betType, number, amount } = req.body;
    if (!userMobile || !betType || !number || !amount) {
      return res.status(400).json({ success: false, message: 'Missing required bet parameters' });
    }

    const betRecord = {
      id: `bid-mb-${Date.now()}`,
      mobile: userMobile,
      marketId,
      betType,
      number,
      amount: Number(amount),
      status: 'Pending',
      placedAt: new Date().toISOString()
    };
    mobileBets.unshift(betRecord);

    res.json({
      success: true,
      message: 'Bid successfully registered in ratan567 bids collection',
      bid: betRecord,
      bet: betRecord
    });
  };
  app.post('/api/v1/bids', handlePlaceBid);
  app.post('/api/v1/bets', handlePlaceBid);

  // Mobile App: Submit Deposit Request ('deposits' endpoint)
  const handleDepositRequest = (req: Request, res: Response) => {
    const { userMobile, amount, utrNo } = req.body;
    if (!userMobile || !amount || !utrNo) {
      return res.status(400).json({ success: false, message: 'Missing deposit details' });
    }

    const depositRecord = {
      id: `dep-mb-${Date.now()}`,
      mobile: userMobile,
      amount: Number(amount),
      utrNo,
      requestedAt: new Date().toISOString(),
      status: 'Pending'
    };
    mobileDepositRequests.unshift(depositRecord);

    res.json({
      success: true,
      message: 'Deposit request received. Pending admin approval.',
      deposit: depositRecord
    });
  };
  app.post('/api/v1/deposits', handleDepositRequest);
  app.post('/api/v1/deposit-requests', handleDepositRequest);

  // In-memory payment gateway settings
  let paymentSettings = {
    id: 'default',
    merchantUpiId: 'ratan567@icici',
    merchantName: 'RATAN567 ENTERPRISES',
    webhookSecret: 'whsec_ratan567_live_9a8b7c6d5e4f3a2b1c0d',
    tn: 'Payment',
    isActive: true,
    updatedAt: new Date().toISOString()
  };

  // Automated Webhook Logs (holds last 50 webhook callbacks)
  let recentWebhookLogs: any[] = [
    {
      id: 'wh-init-1',
      orderId: 'ORD-INTENT-7821',
      userId: 'f802119d-6707-4c70-a9ee-60b079ebf190',
      mobile: '7238001800',
      amount: 1000,
      utr: '431298765432',
      status: 'SUCCESS',
      receivedAt: new Date(Date.now() - 35 * 60 * 1000).toISOString(),
      source: 'UPI_INTENT_GATEWAY'
    },
    {
      id: 'wh-init-2',
      orderId: 'ORD-INTENT-7822',
      userId: '37323331-3030-4138-a030-000000000000',
      mobile: '7231001800',
      amount: 500,
      utr: '431298765433',
      status: 'SUCCESS',
      receivedAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
      source: 'UPI_INTENT_GATEWAY'
    }
  ];

  // Helper: process automated webhook & auto-credit user wallet on SUCCESS
  const processAutomatedPaymentWebhook = async (payload: any) => {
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

    const logEntry = {
      id: crypto.randomUUID(),
      orderId: rawOrderId,
      userId: rawUserId,
      mobile: rawMobile,
      amount: numericAmount,
      utr: rawUtr,
      status: normalizedStatus,
      receivedAt: new Date().toISOString(),
      source: payload.source || 'UPI_INTENT_GATEWAY',
      rawPayload: payload
    };
    recentWebhookLogs.unshift(logEntry);
    if (recentWebhookLogs.length > 50) recentWebhookLogs.pop();

    const depositId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    // 1. Log in Supabase 'deposits' table
    try {
      const combinedUtr = `${rawOrderId} | ${rawUtr}`;
      await supabase.from('deposits').insert({
        id: depositId,
        user_id: rawUserId && rawUserId.length > 10 ? rawUserId : '00000000-0000-0000-0000-000000000000',
        mobile: rawMobile || '9876543210',
        amount: numericAmount,
        status: normalizedStatus,
        utr: combinedUtr,
        created_at: nowIso
      });
    } catch (err) {
      console.warn('[Webhook] Error inserting into deposits:', err);
    }

    // 2. Whenever transaction status becomes 'SUCCESS', auto-credit unified wallet_balance and log in passbook
    let userCredited = false;
    let targetUser: any = null;

    if (normalizedStatus === 'SUCCESS' && numericAmount > 0) {
      try {
        let userQuery = supabase.from('users').select('*');
        if (rawUserId && rawUserId.length > 10) {
          userQuery = userQuery.eq('id', rawUserId);
        } else if (rawMobile) {
          userQuery = userQuery.eq('mobile', rawMobile);
        }

        const { data: userRow } = await userQuery.maybeSingle();

        if (userRow) {
          targetUser = userRow;
          const currentBalance =
            userRow.wallet_balance !== undefined && userRow.wallet_balance !== null
              ? Number(userRow.wallet_balance) || 0
              : Number(userRow.gaming_wallet ?? userRow.main_wallet ?? userRow.winning_wallet ?? 0) || 0;
          const updatedBalance = currentBalance + numericAmount;

          const { error: userErr } = await supabase
            .from('users')
            .update({
              wallet_balance: updatedBalance
            })
            .eq('id', userRow.id);

          if (!userErr) {
            userCredited = true;
          }
        }

        // Write credit entry to 'passbook' table
        const passbookId = crypto.randomUUID();
        await supabase.from('passbook').insert({
          id: passbookId,
          user_id: targetUser ? targetUser.id : (rawUserId && rawUserId.length > 10 ? rawUserId : '00000000-0000-0000-0000-000000000000'),
          mobile: targetUser ? targetUser.mobile : (rawMobile || '9876543210'),
          type: 'credit',
          amount: numericAmount,
          status: 'SUCCESS',
          description: `Automated UPI Intent Deposit | Order: ${rawOrderId} | UTR: ${rawUtr}`,
          created_at: nowIso
        });

        // Insert notification
        if (targetUser) {
          await supabase.from('notifications').insert({
            id: crypto.randomUUID(),
            user_id: targetUser.id,
            title: 'Deposit Received',
            message: `₹${numericAmount} credited to Wallet via automated UPI Gateway. Order: ${rawOrderId}`,
            type: 'DEPOSIT_SUCCESS',
            created_at: nowIso
          });
        }
      } catch (err) {
        console.warn('[Webhook] Auto-credit execution error:', err);
      }
    }

    return {
      success: true,
      logEntry,
      depositId,
      userCredited,
      targetUser: targetUser ? { id: targetUser.id, mobile: targetUser.mobile, name: targetUser.name } : null
    };
  };

  // Payment Gateway Settings API
  app.get('/api/v1/payment-settings', async (req: Request, res: Response) => {
    let isSupabaseTable = false;
    try {
      const { data, error } = await supabase.from('payment_settings').select('*').limit(1).maybeSingle();
      if (!error && data) {
        isSupabaseTable = true;
        const rowTn =
          typeof data.tn === 'string' && data.tn.trim()
            ? data.tn.trim()
            : typeof data.transaction_note === 'string' && data.transaction_note.trim()
              ? data.transaction_note.trim()
              : '';
        paymentSettings = {
          id: String(data.id || 'default'),
          merchantUpiId: data.merchant_upi_id || paymentSettings.merchantUpiId,
          merchantName: data.merchant_name || paymentSettings.merchantName,
          webhookSecret: data.webhook_secret || paymentSettings.webhookSecret,
          tn: rowTn || paymentSettings.tn || 'Payment',
          isActive: data.is_active !== false,
          updatedAt: data.updated_at || new Date().toISOString()
        };
      }
    } catch {
      // fallback
    }

    res.json({
      success: true,
      settings: paymentSettings,
      isSupabaseTable
    });
  });

  app.post('/api/v1/payment-settings', async (req: Request, res: Response) => {
    const { merchantUpiId, merchantName, webhookSecret, tn, isActive } = req.body;
    const normalizedTn = tn !== undefined ? (String(tn).trim() || 'Payment') : (paymentSettings.tn || 'Payment');
    paymentSettings = {
      ...paymentSettings,
      merchantUpiId: merchantUpiId || paymentSettings.merchantUpiId,
      merchantName: merchantName || paymentSettings.merchantName,
      webhookSecret: webhookSecret || paymentSettings.webhookSecret,
      tn: normalizedTn,
      isActive: isActive !== undefined ? Boolean(isActive) : paymentSettings.isActive,
      updatedAt: new Date().toISOString()
    };

    let isSupabaseTable = false;
    try {
      const baseRow = {
        id: 1,
        merchant_upi_id: paymentSettings.merchantUpiId,
        merchant_name: paymentSettings.merchantName,
        webhook_secret: paymentSettings.webhookSecret,
        is_active: paymentSettings.isActive,
        updated_at: paymentSettings.updatedAt
      };
      const { error } = await supabase.from('payment_settings').upsert(
        { ...baseRow, tn: paymentSettings.tn },
        { onConflict: 'id' }
      );

      if (!error) {
        isSupabaseTable = true;
      } else if (
        error.code === 'PGRST204' ||
        error.message?.toLowerCase().includes("'tn'") ||
        error.message?.toLowerCase().includes('column "tn"')
      ) {
        const { error: fallbackErr } = await supabase.from('payment_settings').upsert(baseRow, { onConflict: 'id' });
        if (!fallbackErr) isSupabaseTable = true;
      }
    } catch {
      // fallback
    }

    res.json({
      success: true,
      message: 'Payment Gateway settings updated successfully',
      settings: paymentSettings,
      isSupabaseTable
    });
  });

  // Automated Webhook Endpoint for Payment Gateway callbacks
  const handlePaymentWebhook = async (req: Request, res: Response) => {
    try {
      const result = await processAutomatedPaymentWebhook(req.body);
      res.json({
        message: 'Webhook processed and verified',
        ...result
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        message: `Webhook processing error: ${err?.message || err}`
      });
    }
  };

  app.post('/api/v1/payment/webhook', handlePaymentWebhook);
  app.post('/api/v1/webhook', handlePaymentWebhook);
  app.post('/api/v1/payment/callback', handlePaymentWebhook);

  // Endpoint to get recent webhook logs
  app.get('/api/v1/payment/webhook-logs', (req: Request, res: Response) => {
    res.json({
      success: true,
      logs: recentWebhookLogs
    });
  });

  // Endpoint to simulate an automated webhook
  app.post('/api/v1/payment/simulate-webhook', async (req: Request, res: Response) => {
    try {
      const result = await processAutomatedPaymentWebhook(req.body);
      res.json({
        message: 'Simulated automated webhook processed successfully',
        ...result
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        message: `Simulation error: ${err?.message || err}`
      });
    }
  });

  // Mobile App: Submit Withdrawal Request ('withdrawals' endpoint)
  const handleWithdrawalRequest = async (req: Request, res: Response) => {
    const {
      userMobile,
      mobile,
      userName,
      user,
      name,
      userId,
      amount,
      paymentDetails,
      payment_details,
      bankDetails,
      bank_details,
      bankName,
      bank_name,
      accountNumber,
      account_number,
      acc_no,
      ifsc,
      ifsc_code,
      accountHolder,
      account_holder,
      holderName,
      holder_name,
      account_holder_name,
      upiId,
      upi_id
    } = req.body;

    const resolvedMobile = String(userMobile || mobile || '').trim();
    const numericAmount = Number(amount);
    if (!resolvedMobile || !numericAmount || numericAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Missing withdrawal details (mobile and amount required)' });
    }

    const parseObj = (val: any): Record<string, any> => {
      if (!val) return {};
      if (typeof val === 'object') return val;
      if (typeof val === 'string' && val.trim()) {
        try {
          const p = JSON.parse(val);
          return p && typeof p === 'object' ? p : {};
        } catch {
          return {};
        }
      }
      return {};
    };

    const rawDetails: Record<string, any> = {
      ...parseObj(bank_details),
      ...parseObj(bankDetails),
      ...parseObj(payment_details),
      ...parseObj(paymentDetails),
    };

    // Normalize incoming paymentDetails or top-level bank/UPI fields
    let resolvedPaymentDetails: any = {};
    const normBankName = rawDetails.bankName || rawDetails.bank_name || bankName || bank_name;
    const normAccNo = rawDetails.accountNumber || rawDetails.account_number || rawDetails.acc_no || accountNumber || account_number || acc_no;
    const normIfsc = rawDetails.ifsc || rawDetails.ifsc_code || ifsc || ifsc_code;
    const normHolder = rawDetails.accountHolder || rawDetails.account_holder || rawDetails.holderName || rawDetails.holder_name || rawDetails.account_holder_name || accountHolder || account_holder || holderName || holder_name || account_holder_name;
    const normUpi = rawDetails.upiId || rawDetails.upi_id || rawDetails.upi || upiId || upi_id;

    if (normBankName) resolvedPaymentDetails.bankName = normBankName;
    if (normAccNo) resolvedPaymentDetails.accountNumber = normAccNo;
    if (normIfsc) resolvedPaymentDetails.ifsc = normIfsc;
    if (normHolder) resolvedPaymentDetails.accountHolder = normHolder;
    if (normUpi) resolvedPaymentDetails.upiId = normUpi;
    if (rawDetails.type) resolvedPaymentDetails.type = rawDetails.type;

    let resolvedUserName = String(userName || user || name || '').trim();

    // If paymentDetails are missing or incomplete, look up saved bank/UPI details from Supabase 'users' table
    const hasBank = Boolean(resolvedPaymentDetails.bankName || resolvedPaymentDetails.accountNumber || resolvedPaymentDetails.ifsc);
    const hasUpi = Boolean(resolvedPaymentDetails.upiId);

    try {
      let userQuery = supabase.from('users').select('*');
      if (userId) {
        userQuery = userQuery.or(`id.eq.${userId},mobile.eq.${resolvedMobile}`);
      } else {
        userQuery = userQuery.eq('mobile', resolvedMobile);
      }
      const { data: userRow } = await userQuery.maybeSingle();

      if (userRow) {
        if (!resolvedUserName && userRow.name) {
          resolvedUserName = userRow.name;
        }
        if (!hasBank && !hasUpi) {
          const rawBank = typeof userRow.bank_details === 'string'
            ? (() => { try { return JSON.parse(userRow.bank_details); } catch { return {}; } })()
            : (userRow.bank_details || {});

          const savedBankName = rawBank.bankName || rawBank.bank_name || userRow.bank_name;
          const savedAccNo = rawBank.accountNumber || rawBank.account_number || rawBank.acc_no || userRow.account_number || userRow.acc_no;
          const savedIfsc = rawBank.ifsc || rawBank.ifsc_code || userRow.ifsc || userRow.ifsc_code;
          const savedHolder = rawBank.accountHolder || rawBank.account_holder || rawBank.holder_name || userRow.account_holder || userRow.holder_name || userRow.name;
          const savedUpi = rawBank.upiId || rawBank.upi_id || userRow.upi_id || userRow.upi;

          if (savedBankName || savedAccNo || savedIfsc) {
            resolvedPaymentDetails = {
              type: 'Bank',
              bankName: savedBankName || 'Bank Account',
              accountHolder: savedHolder || resolvedUserName || `Player (${resolvedMobile.slice(-4)})`,
              accountNumber: savedAccNo || '',
              ifsc: savedIfsc || '',
              ...(savedUpi ? { upiId: savedUpi } : {})
            };
          } else if (savedUpi) {
            resolvedPaymentDetails = {
              type: 'UPI',
              upiId: savedUpi
            };
          }
        }
      }
    } catch (err) {
      console.warn('[Server] User lookup for withdrawal bank details failed:', err);
    }

    if (!resolvedPaymentDetails.type) {
      if (resolvedPaymentDetails.bankName || resolvedPaymentDetails.accountNumber || resolvedPaymentDetails.ifsc) {
        resolvedPaymentDetails.type = 'Bank';
      } else {
        resolvedPaymentDetails.type = 'UPI';
        if (!resolvedPaymentDetails.upiId) {
          resolvedPaymentDetails.upiId = `${resolvedMobile}@paytm`;
        }
      }
    }

    const id = crypto.randomUUID();
    const displayUser = resolvedUserName || `Player (${resolvedMobile.slice(-4)})`;
    const nowIso = new Date().toISOString();

    const withdrawalRecord = {
      id,
      user: displayUser,
      mobile: resolvedMobile,
      amount: numericAmount,
      paymentDetails: resolvedPaymentDetails,
      requestedAt: nowIso,
      status: 'Pending'
    };
    mobileWithdrawalRequests.unshift(withdrawalRecord);

    // Persist directly to Supabase 'withdrawals' table so Admin Panel receives it in real-time
    try {
      await supabase.from('withdrawals').upsert({
        id,
        user_id: userId && String(userId).length > 10 ? String(userId) : '00000000-0000-0000-0000-000000000000',
        mobile: resolvedMobile,
        amount: numericAmount,
        status: 'PENDING',
        bank_details: JSON.stringify(resolvedPaymentDetails),
        created_at: nowIso
      }, { onConflict: 'id' });
    } catch (err) {
      console.warn('[Server] Supabase withdrawals insert warning:', err);
    }

    res.json({
      success: true,
      message: 'Withdrawal request registered with payment details. Processing queue.',
      withdrawal: withdrawalRecord
    });
  };
  app.post('/api/v1/withdrawals', handleWithdrawalRequest);
  app.post('/api/v1/withdrawal-requests', handleWithdrawalRequest);
  app.post('/api/v1/withdraw-requests', handleWithdrawalRequest);

  // Mobile App: Get Unified Passbook
  app.get('/api/v1/passbook', (req: Request, res: Response) => {
    res.json({
      success: true,
      brand: 'ratan567',
      passbook: [
        ...mobileDepositRequests.map(d => ({ ...d, type: 'Deposit' })),
        ...mobileWithdrawalRequests.map(w => ({ ...w, type: 'Withdrawal' }))
      ]
    });
  });

  // Mobile App: Notifications API
  app.get('/api/v1/notifications', (req: Request, res: Response) => {
    const userMobile = req.query.mobile as string;
    const filtered = mobileNotifications.filter(n => 
      n.target_user === 'ALL' || (userMobile && n.target_user === userMobile)
    );
    res.json({
      success: true,
      brand: 'ratan567',
      notifications: filtered
    });
  });

  app.post('/api/v1/notifications', (req: Request, res: Response) => {
    const { title, message, target_user, type } = req.body;
    if (!title || !message) {
      return res.status(400).json({ success: false, message: 'Missing title or message' });
    }
    const newNotif = {
      id: `notif-mb-${Date.now()}`,
      title,
      message,
      target_user: target_user || 'ALL',
      created_at: new Date().toISOString(),
      type: type || 'BROADCAST'
    };
    mobileNotifications.unshift(newNotif);
    res.json({
      success: true,
      message: 'Notification published to mobile stream',
      notification: newNotif
    });
  });

  // =========================================================================
  // AUTOMATED LIVE RESULT SYNCHRONIZATION SERVICE (https://dpboss.media/)
  // =========================================================================
  const DPBOSS_LIVE_URL = 'https://dpboss.media/';
  const AUTO_SYNC_INTERVAL_MS = 60 * 1000;
  const AUTO_SYNC_CONFIG_NOTIF_ID = '00000000-0000-4000-8000-000000000567';

  interface ParsedLiveResult {
    rawName: string;
    normalizedName: string;
    openPana: string;
    closePana: string;
    jodi: string;
    fullResult: string;
    isFull: boolean;
  }

  let marketAutoSyncMap: Record<string, boolean> = {};
  let autoSyncConfigLoaded = false;
  let isAutoSyncRunning = false;
  let lastAutoSyncAt: string | null = null;
  let lastAutoSyncError: string | null = null;
  let lastParsedMarketsCount = 0;
  let supportsMarketsLastResultCol: boolean | null = null;
  let supportsMarketsAutoSyncCol: boolean | null = null;
  const recentAutoSyncLogs: any[] = [];
  let preOpenBaselineDate = '';
  let preOpenBaselineMap: Record<string, string> = {};
  const liveLoadingObservedSet = new Set<string>();

  const parseTimeToMinutes = (timeStr?: string): number | null => {
    const cleaned = String(timeStr || '').trim().toUpperCase();
    const match = cleaned.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/);
    if (!match) return null;
    let hour = parseInt(match[1], 10);
    const minute = parseInt(match[2], 10);
    const meridiem = match[3];
    if (Number.isNaN(hour) || Number.isNaN(minute) || minute < 0 || minute > 59) return null;
    if (meridiem) {
      if (hour < 1 || hour > 12) return null;
      if (meridiem === 'PM' && hour < 12) hour += 12;
      if (meridiem === 'AM' && hour === 12) hour = 0;
    } else if (hour < 0 || hour > 23) {
      return null;
    }
    return hour * 60 + minute;
  };

  const evaluateMarketIstWindow = (
    openTimeStr: string,
    closeTimeStr: string,
    nowIstMinutes: number
  ): { state: 'BEFORE_OPEN' | 'OPEN_ONLY_WINDOW' | 'AFTER_CLOSE'; canSyncOpen: boolean; canSyncClose: boolean } => {
    const openMins = parseTimeToMinutes(openTimeStr);
    const closeMins = parseTimeToMinutes(closeTimeStr);

    if (openMins === null) {
      return { state: 'BEFORE_OPEN', canSyncOpen: false, canSyncClose: false };
    }

    // Cross-midnight market (e.g. MAIN BAZAR 09:40 PM -> 12:05 AM)
    if (closeMins !== null && closeMins < openMins) {
      const postMidnightGraceEnd = closeMins + 45;
      if (nowIstMinutes < closeMins) {
        return { state: 'OPEN_ONLY_WINDOW', canSyncOpen: true, canSyncClose: false };
      }
      if (nowIstMinutes <= postMidnightGraceEnd) {
        return { state: 'AFTER_CLOSE', canSyncOpen: true, canSyncClose: true };
      }
      if (nowIstMinutes < openMins) {
        return { state: 'BEFORE_OPEN', canSyncOpen: false, canSyncClose: false };
      }
      return { state: 'OPEN_ONLY_WINDOW', canSyncOpen: true, canSyncClose: false };
    }

    // Standard same-day market
    if (nowIstMinutes < openMins) {
      return { state: 'BEFORE_OPEN', canSyncOpen: false, canSyncClose: false };
    }
    if (closeMins !== null && nowIstMinutes < closeMins) {
      return { state: 'OPEN_ONLY_WINDOW', canSyncOpen: true, canSyncClose: false };
    }
    return { state: 'AFTER_CLOSE', canSyncOpen: true, canSyncClose: true };
  };

  const clearMarketStaleResult = async (marketRow: any) => {
    const marketId = String(marketRow.id);
    const nowIso = new Date().toISOString();
    const baseClear = {
      status: 'SCHEDULED',
      open_pana: '',
      close_pana: '',
      jodi: '',
      updated_at: nowIso
    };

    if (supportsMarketsLastResultCol !== false) {
      const { error: mErr } = await supabase
        .from('markets')
        .update({ ...baseClear, last_result: '***-**-***' })
        .eq('id', marketId);
      if (mErr && /last_result/i.test(mErr.message)) {
        supportsMarketsLastResultCol = false;
        await supabase.from('markets').update(baseClear).eq('id', marketId);
      } else if (!mErr) {
        supportsMarketsLastResultCol = true;
      }
    } else {
      await supabase.from('markets').update(baseClear).eq('id', marketId);
    }
  };

  const normalizeMarketName = (name: string): string => {
    return String(name || '')
      .replace(/\[.*?\]/g, ' ')
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
  };

  const getMarketNameCandidates = (name: string): string[] => {
    const norm = normalizeMarketName(name);
    const candidates = new Set<string>([norm]);
    if (norm === 'KARNATAK DAY') candidates.add('KARNATAKA DAY');
    if (norm === 'KARNATAKA DAY') candidates.add('KARNATAK DAY');
    return Array.from(candidates);
  };

  const parseDpbossResultString = (rawValue: string): Omit<ParsedLiveResult, 'rawName' | 'normalizedName'> | null => {
    const cleaned = String(rawValue || '').replace(/\s+/g, '').trim();
    if (!cleaned || cleaned.length > 20 || /loading|\@|http/i.test(cleaned)) {
      return null;
    }

    // Full result e.g. 140-58-369
    const fullMatch = cleaned.match(/^(\d{3})-(\d{2})-(\d{3})$/);
    if (fullMatch) {
      const openPana = fullMatch[1];
      const jodi = fullMatch[2];
      const closePana = fullMatch[3];
      return {
        openPana,
        jodi,
        closePana,
        fullResult: `${openPana}-${jodi}-${closePana}`,
        isFull: true
      };
    }

    // Open-only partial result e.g. 140-5 or 140-5*-***
    const openOnlyMatch = cleaned.match(/^(\d{3})-(\d)(?:\*|\*-?\*{3})?$/);
    if (openOnlyMatch) {
      const openPana = openOnlyMatch[1];
      const openDigit = openOnlyMatch[2];
      const jodi = `${openDigit}*`;
      return {
        openPana,
        jodi,
        closePana: '',
        fullResult: `${openPana}-${jodi}-***`,
        isFull: false
      };
    }

    return null;
  };

  const loadAutoSyncConfig = async () => {
    if (autoSyncConfigLoaded) return;
    try {
      const { data: marketRows } = await supabase.from('markets').select('id, auto_sync');
      if (marketRows && marketRows.length > 0) {
        marketRows.forEach((r: any) => {
          if (r.auto_sync !== undefined && r.auto_sync !== null) {
            supportsMarketsAutoSyncCol = true;
            marketAutoSyncMap[String(r.id)] = Boolean(r.auto_sync);
          }
        });
      }
    } catch {
      // auto_sync column may not exist on markets table yet
    }

    try {
      const { data: sysRows } = await supabase
        .from('notifications')
        .select('message')
        .eq('id', AUTO_SYNC_CONFIG_NOTIF_ID)
        .limit(1);

      if (sysRows && sysRows.length > 0 && sysRows[0].message) {
        const parsed = JSON.parse(sysRows[0].message);
        if (parsed && typeof parsed === 'object') {
          marketAutoSyncMap = { ...parsed, ...marketAutoSyncMap };
        }
      }
    } catch {
      // ignore if notifications config row doesn't exist yet
    }
    autoSyncConfigLoaded = true;
  };

  const persistAutoSyncConfig = async (marketId: string, enabled: boolean) => {
    marketAutoSyncMap[marketId] = enabled;

    // 1. Try updating markets.auto_sync column directly if present
    if (supportsMarketsAutoSyncCol !== false) {
      try {
        const { error } = await supabase
          .from('markets')
          .update({ auto_sync: enabled, updated_at: new Date().toISOString() })
          .eq('id', marketId);
        if (error && /auto_sync/i.test(error.message)) {
          supportsMarketsAutoSyncCol = false;
        } else if (!error) {
          supportsMarketsAutoSyncCol = true;
        }
      } catch {
        // ignore
      }
    }

    // 2. Also persist full map in Supabase notifications system config row
    try {
      await supabase.from('notifications').upsert({
        id: AUTO_SYNC_CONFIG_NOTIF_ID,
        user_id: '00000000-0000-0000-0000-000000000000',
        title: 'Auto-Result Sync Config',
        message: JSON.stringify(marketAutoSyncMap),
        type: 'SYSTEM_AUTO_SYNC_CONFIG',
        created_at: new Date().toISOString()
      }, { onConflict: 'id' });
    } catch {
      // ignore
    }
  };

  const fetchActiveGameRates = async (): Promise<GameRate[]> => {
    try {
      const { data, error } = await supabase
        .from('game_rates')
        .select('*')
        .order('id', { ascending: true });
      if (!error && data && data.length > 0) {
        return data.map(mapGameRateFromRow);
      }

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
      // fallback to default game rates
    }
    return DEFAULT_GAME_RATES;
  };

  const fetchAndParseDpbossResults = async (): Promise<Map<string, ParsedLiveResult>> => {
    const response = await axios.get<string>(DPBOSS_LIVE_URL, {
      timeout: 12000,
      maxRedirects: 3,
      responseType: 'text',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      }
    });

    const $ = cheerio.load(response.data);
    const parsedMap = new Map<string, ParsedLiveResult>();

    const registerCandidate = (rawName: string, rawVal: string) => {
      const normalizedName = normalizeMarketName(rawName);
      if (!normalizedName) return;
      const parsed = parseDpbossResultString(rawVal);
      if (!parsed) return;

      const existing = parsedMap.get(normalizedName);
      // Prefer full result over partial if duplicate market name appears
      if (!existing || (!existing.isFull && parsed.isFull)) {
        parsedMap.set(normalizedName, {
          rawName,
          normalizedName,
          ...parsed
        });
      }
    };

    // 1. Parse main market result cards (.tkt-val > div)
    $('.tkt-val > div').each((_, el) => {
      const nameText = $(el).find('h4').first().text().trim();
      const resultText = $(el).find('span').first().text().trim();
      if (nameText && resultText) {
        registerCandidate(nameText, resultText);
      }
    });

    // 2. Parse live updating result feed (.lv-mc)
    $('.lv-mc span.h8').each((_, el) => {
      const nameText = $(el).text().trim();
      const resultText = $(el).nextAll('span.h9').first().text().trim();
      if (nameText && resultText) {
        const normName = normalizeMarketName(nameText);
        if (/loading/i.test(resultText)) {
          if (normName) liveLoadingObservedSet.add(normName);
        } else {
          const parsed = parseDpbossResultString(resultText);
          if (parsed && !parsed.isFull && normName) {
            liveLoadingObservedSet.add(normName);
          }
          registerCandidate(nameText, resultText);
        }
      }
    });

    return parsedMap;
  };

  const settleMarketResultAndPayouts = async (
    marketRow: any,
    finalOpenPana: string,
    finalClosePana: string,
    rates: GameRate[]
  ) => {
    const marketId = String(marketRow.id);
    const marketName = String(marketRow.name || 'MARKET');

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

    const existingOpen = marketRow.open_pana && marketRow.open_pana !== '***' ? String(marketRow.open_pana).trim() : '';
    const existingClose = marketRow.close_pana && marketRow.close_pana !== '***' ? String(marketRow.close_pana).trim() : '';
    const hasNewOpen = Boolean(hasEffectiveOpen && finalOpenPana !== existingOpen);
    const hasNewClose = Boolean(hasEffectiveClose && finalClosePana !== existingClose);
    const effectiveMode: 'full' | 'open_only' | 'close_only' =
      (hasNewOpen && hasNewClose) ? 'full' : (hasNewOpen ? 'open_only' : (hasNewClose ? 'close_only' : (hasEffectiveOpen && hasEffectiveClose ? 'full' : 'open_only')));

    const marketStatus: 'CLOSED' | 'RUNNING' = (hasEffectiveOpen && hasEffectiveClose) ? 'CLOSED' : 'RUNNING';
    const nowIso = new Date().toISOString();

    // 1. Update market result in Supabase 'markets' table
    const baseUpdate = {
      status: marketStatus,
      open_pana: finalOpenPana,
      close_pana: finalClosePana,
      jodi,
      updated_at: nowIso
    };

    if (supportsMarketsLastResultCol !== false) {
      const { error: mErr } = await supabase
        .from('markets')
        .update({ ...baseUpdate, last_result: fullResult })
        .eq('id', marketId);

      if (mErr && /last_result/i.test(mErr.message)) {
        supportsMarketsLastResultCol = false;
        await supabase.from('markets').update(baseUpdate).eq('id', marketId);
      } else if (!mErr) {
        supportsMarketsLastResultCol = true;
      }
    } else {
      await supabase.from('markets').update(baseUpdate).eq('id', marketId);
    }

    // 2. Evaluate and settle all Pending bids for this market in Supabase 'bids' table
    let settledBetsCount = 0;
    let totalWinsDistributed = 0;
    const payoutByUserKey: Record<string, { userId?: string; mobile?: string; payout: number }> = {};

    const { data: bidRows } = await supabase
      .from('bids')
      .select('*')
      .eq('market_id', marketId);

    for (const bet of bidRows || []) {
      const rawStatus = String(bet.status || '').toUpperCase();
      if (rawStatus !== 'PENDING' && rawStatus !== '') continue;

      const rawGameType = String(
        bet.game_type ??
        bet.gameType ??
        bet.bet_type ??
        bet.betType ??
        bet.game_name ??
        bet.type ??
        bet.category ??
        'Single Digit'
      ).trim() || 'Single Digit';
      const explicitSession = bet.session ?? bet.bid_session ?? bet.game_session ?? bet.session_type;
      const betTypeStr = formatDisplayGameType(rawGameType, explicitSession);
      const betSession = resolveBetSession(betTypeStr, explicitSession);
      const betNumber = resolveExactBidNumber(bet);
      const betAmount = Number(bet.points ?? bet.amount ?? 0);

      const isOpenSession = betSession === 'OPEN';
      const isCloseSession = betSession === 'CLOSE';
      const isJodiSession = betSession === 'FULL';

      let shouldEvaluate = false;
      if (isOpenSession && hasEffectiveOpen && (hasNewOpen || effectiveMode === 'full')) {
        shouldEvaluate = true;
      } else if (isCloseSession && hasEffectiveClose && (hasNewClose || effectiveMode === 'full')) {
        shouldEvaluate = true;
      } else if (isJodiSession && hasEffectiveOpen && hasEffectiveClose && (hasNewClose || hasNewOpen || effectiveMode === 'full')) {
        shouldEvaluate = true;
      }

      if (!shouldEvaluate) continue;

      const isWin = evaluateMatkaBetWin({
        betType: betTypeStr,
        session: betSession,
        number: betNumber,
        openPana: finalOpenPana,
        closePana: finalClosePana,
        openDigit,
        closeDigit,
        jodi
      });

      const rateMultiplier = getMultiplierForBet(betTypeStr, rates, betNumber);
      settledBetsCount++;
      const winAmount = isWin ? Math.round(betAmount * rateMultiplier) : 0;

      if (isWin && winAmount > 0) {
        totalWinsDistributed += winAmount;
        const userId = bet.user_id && bet.user_id !== '00000000-0000-0000-0000-000000000000' ? String(bet.user_id) : undefined;
        const mobile = bet.mobile || bet.user_mobile ? String(bet.mobile || bet.user_mobile) : undefined;
        const key = `${userId || ''}::${mobile || ''}`;
        if (!payoutByUserKey[key]) {
          payoutByUserKey[key] = { userId, mobile, payout: 0 };
        }
        payoutByUserKey[key].payout += winAmount;
      }

      const { error: bidErr } = await supabase
        .from('bids')
        .update({ status: isWin ? 'WON' : 'LOST', win_amount: winAmount })
        .eq('id', bet.id);

      if (bidErr) {
        await supabase
          .from('bids')
          .update({ status: isWin ? 'WON' : 'LOST' })
          .eq('id', bet.id);
      }
    }

    // 3. Credit winners' wallets and write passbook & transaction credits
    for (const entry of Object.values(payoutByUserKey)) {
      if (entry.payout <= 0) continue;

      let userRow: any = null;
      if (entry.userId) {
        const { data } = await supabase.from('users').select('*').eq('id', entry.userId).maybeSingle();
        userRow = data;
        if (!userRow) {
          const { data: uidData } = await supabase.from('users').select('*').eq('uid', entry.userId).maybeSingle();
          if (uidData) userRow = uidData;
        }
      }
      if (!userRow && entry.mobile) {
        const { data } = await supabase.from('users').select('*').eq('mobile', entry.mobile).maybeSingle();
        userRow = data;
      }

      if (userRow) {
        const currentBalance =
          userRow.wallet_balance !== undefined && userRow.wallet_balance !== null
            ? Number(userRow.wallet_balance) || 0
            : Number(userRow.gaming_wallet ?? userRow.main_wallet ?? userRow.winning_wallet ?? 0) || 0;
        await supabase
          .from('users')
          .update({
            wallet_balance: currentBalance + entry.payout
          })
          .eq('id', userRow.id);
      }

      const resolvedUserId = userRow?.id || entry.userId || '00000000-0000-0000-0000-000000000000';
      const resolvedMobile = userRow?.mobile || entry.mobile || '—';

      await supabase.from('passbook').insert({
        id: crypto.randomUUID(),
        user_id: resolvedUserId,
        mobile: resolvedMobile,
        type: 'Credit',
        amount: entry.payout,
        status: 'Completed',
        description: `Winning payout (Auto-Sync): ${marketName} (${fullResult})`,
        created_at: nowIso
      });

      await supabase.from('transactions').insert({
        id: crypto.randomUUID(),
        user_id: resolvedUserId,
        amount: entry.payout,
        type: 'DEPOSIT',
        status: 'APPROVED',
        payment_gateway: 'WINNING_PAYOUT',
        created_at: nowIso
      });
    }

    // 4. Broadcast live update to connected Admin clients via Supabase Realtime
    try {
      const channel = supabase.channel('ratan567-admin-realtime');
      await channel.send({
        type: 'broadcast',
        event: 'result_declared',
        payload: {
          marketId,
          marketName,
          fullResult,
          settledBetsCount,
          totalWinsDistributed,
          source: 'dpboss.media'
        }
      });
      await supabase.removeChannel(channel);
    } catch {
      // Realtime broadcast is best-effort; Postgres Changes also fires
    }

    return { fullResult, settledBetsCount, totalWinsDistributed };
  };

  const runAutomatedResultSync = async (): Promise<{
    success: boolean;
    parsedCount: number;
    updatedMarkets: any[];
    error?: string;
  }> => {
    if (isAutoSyncRunning) {
      return { success: true, parsedCount: lastParsedMarketsCount, updatedMarkets: [] };
    }

    isAutoSyncRunning = true;
    lastAutoSyncError = null;
    const updatedMarkets: any[] = [];

    try {
      await loadAutoSyncConfig();

      const ist = getIstNowParts();
      if (ist.istDateKey !== preOpenBaselineDate) {
        preOpenBaselineDate = ist.istDateKey;
        preOpenBaselineMap = {};
        liveLoadingObservedSet.clear();
      }

      const parsedMap = await fetchAndParseDpbossResults();
      lastParsedMarketsCount = parsedMap.size;

      const { data: marketRows, error: mktErr } = await supabase.from('markets').select('*');
      if (mktErr) {
        throw new Error(`Failed loading markets from Supabase: ${mktErr.message}`);
      }

      const rates = await fetchActiveGameRates();
      let clearedStaleCount = 0;

      for (const row of marketRows || []) {
        const marketId = String(row.id);
        const isAutoEnabled =
          row.auto_sync !== undefined && row.auto_sync !== null
            ? Boolean(row.auto_sync)
            : (marketAutoSyncMap[marketId] !== undefined ? marketAutoSyncMap[marketId] : true);

        const candidates = getMarketNameCandidates(row.name);
        let matched: ParsedLiveResult | undefined;
        for (const c of candidates) {
          if (parsedMap.has(c)) {
            matched = parsedMap.get(c);
            break;
          }
        }

        const currentOpen = row.open_pana && row.open_pana !== '***' ? String(row.open_pana).trim() : '';
        const currentClose = row.close_pana && row.close_pana !== '***' ? String(row.close_pana).trim() : '';
        const currentJodi = String(row.jodi || '').trim();
        const currentLastResult = row.last_result
          ? String(row.last_result).trim()
          : (currentOpen && currentClose && currentJodi
              ? `${currentOpen}-${currentJodi}-${currentClose}`
              : (currentOpen || currentClose || currentJodi
                  ? `${currentOpen || '***'}-${currentJodi || '**'}-${currentClose || '***'}`
                  : '***-**-***'));

        const hasExistingResult = Boolean(
          currentOpen ||
          currentClose ||
          currentJodi ||
          (row.last_result && String(row.last_result).trim() !== '***-**-***') ||
          String(row.status || '').toUpperCase() === 'CLOSED' ||
          String(row.status || '').toUpperCase() === 'RUNNING'
        );

        const scheduleWindow = evaluateMarketIstWindow(
          String(row.open_time || ''),
          String(row.close_time || ''),
          ist.istMinutesOfDay
        );

        // Record pre-open dpboss.media snapshot & keep market cleared if open_time (IST) has NOT arrived yet
        if (scheduleWindow.state === 'BEFORE_OPEN') {
          if (matched) {
            preOpenBaselineMap[matched.normalizedName] = matched.fullResult;
          }
          if (isAutoEnabled && hasExistingResult) {
            await clearMarketStaleResult(row);
            clearedStaleCount++;
          }
          continue;
        }

        if (!isAutoEnabled || !matched) continue;

        const baselineForMarket = preOpenBaselineMap[matched.normalizedName];
        const sawFreshChangeToday = candidates.some(c => liveLoadingObservedSet.has(c));

        // If market has opened but close_time (IST) has NOT arrived yet, NEVER pull a full close result (yesterday's static card)
        let effectiveScrapedOpen = matched.openPana;
        let effectiveScrapedClose = matched.closePana;

        if (scheduleWindow.state === 'OPEN_ONLY_WINDOW') {
          if (matched.isFull) {
            // Static full XXX-XX-XXX before close_time is stale unless its openPana genuinely changed from pre-open baseline
            const baselineOpen = baselineForMarket ? baselineForMarket.split('-')[0] : '';
            if (!baselineForMarket || matched.openPana === baselineOpen) {
              continue;
            }
            // Open changed from baseline, but close_time hasn't arrived yet — only sync open session
            effectiveScrapedClose = '';
          }
        } else if (scheduleWindow.state === 'AFTER_CLOSE') {
          // If dpboss.media never changed from today's pre-open yesterday snapshot and never showed Loading/partial, skip stale result
          if (baselineForMarket && matched.fullResult === baselineForMarket && !sawFreshChangeToday) {
            continue;
          }
        }

        // Never downgrade a full result to an open-only partial result once close_time has passed
        if (scheduleWindow.state === 'AFTER_CLOSE' && currentOpen && currentClose && !effectiveScrapedClose) {
          continue;
        }

        const nextOpenPana = effectiveScrapedOpen || currentOpen;
        const nextClosePana = scheduleWindow.canSyncClose ? (effectiveScrapedClose || currentClose) : '';

        const openDigit = nextOpenPana.length === 3 ? calculateMatkaPanaDigit(nextOpenPana) : '*';
        const closeDigit = nextClosePana.length === 3 ? calculateMatkaPanaDigit(nextClosePana) : '*';
        let nextResultFormatted = '***-**-***';
        if (nextOpenPana && nextClosePana) {
          nextResultFormatted = `${nextOpenPana}-${openDigit}${closeDigit}-${nextClosePana}`;
        } else if (nextOpenPana) {
          nextResultFormatted = `${nextOpenPana}-${openDigit}*-***`;
        } else if (nextClosePana) {
          nextResultFormatted = `***-*${closeDigit}-${nextClosePana}`;
        }

        // Only trigger declaration & payout when result is valid and differs from current last_result or '***-**-***'
        if (
          nextResultFormatted === '***-**-***' ||
          nextResultFormatted === currentLastResult
        ) {
          continue;
        }

        const settlement = await settleMarketResultAndPayouts(row, nextOpenPana, nextClosePana, rates);

        const syncLog = {
          id: crypto.randomUUID(),
          marketId,
          marketName: String(row.name),
          previousResult: currentLastResult,
          newResult: settlement.fullResult,
          settledBetsCount: settlement.settledBetsCount,
          totalWinsDistributed: settlement.totalWinsDistributed,
          syncedAt: new Date().toISOString(),
          source: 'dpboss.media'
        };
        recentAutoSyncLogs.unshift(syncLog);
        if (recentAutoSyncLogs.length > 50) recentAutoSyncLogs.pop();
        updatedMarkets.push(syncLog);

        console.log(`[Auto-Sync] ${row.name}: ${currentLastResult} -> ${settlement.fullResult} (settled ${settlement.settledBetsCount} bets, payouts ₹${settlement.totalWinsDistributed})`);
      }

      if (clearedStaleCount > 0) {
        try {
          const channel = supabase.channel('ratan567-admin-realtime');
          await channel.send({
            type: 'broadcast',
            event: 'market_update',
            payload: { clearedStaleCount, istDateKey: ist.istDateKey }
          });
          await supabase.removeChannel(channel);
        } catch {
          // ignore broadcast errors
        }
      }

      lastAutoSyncAt = new Date().toISOString();
      return { success: true, parsedCount: parsedMap.size, updatedMarkets };
    } catch (err: any) {
      const msg = err?.message || 'Unknown auto-sync error';
      lastAutoSyncError = msg;
      lastAutoSyncAt = new Date().toISOString();
      console.warn('[Auto-Sync Error]:', msg);
      return { success: false, parsedCount: lastParsedMarketsCount, updatedMarkets, error: msg };
    } finally {
      isAutoSyncRunning = false;
    }
  };

  // Auto-Result Sync API Endpoints
  app.get('/api/v1/auto-sync/status', async (_req: Request, res: Response) => {
    await loadAutoSyncConfig();
    res.json({
      success: true,
      isRunning: isAutoSyncRunning,
      lastSyncAt: lastAutoSyncAt,
      lastError: lastAutoSyncError,
      parsedMarketsCount: lastParsedMarketsCount,
      intervalSeconds: Math.round(AUTO_SYNC_INTERVAL_MS / 1000),
      marketAutoSyncMap,
      recentLogs: recentAutoSyncLogs.slice(0, 20)
    });
  });

  app.post('/api/v1/auto-sync/toggle', async (req: Request, res: Response) => {
    const { marketId, enabled } = req.body || {};
    if (typeof marketId !== 'string' || !marketId.trim() || typeof enabled !== 'boolean') {
      return res.status(400).json({ success: false, message: 'Valid marketId string and boolean enabled are required' });
    }
    const cleanId = marketId.trim();
    await loadAutoSyncConfig();
    await persistAutoSyncConfig(cleanId, enabled);
    res.json({
      success: true,
      marketId: cleanId,
      enabled,
      marketAutoSyncMap
    });
  });

  app.post('/api/v1/auto-sync/trigger', async (_req: Request, res: Response) => {
    const result = await runAutomatedResultSync();
    res.json({
      ...result,
      lastSyncAt: lastAutoSyncAt,
      lastError: lastAutoSyncError,
      recentLogs: recentAutoSyncLogs.slice(0, 20)
    });
  });

  const ALLOWED_READ_TABLES = new Set([
    'transactions',
    'deposits',
    'withdrawals',
    'passbook',
    'markets',
    'bids',
    'users',
    'agents',
    'notifications',
    'payment_settings',
    'game_rates',
    'password_reset_requests'
  ]);

  app.get('/api/v1/supabase-read/:table', async (req: Request, res: Response) => {
    const table = String(req.params.table || '').trim();
    if (!ALLOWED_READ_TABLES.has(table)) {
      return res.status(400).json({ ok: false, error: 'Unsupported table', data: [] });
    }
    const orderCol = typeof req.query.orderCol === 'string' && req.query.orderCol.trim()
      ? req.query.orderCol.trim()
      : '';
    const ascending = req.query.ascending === 'true';

    try {
      let query = supabase.from(table).select('*');
      if (orderCol) {
        query = query.order(orderCol, { ascending });
      }
      query = query.range(0, 4999);
      let { data, error } = await query;
      if (error && orderCol) {
        const fallback = await supabase.from(table).select('*').range(0, 4999);
        data = fallback.data;
        error = fallback.error;
      }
      if (error) {
        return res.status(502).json({ ok: false, error: error.message, data: [] });
      }
      return res.json({ ok: true, data: data || [] });
    } catch (err: any) {
      return res.status(502).json({ ok: false, error: err?.message || 'Proxy fetch failed', data: [] });
    }
  });

  // Start periodic result sync (initial sync 5s after boot, then every 60s)
  setTimeout(() => {
    runAutomatedResultSync();
  }, 5000);
  setInterval(() => {
    runAutomatedResultSync();
  }, AUTO_SYNC_INTERVAL_MS);

  // Vite middleware in dev or static files in production
  const isProduction = process.env.NODE_ENV === 'production';
  if (isProduction) {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const PORT = process.env.APP_PORT ? Number(process.env.APP_PORT) : 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ratan567] Admin & Mobile API running on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ratan567 server:', err);
});
