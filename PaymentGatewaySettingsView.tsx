import React, { useState, useEffect } from 'react';
import { useAdminData } from '../context/AdminDataContext';
import { supabase } from '../supabase';
import { buildUpiPayUri } from '../services/supabaseDataService';
import { 
  CreditCard, 
  QrCode, 
  Save, 
  Check, 
  Copy, 
  RefreshCw, 
  ShieldCheck, 
  Zap, 
  AlertCircle, 
  CheckCircle2, 
  Terminal, 
  ArrowUpRight, 
  Activity, 
  Radio, 
  Wallet, 
  Database,
  ExternalLink,
  Lock
} from 'lucide-react';

export const PaymentGatewaySettingsView: React.FC = () => {
  const { 
    paymentSettings, 
    isSupabasePaymentSettings, 
    fetchPaymentSettings,
    updatePaymentSettings, 
    webhookLogs, 
    fetchWebhookLogs, 
    simulateAutomatedWebhook,
    users,
    fetchDeposits,
    fetchTransactions
  } = useAdminData();

  // Form State
  const [merchantUpiId, setMerchantUpiId] = useState(paymentSettings.merchantUpiId || 'ratan567@icici');
  const [merchantName, setMerchantName] = useState(paymentSettings.merchantName || 'RATAN567 ENTERPRISES');
  const [webhookSecret, setWebhookSecret] = useState(paymentSettings.webhookSecret || 'whsec_ratan567_live_secret');
  const [tn, setTn] = useState(paymentSettings.tn || 'Payment');
  const [isActive, setIsActive] = useState(paymentSettings.isActive !== false);

  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshingLogs, setIsRefreshingLogs] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Webhook Simulator State
  const [simMobile, setSimMobile] = useState('');
  const [simAmount, setSimAmount] = useState('500');
  const [simOrderId, setSimOrderId] = useState(`ORD-${Date.now().toString().slice(-6)}`);
  const [simUtr, setSimUtr] = useState(`4312${Math.floor(10000000 + Math.random() * 90000000)}`);
  const [simStatus, setSimStatus] = useState<'SUCCESS' | 'PENDING' | 'FAILED'>('SUCCESS');
  const [isSimulating, setIsSimulating] = useState(false);
  const [simulationFeedback, setSimulationFeedback] = useState<string | null>(null);

  // Sync form when context updates
  useEffect(() => {
    if (paymentSettings) {
      setMerchantUpiId(paymentSettings.merchantUpiId || 'ratan567@icici');
      setMerchantName(paymentSettings.merchantName || 'RATAN567 ENTERPRISES');
      setWebhookSecret(paymentSettings.webhookSecret || 'whsec_ratan567_live_secret');
      setTn(paymentSettings.tn || 'Payment');
      setIsActive(paymentSettings.isActive !== false);
    }
  }, [paymentSettings]);

  // Set default simulation user mobile if available
  useEffect(() => {
    if (users && users.length > 0 && !simMobile) {
      setSimMobile(users[0].mobile);
    }
  }, [users, simMobile]);

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSaveSuccess(false);
    setSaveError(null);

    const normalizedTn = tn.trim() || 'Payment';
    const basePayload = {
      id: 1,
      merchant_upi_id: merchantUpiId.trim(),
      merchant_name: merchantName.trim(),
      webhook_secret: webhookSecret.trim(),
      is_active: isActive,
      updated_at: new Date().toISOString()
    };

    try {
      // 1. Direct upsert query into Supabase 'payment_settings' table (including tn)
      let upsertResult = await supabase
        .from('payment_settings')
        .upsert({ ...basePayload, tn: normalizedTn }, { onConflict: 'id' })
        .select()
        .maybeSingle();

      // Graceful fallback if the Supabase table does not yet have the 'tn' column
      if (
        upsertResult.error &&
        (upsertResult.error.code === 'PGRST204' ||
          upsertResult.error.message?.toLowerCase().includes("'tn'") ||
          upsertResult.error.message?.toLowerCase().includes('column "tn"'))
      ) {
        upsertResult = await supabase
          .from('payment_settings')
          .upsert(basePayload, { onConflict: 'id' })
          .select()
          .maybeSingle();
      }

      if (upsertResult.error) {
        console.error('Direct Supabase payment_settings upsert error:', upsertResult.error);
        setSaveError(upsertResult.error.message || 'Failed to persist to Supabase');
      } else {
        setTn(normalizedTn);
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 4000);
      }

      // 2. Keep context, backend API, and app-wide state in sync
      await updatePaymentSettings({
        id: '1',
        merchantUpiId: basePayload.merchant_upi_id,
        merchantName: basePayload.merchant_name,
        webhookSecret: basePayload.webhook_secret,
        tn: normalizedTn,
        isActive: basePayload.is_active,
        updatedAt: basePayload.updated_at
      });
    } catch (err: any) {
      console.error('Direct Supabase payment_settings save exception:', err);
      setSaveError(err?.message || 'Error executing direct Supabase upsert');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSimulateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSimulating(true);
    setSimulationFeedback(null);

    const chosenMobile = simMobile.trim() || (users[0]?.mobile ?? '9876543210');
    const matchedUser = users.find(u => u.mobile === chosenMobile);

    const payload = {
      order_id: simOrderId.trim() || `ORD-${Date.now().toString().slice(-6)}`,
      user_id: matchedUser ? matchedUser.id : undefined,
      mobile: chosenMobile,
      amount: Number(simAmount) || 500,
      utr: simUtr.trim() || `4312${Math.floor(10000000 + Math.random() * 90000000)}`,
      status: simStatus,
      webhook_secret: webhookSecret,
      source: 'UPI_INTENT_GATEWAY'
    };

    const res = await simulateAutomatedWebhook(payload);
    setIsSimulating(false);

    if (res?.success) {
      setSimulationFeedback(
        simStatus === 'SUCCESS'
          ? `Webhook verified: ₹${payload.amount} auto-credited to ${chosenMobile}'s Wallet and logged in Passbook & Deposits!`
          : `Webhook received: Transaction status recorded as ${simStatus} in Deposits log.`
      );
      // Generate next random order id & UTR for convenience
      setSimOrderId(`ORD-${Date.now().toString().slice(-6)}`);
      setSimUtr(`4312${Math.floor(10000000 + Math.random() * 90000000)}`);
    } else {
      setSimulationFeedback(`Simulation notice: ${res?.error || 'Webhook processed'}`);
    }
    setTimeout(() => setSimulationFeedback(null), 5000);
  };

  // Generate dynamic sample UPI link using saved/configured Transaction Note (tn)
  const effectiveTn = tn.trim() || 'Payment';
  const sampleUpiUri = buildUpiPayUri({
    merchantUpiId,
    merchantName,
    tn: effectiveTn
  });
  const webhookUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/v1/payment/webhook` : 'https://api.ratan567.com/api/v1/payment/webhook';

  const sqlMigrationCode = `-- Supabase 'payment_settings' Table Schema
