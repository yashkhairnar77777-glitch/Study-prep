import React, { useState, useEffect } from 'react';
import {
  CreditCard,
  Sparkles,
  Crown,
  CheckCircle2,
  Clock,
  XCircle,
  Tag,
  ArrowUpRight,
  RefreshCw,
  History,
  Users,
  Activity,
  ShieldCheck,
} from 'lucide-react';
import {
  UserProfile,
  PaymentRequest,
  PaymentOrder,
  CouponRedemption,
  PlanConfig,
  MerchantPaymentConfig,
  ProductId,
  ProductPlanConfig,
  EntitlementSummary,
} from '../types';
import { subscriptionService } from '../lib/subscriptionService';
import { UpiPaymentModal } from './UpiPaymentModal';

interface StudentSubscriptionViewProps {
  userProfile: UserProfile;
  activeProductId?: ProductId;
  onNavigateToPricing: () => void;
  onNavigateToFamily?: () => void;
}

export const StudentSubscriptionView: React.FC<StudentSubscriptionViewProps> = ({
  userProfile,
  activeProductId = 'school',
  onNavigateToPricing,
  onNavigateToFamily,
}) => {
  const [entitlements, setEntitlements] = useState<EntitlementSummary | null>(null);
  const [productPlans, setProductPlans] = useState<ProductPlanConfig[]>([]);
  const [familyDiscountPercent, setFamilyDiscountPercent] = useState<number>(25);
  const [requests, setRequests] = useState<PaymentRequest[]>([]);
  const [orders, setOrders] = useState<PaymentOrder[]>([]);
  const [redemptions, setRedemptions] = useState<CouponRedemption[]>([]);
  const [allPlans, setAllPlans] = useState<PlanConfig[]>([]);
  const [merchantConfig, setMerchantConfig] = useState<MerchantPaymentConfig | undefined>(undefined);
  const [loading, setLoading] = useState(true);

  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false);
  const [targetProductIds, setTargetProductIds] = useState<ProductId[]>([activeProductId]);

  const studentEmail = (userProfile.email || '').trim();

  const loadData = async () => {
    setLoading(true);
    try {
      const [entResult, reqResult, catResult] = await Promise.allSettled([
        subscriptionService.getEntitlements(studentEmail || undefined, activeProductId),
        subscriptionService.getMyRequests(studentEmail || undefined),
        subscriptionService.getBillingCatalog(),
      ]);

      if (entResult.status === 'fulfilled') {
        setEntitlements(entResult.value.entitlements);
      }
      if (reqResult.status === 'fulfilled') {
        setRequests(reqResult.value.requests);
        setOrders(reqResult.value.orders || []);
        setRedemptions(reqResult.value.redemptions);
      } else {
        setRequests([]);
        setOrders([]);
        setRedemptions([]);
      }
      if (catResult.status === 'fulfilled') {
        setAllPlans(catResult.value.legacyPlans || []);
        setProductPlans(catResult.value.products || []);
        setFamilyDiscountPercent(catResult.value.familyDiscountPercent ?? 25);
        setMerchantConfig(catResult.value.merchantConfig as MerchantPaymentConfig);
      }
    } catch {
      // Handled by empty entitlement/request state
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [studentEmail, activeProductId]);

  const activeEntitlement = entitlements?.products?.[activeProductId];
  const family = entitlements?.family || null;

  const formatExpiry = (expiresAt?: number) => {
    if (!expiresAt || expiresAt === 0) return 'Lifetime (Free Forever)';
    const date = new Date(expiresAt);
    const diffDays = Math.ceil((expiresAt - Date.now()) / (1000 * 60 * 60 * 24));
    if (diffDays <= 0) return 'Expired';
    return `${date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} (${diffDays}d left)`;
  };

  const formatTimestamp = (ts: number) => {
    return new Date(ts).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const usageMeters = activeEntitlement
    ? [
        {
          label: 'AI Tutor / Solver Queries Today',
          used: activeEntitlement.usage.aiRequestsToday,
          limit: activeEntitlement.limits.aiRequestsPerDay,
        },
        {
          label: 'Notes Generations Today',
          used: activeEntitlement.usage.notesToday,
          limit: activeEntitlement.limits.notesGenerationsPerDay,
        },
        {
          label: 'Flashcards Generations Today',
          used: activeEntitlement.usage.flashcardsToday,
          limit: activeEntitlement.limits.flashcardsGenerationsPerDay,
        },
        {
          label: 'Mock Tests This Month',
          used: activeEntitlement.usage.testsThisMonth,
          limit: activeEntitlement.limits.testsGenerationsPerMonth,
        },
        {
          label: 'Answer Evaluations Today',
          used: activeEntitlement.usage.answerEvaluationsToday,
          limit: activeEntitlement.limits.answerEvaluationsPerDay,
        },
        {
          label: 'File & Photo Uploads Today',
          used: activeEntitlement.usage.fileUploadsToday,
          limit: activeEntitlement.limits.fileUploadsPerDay,
        },
      ]
    : [];

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 md:p-8">
      <div className="max-w-5xl mx-auto space-y-8 pb-16">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-800">
              <CreditCard className="w-3.5 h-3.5" />
              <span>Entitlements, Usage & Billing Center</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mt-2">
              My Subscription & Quotas
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              Account:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {studentEmail || 'Guest Session (Local)'}
              </strong>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onNavigateToPricing}
              className="px-4 py-2.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white shadow-md transition-all active:scale-95 cursor-pointer flex items-center gap-1.5"
            >
              <span>Compare Product Plans</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Active Entitlements Across All 4 Products */}
        <div className="space-y-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Crown className="w-5 h-5 text-amber-500" />
            <span>Your 4 ORYQEN Product Entitlements</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {(['upsc', 'neet', 'jee', 'school'] as ProductId[]).map(pid => {
              const ent = entitlements?.products?.[pid];
              const isPremium = ent?.tier === 'premium' && ent?.status === 'active';
              const isGoalActive = pid === activeProductId;

              return (
                <div
                  key={pid}
                  className={`p-4 rounded-2xl border flex flex-col justify-between space-y-3 ${
                    isGoalActive
                      ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                        {ent?.productName || pid.toUpperCase()}
                      </span>
                      <span
                        className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                          isPremium
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {isPremium ? 'Premium' : 'Free'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Source:{' '}
                      <strong className="capitalize text-slate-700 dark:text-slate-300">
                        {(ent?.source || 'free_tier').replace('_', ' ')}
                      </strong>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Expiry: <strong>{formatExpiry(ent?.expiresAt)}</strong>
                    </div>
                  </div>

                  {!isPremium ? (
                    <button
                      type="button"
                      onClick={() => {
                        setTargetProductIds([pid]);
                        setCheckoutModalOpen(true);
                      }}
                      className="w-full py-2 rounded-xl text-[11px] font-bold bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
                    >
                      Upgrade {pid.toUpperCase()}
                    </button>
                  ) : (
                    <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{ent?.limits.aiRequestsPerDay} AI reqs / day active</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Live Usage Meters for Active Goal Product */}
        {activeEntitlement && (
          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Activity className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                  <span>Live Usage Counters — {activeEntitlement.productName}</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Server-enforced fair-usage counters isolated to your personal account.
                </p>
              </div>
              <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
                {activeEntitlement.tier.toUpperCase()} TIER
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {usageMeters.map(meter => {
                const pct =
                  meter.limit > 0
                    ? Math.min(100, Math.round((meter.used / meter.limit) * 100))
                    : 0;
                const nearCap = pct >= 85;
                return (
                  <div
                    key={meter.label}
                    className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {meter.label}
                      </span>
                      <span
                        className={`font-mono font-bold ${
                          nearCap ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {meter.used} / {meter.limit}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          nearCap ? 'bg-rose-500' : 'bg-indigo-600'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Two-Member Family Plan Status Banner */}
        <div className="p-6 rounded-3xl bg-gradient-to-r from-emerald-50 to-indigo-50 dark:from-emerald-950/30 dark:to-indigo-950/30 border border-emerald-200 dark:border-emerald-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
              <Users className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <span>Two-Member Family Plan</span>
              {family && (
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                  {family.memberEmail ? '2 / 2 Seats Active' : '1 / 2 Seats Used'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {family
                ? `Covered Products: ${family.productIds.map(p => p.toUpperCase()).join(', ')} • Owner: ${family.ownerEmail}${
                    family.memberEmail ? ` • Member: ${family.memberEmail}` : ' (1 open invite slot)'
                  }`
                : 'No active 2-member Family Plan yet. Bundle any products for 2 accounts at 25% savings while keeping study history strictly private.'}
            </p>
          </div>

          {onNavigateToFamily && (
            <button
              type="button"
              onClick={onNavigateToFamily}
              className="shrink-0 px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm cursor-pointer"
            >
              Manage Family Plan
            </button>
          )}
        </div>

        {/* Server Orders + UPI Payment History */}
        <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <History className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                <span>UPI Payment Requests & Server Orders</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Server-locked order records ({orders.length}) and bank UTR verification requests ({requests.length}).
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setTargetProductIds([activeProductId]);
                setCheckoutModalOpen(true);
              }}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              New Payment Request
            </button>
          </div>

          {requests.length === 0 ? (
            <div className="p-8 text-center rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-800 space-y-2">
              <CreditCard className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                No payment requests submitted yet.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                    <th className="p-3 font-bold text-slate-600 dark:text-slate-400">Request / Order ID</th>
                    <th className="p-3 font-bold text-slate-600 dark:text-slate-400">Products</th>
                    <th className="p-3 font-bold text-slate-600 dark:text-slate-400">Amount</th>
                    <th className="p-3 font-bold text-slate-600 dark:text-slate-400">UTR / Ref</th>
                    <th className="p-3 font-bold text-slate-600 dark:text-slate-400">Submitted At</th>
                    <th className="p-3 font-bold text-slate-600 dark:text-slate-400">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {requests.map(req => (
                    <tr key={req.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/20">
                      <td className="p-3">
                        <div className="font-mono font-bold text-slate-900 dark:text-white">
                          {req.id}
                        </div>
                        {req.orderId && (
                          <div className="font-mono text-[10px] text-slate-400">{req.orderId}</div>
                        )}
                      </td>
                      <td className="p-3">
                        <span className="font-bold text-indigo-600 dark:text-indigo-400 uppercase">
                          {(req.approvedProductIds || req.productIds || [req.approvedPlan || req.plan]).join(', ')}
                        </span>{' '}
                        <span className="text-slate-400 capitalize">({req.duration})</span>
                        {req.isFamilyBundle && (
                          <span className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                            2-Seat Family
                          </span>
                        )}
                      </td>
                      <td className="p-3 font-semibold text-slate-900 dark:text-white">
                        ₹{req.amount}
                      </td>
                      <td className="p-3 font-mono text-slate-600 dark:text-slate-300">
                        {req.utrNumber}
                      </td>
                      <td className="p-3 text-slate-500">{formatTimestamp(req.submittedAt)}</td>
                      <td className="p-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                            req.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                              : req.status === 'rejected'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                          }`}
                        >
                          {req.status === 'approved' && <CheckCircle2 className="w-3 h-3" />}
                          {req.status === 'rejected' && <XCircle className="w-3 h-3" />}
                          {req.status === 'pending' && <Clock className="w-3 h-3" />}
                          {req.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Redeemed Coupons History */}
        {redemptions.length > 0 && (
          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Tag className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <span>Redeemed Coupons</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {redemptions.map(red => (
                <div
                  key={red.id}
                  className="p-3 rounded-2xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/40 flex items-center justify-between text-xs"
                >
                  <div>
                    <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                      {red.couponCode}
                    </span>
                    <p className="text-[11px] text-slate-500">
                      Granted {red.planGranted?.toUpperCase()} ({red.durationDaysGranted || 30} days)
                    </p>
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {formatTimestamp(red.redeemedAt)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
          <span>Every AI request checks your server-side entitlement and daily quota in real time.</span>
        </div>
      </div>

      {/* UPI Checkout Modal */}
      <UpiPaymentModal
        isOpen={checkoutModalOpen}
        onClose={() => setCheckoutModalOpen(false)}
        userProfile={userProfile}
        initialPlan="pro"
        plans={allPlans}
        productPlans={productPlans}
        initialProductIds={targetProductIds}
        familyDiscountPercent={familyDiscountPercent}
        merchantConfig={merchantConfig}
        onSuccess={() => {
          void loadData();
        }}
        onNavigateToMySubscription={loadData}
      />
    </div>
  );
};