CREATE TABLE IF NOT EXISTS public.payment_settings (
  id int PRIMARY KEY DEFAULT 1,
  merchant_upi_id text NOT NULL,
  merchant_name text NOT NULL,
  webhook_secret text NOT NULL,
  tn text NOT NULL DEFAULT 'Payment',
  is_active boolean DEFAULT true,
  updated_at timestamptz DEFAULT now()
);

-- Add tn column if upgrading an existing table
ALTER TABLE public.payment_settings
  ADD COLUMN IF NOT EXISTS tn text NOT NULL DEFAULT 'Payment';

-- Enable Realtime for payment_settings table
ALTER PUBLICATION supabase_realtime ADD TABLE public.payment_settings;`;

  return (
    <div className="space-y-6">
      {/* Top Banner & Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight flex items-center gap-2">
              <CreditCard className="w-6 h-6 text-amber-400" />
              Payment Gateway & Merchant UPI Settings
            </h2>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500/10 text-amber-400 border border-amber-500/30">
              UPI Intent v2.4
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Configure active Merchant UPI ID, Merchant Name, Gateway Webhook Secret, and monitor automated deposit callbacks synced with Supabase.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={async () => {
              setIsRefreshingLogs(true);
              await Promise.all([fetchWebhookLogs(), fetchPaymentSettings(), fetchDeposits(), fetchTransactions()]);
              setIsRefreshingLogs(false);
            }}
            className="px-3 py-2 text-xs font-semibold rounded-xl bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700 transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${isRefreshingLogs ? 'animate-spin' : ''}`} />
            <span>Refresh Logs</span>
          </button>
        </div>
      </div>

      {/* Supabase Connection Status Badge */}
      <div className={`p-4 rounded-2xl border flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs ${
        isSupabasePaymentSettings
          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
          : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
      }`}>
        <div className="flex items-center gap-3">
          <div className={`p-2 rounded-xl ${isSupabasePaymentSettings ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-300'}`}>
            <Database className="w-5 h-5" />
          </div>
          <div>
            <div className="font-bold flex items-center gap-2">
              {isSupabasePaymentSettings ? 'Connected to Supabase payment_settings Table' : 'Live Gateway Active (Server & Cache Storage)'}
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            </div>
            <p className="text-[11px] opacity-80 mt-0.5">
              {isSupabasePaymentSettings
                ? 'All payment gateway settings are directly reading and writing to the Supabase database in real time.'
                : 'Settings are stored and served live via the backend API. To persist directly inside Supabase SQL tables, use the migration snippet below.'}
            </p>
          </div>
        </div>

        <button
          onClick={() => handleCopy(sqlMigrationCode, 'sql')}
          className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 hover:bg-slate-800 font-mono text-[11px] flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          {copiedField === 'sql' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-amber-400" />}
          <span>{copiedField === 'sql' ? 'Copied SQL!' : 'Copy Supabase SQL'}</span>
        </button>
      </div>

      {/* Main Grid: Form + QR Preview & Webhook Info */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Form Settings (2 cols) */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-5 sm:p-6 shadow-xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-bold text-white">Merchant UPI & Credentials</h3>
              </div>
              <span className={`px-2.5 py-0.5 rounded text-[11px] font-bold ${isActive ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-800 text-slate-400'}`}>
                {isActive ? 'STATUS: ACTIVE' : 'STATUS: PAUSED'}
              </span>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              {/* Active Merchant UPI ID */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Active Merchant UPI ID <span className="text-rose-400">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={merchantUpiId}
                    onChange={(e) => setMerchantUpiId(e.target.value)}
                    placeholder="e.g. ratan567@icici, merchant@upi"
                    required
                    className="w-full px-4 py-2.5 bg-[#141e28] border border-slate-700 rounded-xl text-white font-mono text-sm placeholder-slate-500 focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopy(merchantUpiId, 'upiId')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white"
                    title="Copy UPI ID"
                  >
                    {copiedField === 'upiId' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Players in the mobile app scanning QR codes or clicking UPI Intent will pay directly to this UPI VPA.
                </p>
              </div>

              {/* Merchant Display Name */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Merchant Business Name <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  value={merchantName}
                  onChange={(e) => setMerchantName(e.target.value)}
                  placeholder="e.g. RATAN567 ENTERPRISES"
                  required
                  className="w-full px-4 py-2.5 bg-[#141e28] border border-slate-700 rounded-xl text-white text-sm placeholder-slate-500 focus:outline-none focus:border-amber-400"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Shown as the verified merchant payee on PhonePe, Google Pay, and PayTM confirmation screens.
                </p>
              </div>

              {/* UPI Transaction Note (tn) */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  UPI Transaction Note (tn)
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={tn}
                    onChange={(e) => setTn(e.target.value)}
                    placeholder="Payment"
                    className="w-full px-4 py-2.5 bg-[#141e28] border border-slate-700 rounded-xl text-white text-sm placeholder-slate-500 focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopy(effectiveTn, 'tn')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white"
                    title="Copy Transaction Note"
                  >
                    {copiedField === 'tn' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Sent as the <code className="text-amber-300">tn</code> parameter in generated <code className="text-slate-300">upi://pay</code> links (defaults to <span className="text-slate-300 font-semibold">Payment</span> if left empty).
                </p>
              </div>

              {/* Gateway Webhook Secret */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Gateway Webhook Secret Key <span className="text-rose-400">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={webhookSecret}
                    onChange={(e) => setWebhookSecret(e.target.value)}
                    placeholder="e.g. whsec_live_..."
                    required
                    className="w-full px-4 py-2.5 bg-[#141e28] border border-slate-700 rounded-xl text-amber-300 font-mono text-xs placeholder-slate-500 focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopy(webhookSecret, 'secret')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white"
                    title="Copy Webhook Secret"
                  >
                    {copiedField === 'secret' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Cryptographic secret used to sign and authenticate automated webhook callbacks from payment aggregators.
                </p>
              </div>

              {/* Gateway Active Status Toggle */}
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-900 border border-slate-800">
                <div>
                  <div className="text-xs font-bold text-slate-200">Payment Gateway Status</div>
                  <div className="text-[11px] text-slate-400">Enable or disable automated UPI Intent transactions</div>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-slate-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-500"></div>
                </label>
              </div>

              {/* Save Button */}
              <div className="pt-2 flex flex-col sm:flex-row sm:items-center gap-3">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 text-xs font-bold rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-slate-950 flex items-center justify-center gap-2 cursor-pointer transition-all shadow-md shadow-amber-500/20 disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  <span>{isSaving ? 'Upserting to Supabase...' : 'Save Payment Settings'}</span>
                </button>

                {saveSuccess && (
                  <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5 animate-in fade-in">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Saved directly to Supabase payment_settings table (ID: 1)!
                  </span>
                )}

                {saveError && (
                  <span className="text-xs font-bold text-rose-400 flex items-center gap-1.5 animate-in fade-in">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    Supabase Error: {saveError}
                  </span>
                )}
              </div>
            </form>
          </div>

          {/* Webhook Endpoint & Integration URL Box */}
          <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
              <Zap className="w-5 h-5 text-emerald-400" />
              <h3 className="text-base font-bold text-white">Automated Webhook Endpoint</h3>
            </div>

            <p className="text-xs text-slate-300">
              Provide this Webhook Callback URL in your Payment Gateway dashboard (Razorpay, Cashfree, PhonePe, UPI Gateway, EkQR, PayTM):
            </p>

            <div className="flex items-center gap-2 p-3 bg-[#141e28] border border-slate-700 rounded-xl font-mono text-xs text-emerald-400 overflow-x-auto">
              <span className="text-slate-500 font-bold select-none">POST</span>
              <span className="truncate flex-1 select-all">{webhookUrl}</span>
              <button
                onClick={() => handleCopy(webhookUrl, 'url')}
                className="px-2.5 py-1 rounded bg-slate-800 text-slate-200 hover:text-white border border-slate-700 shrink-0 flex items-center gap-1 cursor-pointer"
              >
                {copiedField === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedField === 'url' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                <span className="text-slate-400 text-[11px] block">Expected Payload Fields</span>
                <code className="text-slate-200 font-mono text-[11px] block mt-1">
                  order_id, user_id, amount, utr, status
                </code>
              </div>
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
                <span className="text-slate-400 text-[11px] block">Auto-Verification Trigger</span>
                <span className="text-emerald-400 font-semibold text-[11px] block mt-1">
                  Status = SUCCESS auto-credits wallet_balance
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Dynamic QR Preview & Webhook Simulator (1 col) */}
        <div className="space-y-6">
          {/* Dynamic Merchant QR Preview Card */}
          <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-5 shadow-xl text-center space-y-4">
            <div className="flex items-center justify-center gap-2 text-slate-300 text-xs font-bold uppercase tracking-wider">
              <QrCode className="w-4 h-4 text-amber-400" />
              <span>Merchant UPI QR Preview</span>
            </div>

            {/* Generated QR representation */}
            <div className="w-44 h-44 mx-auto bg-white p-3 rounded-2xl shadow-lg flex flex-col items-center justify-center border-4 border-amber-400/40">
              <div className="w-full h-full bg-slate-950 rounded-xl p-2 flex flex-col items-center justify-center relative overflow-hidden">
                <QrCode className="w-28 h-28 text-white" />
                <div className="absolute inset-0 bg-amber-400/10 pointer-events-none" />
                <span className="text-[9px] font-black tracking-widest text-amber-400 uppercase mt-1">
                  RATAN567 PAY
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <div className="font-bold text-white text-sm tracking-wide">{merchantName}</div>
              <div className="font-mono text-xs text-amber-400 font-semibold">{merchantUpiId}</div>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 text-[11px] text-slate-400 space-y-1.5">
              <div className="flex justify-between">
                <span>Currency:</span>
                <span className="text-slate-200 font-bold">INR (₹)</span>
              </div>
              <div className="flex justify-between">
                <span>Note (tn):</span>
                <span className="text-amber-300 font-mono font-semibold truncate max-w-[160px]" title={effectiveTn}>{effectiveTn}</span>
              </div>
              <div className="flex justify-between">
                <span>Mode:</span>
                <span className="text-emerald-400 font-bold">Direct Intent / Dynamic QR</span>
              </div>
            </div>

            <div className="text-left">
              <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
                <span>Generated UPI Intent URI</span>
                <button
                  type="button"
                  onClick={() => handleCopy(sampleUpiUri, 'upiUri')}
                  className="text-amber-400 hover:text-amber-300 font-semibold flex items-center gap-1 cursor-pointer"
                >
                  {copiedField === 'upiUri' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedField === 'upiUri' ? 'Copied' : 'Copy URI'}</span>
                </button>
              </div>
              <div className="p-2 rounded-lg bg-[#141e28] border border-slate-800 font-mono text-[10px] text-emerald-300 break-all select-all">
                {sampleUpiUri}
              </div>
            </div>
          </div>

          {/* Automated Webhook Live Simulator */}
          <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl p-5 shadow-xl space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
              <Radio className="w-4 h-4 text-emerald-400 animate-pulse" />
              <h3 className="text-sm font-bold text-white">Live Webhook Simulator</h3>
            </div>

            <p className="text-[11px] text-slate-400">
              Test end-to-end automated webhook verification and wallet credit with 1 click:
            </p>

            <form onSubmit={handleSimulateWebhook} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Target User Mobile</label>
                <input
                  type="text"
                  value={simMobile}
                  onChange={(e) => setSimMobile(e.target.value)}
                  placeholder="e.g. 7238001800"
                  required
                  className="w-full px-3 py-1.5 bg-[#141e28] border border-slate-700 rounded-lg text-white font-mono text-xs focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">Amount (₹)</label>
                  <input
                    type="number"
                    value={simAmount}
                    onChange={(e) => setSimAmount(e.target.value)}
                    min="1"
                    required
                    className="w-full px-3 py-1.5 bg-[#141e28] border border-slate-700 rounded-lg text-emerald-400 font-mono text-xs focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">Status</label>
                  <select
                    value={simStatus}
                    onChange={(e: any) => setSimStatus(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-[#141e28] border border-slate-700 rounded-lg text-white text-xs focus:outline-none focus:border-amber-400"
                  >
                    <option value="SUCCESS">SUCCESS (Credit)</option>
                    <option value="PENDING">PENDING</option>
                    <option value="FAILED">FAILED</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Order ID</label>
                <input
                  type="text"
                  value={simOrderId}
                  onChange={(e) => setSimOrderId(e.target.value)}
                  className="w-full px-3 py-1.5 bg-[#141e28] border border-slate-700 rounded-lg text-slate-300 font-mono text-[11px] focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">UTR Reference</label>
                <input
                  type="text"
                  value={simUtr}
                  onChange={(e) => setSimUtr(e.target.value)}
                  className="w-full px-3 py-1.5 bg-[#141e28] border border-slate-700 rounded-lg text-slate-300 font-mono text-[11px] focus:outline-none focus:border-amber-400"
                />
              </div>

              <button
                type="submit"
                disabled={isSimulating}
                className="w-full py-2 px-3 text-xs font-bold rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/30 transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{isSimulating ? 'Sending Callback...' : 'Trigger Webhook Callback'}</span>
              </button>
            </form>

            {simulationFeedback && (
              <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-300 flex items-start gap-1.5 animate-in fade-in">
                <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span>{simulationFeedback}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Automated Webhook & Gateway Transaction Logs */}
      <div className="bg-[#0f1720] border border-slate-800/80 rounded-2xl overflow-hidden shadow-xl space-y-3 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-amber-400" />
            <h3 className="text-base font-bold text-white">Automated Webhook & Gateway Transaction Feed</h3>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">
              {webhookLogs.length} events logged
            </span>
          </div>

          <div className="text-xs text-slate-400">
            Real-time automated webhook callbacks from payment aggregators
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left min-w-[750px]">
            <thead className="bg-[#121c26] text-slate-400 uppercase text-[10px] tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-3">Order ID</th>
                <th className="py-2.5 px-3">User / Mobile</th>
                <th className="py-2.5 px-3 text-right">Amount</th>
                <th className="py-2.5 px-3">UTR / Reference</th>
                <th className="py-2.5 px-3 text-center">Status</th>
                <th className="py-2.5 px-3">Source</th>
                <th className="py-2.5 px-3">Received At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 bg-[#0f1720]">
              {webhookLogs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    No webhook events received yet. Use the simulator above to test automated callbacks.
                  </td>
                </tr>
              ) : (
                webhookLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-3 font-mono font-bold text-amber-400">
                      {log.orderId}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-200">
                      {log.mobile || log.userId || 'Player'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-emerald-400">
                      ₹ {log.amount}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-400 text-[11px]">
                      {log.utr || '—'}
                    </td>
                    <td className="py-3 px-3 text-center">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        log.status === 'SUCCESS' ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' :
                        log.status === 'PENDING' ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' :
                        'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                      }`}>
                        {log.status}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-slate-800 text-slate-400">
                        {log.source}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-400 text-[11px]">
                      {new Date(log.receivedAt).toLocaleTimeString('en-IN', { hour12: true, hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
