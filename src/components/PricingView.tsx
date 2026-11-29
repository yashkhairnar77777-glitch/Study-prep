import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  Check,
  ShieldCheck,
  ArrowRight,
  Crown,
  Gift,
  QrCode,
  Info,
  Clock,
  Users,
  Landmark,
  Stethoscope,
  Atom,
  BookOpen,
} from 'lucide-react';
import {
  SubscriptionTier,
  BillingDuration,
  PlanConfig,
  UserProfile,
  MerchantPaymentConfig,
  ProductId,
  ProductPlanConfig,
  EntitlementSummary,
} from '../types';
import { subscriptionService } from '../lib/subscriptionService';
import { storage } from '../lib/storage';
import { UpiPaymentModal } from './UpiPaymentModal';

interface PricingViewProps {
  onBackToDashboard: () => void;
  userProfile: UserProfile;
  activeProductId?: ProductId;
  onNavigateToMySubscription: () => void;
  onNavigateToFamily?: () => void;
  onProfileUpdated?: (updatedProfile: UserProfile) => void;
}

const PRODUCT_ICONS: Record<ProductId, React.ComponentType<{ className?: string }>> = {
  upsc: Landmark,
  neet: Stethoscope,
  jee: Atom,
  school: BookOpen,
};

export const PricingView: React.FC<PricingViewProps> = ({
  onBackToDashboard,
  userProfile,
  activeProductId = 'school',
  onNavigateToMySubscription,
  onNavigateToFamily,
  onProfileUpdated,
}) => {
  const [billingCycle, setBillingCycle] = useState<BillingDuration>('monthly');
  const [plans, setPlans] = useState<PlanConfig[]>([]);
  const [productPlans, setProductPlans] = useState<ProductPlanConfig[]>([]);
  const [familyDiscountPercent, setFamilyDiscountPercent] = useState<number>(25);
  const [entitlements, setEntitlements] = useState<EntitlementSummary | null>(null);
  const [merchantConfig, setMerchantConfig] = useState<MerchantPaymentConfig | undefined>(undefined);
  const [loading, setLoading] = useState(true);

  // Family bundle builder state
  const [familyBundleProducts, setFamilyBundleProducts] = useState<ProductId[]>([activeProductId]);

  // Modal checkout state
  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false);
  const [checkoutTargetPlan, setCheckoutTargetPlan] = useState<SubscriptionTier>('pro');
  const [checkoutProductIds, setCheckoutProductIds] = useState<ProductId[]>([activeProductId]);
  const [checkoutFamilyBundle, setCheckoutFamilyBundle] = useState<boolean>(false);
  const [checkoutInitialCoupon, setCheckoutInitialCoupon] = useState<string>('');

  // Coupon inline input
  const [quickCoupon, setQuickCoupon] = useState('');
  const [couponStatus, setCouponStatus] = useState<{
    success?: boolean;
    message?: string;
  } | null>(null);

  useEffect(() => {
    void loadSubscriptionData();
  }, [userProfile.email, activeProductId]);

  const loadSubscriptionData = async () => {
    setLoading(true);
    try {
      const [catalogRes, entRes] = await Promise.all([
        subscriptionService.getBillingCatalog(),
        subscriptionService.getEntitlements(userProfile.email, activeProductId),
      ]);
      setProductPlans(catalogRes.products || []);
      setPlans(catalogRes.legacyPlans || []);
      setFamilyDiscountPercent(catalogRes.familyDiscountPercent ?? 25);
      setMerchantConfig(catalogRes.merchantConfig as MerchantPaymentConfig);
      setEntitlements(entRes.entitlements);
    } catch (err) {
      console.warn('Failed to load billing catalog:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenProductCheckout = (productId: ProductId) => {
    setCheckoutTargetPlan('pro');
    setCheckoutProductIds([productId]);
    setCheckoutFamilyBundle(false);
    setCheckoutInitialCoupon('');
    setCheckoutModalOpen(true);
  };

  const handleOpenFamilyCheckout = () => {
    const selected = familyBundleProducts.length > 0 ? familyBundleProducts : [activeProductId];
    setCheckoutTargetPlan('pro');
    setCheckoutProductIds(selected);
    setCheckoutFamilyBundle(true);
    setCheckoutInitialCoupon('');
    setCheckoutModalOpen(true);
  };

  const toggleFamilyProduct = (pid: ProductId) => {
    setFamilyBundleProducts(prev => {
      if (prev.includes(pid)) {
        if (prev.length === 1) return prev;
        return prev.filter(id => id !== pid);
      }
      return [...prev, pid];
    });
  };

  const handleApplyQuickCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = quickCoupon.trim().toUpperCase();
    if (!code) return;

    try {
      const val = await subscriptionService.validateCoupon(
        code,
        userProfile.email || 'student@oryqen.ai'
      );
      if (!val || !val.isValid) {
        setCouponStatus({
          success: false,
          message: val?.reason || val?.error || 'Invalid or expired coupon code.',
        });
      } else {
        if (val.isFreeAccess || val.freePlan) {
          const res = await subscriptionService.redeemCoupon(
            code,
            userProfile.email || 'student@oryqen.ai',
            userProfile.name,
            undefined,
            activeProductId
          );
          const grantedPlan = res.planGranted || val.freePlan || 'plus';
          setCouponStatus({
            success: true,
            message: `Activated ${grantedPlan.toUpperCase()} access for ${
              res.durationDaysGranted || val.durationDays || 30
            } days!`,
          });
          setQuickCoupon('');
          await loadSubscriptionData();
          if (onProfileUpdated) {
            onProfileUpdated({ ...userProfile, subscriptionTier: grantedPlan });
          }
        } else {
          setCheckoutInitialCoupon(code);
          setCheckoutProductIds([activeProductId]);
          setCheckoutFamilyBundle(false);
          setCouponStatus({
            success: true,
            message: `Discount coupon ${code} verified! Opening checkout...`,
          });
          setTimeout(() => {
            setCheckoutTargetPlan('pro');
            setCheckoutModalOpen(true);
          }, 500);
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Coupon check failed';
      setCouponStatus({ success: false, message: msg });
    }
  };

  // Family bundle live estimate
  const familyPerSeatPrice = familyBundleProducts.reduce((sum, pid) => {
    const prod = productPlans.find(p => p.id === pid);
    if (!prod) return sum;
    return sum + (billingCycle === 'yearly' ? prod.yearlyPrice : prod.monthlyPrice);
  }, 0);
  const familyRetailTwoSeats = familyPerSeatPrice * 2;
  const familyDiscountAmount = Math.round((familyRetailTwoSeats * familyDiscountPercent) / 100);
  const familyBundleFinal = Math.max(0, familyRetailTwoSeats - familyDiscountAmount);

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 md:p-8">
      <div className="max-w-6xl mx-auto space-y-10 pb-16">
        {/* Header Section */}
        <div className="text-center max-w-3xl mx-auto space-y-3.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-800">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Four Specialized Learning Products • Independent Plans & 2-Seat Family Bundle</span>
          </div>

          <h1 className="font-display text-3xl sm:text-4xl md:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Subscribe Only to the Exam Path You Need
          </h1>

          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300">
            Every ORYQEN product (<strong className="text-indigo-600 dark:text-indigo-400">Civil Services, Medical, Engineering, School</strong>) includes a Free tier forever and an independent Premium tier. Or bundle any paths for 2 accounts with the Family Plan.
          </p>

          {/* Billing Switch */}
          <div className="pt-3 flex items-center justify-center gap-4">
            <span
              className={`text-xs font-bold transition-colors ${
                billingCycle === 'monthly' ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500'
              }`}
            >
              Monthly Billing
            </span>

            <button
              type="button"
              onClick={() => setBillingCycle(c => (c === 'monthly' ? 'yearly' : 'monthly'))}
              className="w-13 h-7 bg-indigo-600 rounded-full p-1 transition-colors relative cursor-pointer shadow-inner"
              aria-label="Toggle billing frequency"
            >
              <div
                className={`w-5 h-5 rounded-full bg-white shadow-md transition-transform duration-200 ${
                  billingCycle === 'yearly' ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>

            <span
              className={`text-xs font-bold transition-colors ${
                billingCycle === 'yearly' ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500'
              } flex items-center gap-1.5`}
            >
              <span>Annual Billing</span>
              <span className="text-[10px] font-extrabold bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded-full border border-emerald-300 dark:border-emerald-800">
                Save ~16%
              </span>
            </span>
          </div>

          <div className="flex items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onNavigateToMySubscription}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              View Active Entitlements & Usage Quotas →
            </button>
          </div>
        </div>

        {/* 4 Independent Product Cards */}
        {loading && productPlans.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {[1, 2, 3, 4].map(n => (
              <div
                key={n}
                className="h-72 rounded-3xl bg-slate-100 dark:bg-slate-800/50 animate-pulse border border-slate-200 dark:border-slate-800"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {productPlans.map(prod => {
              const Icon = PRODUCT_ICONS[prod.id] || BookOpen;
              const price = billingCycle === 'yearly' ? prod.yearlyPrice : prod.monthlyPrice;
              const periodLabel = billingCycle === 'yearly' ? 'per year' : 'per month';
              const ent = entitlements?.products?.[prod.id];
              const isPremium = ent?.tier === 'premium' && ent?.status === 'active';
              const isCurrentGoalProduct = prod.id === activeProductId;

              return (
                <div
                  key={prod.id}
                  className={`relative rounded-3xl p-6 flex flex-col justify-between transition-all ${
                    isCurrentGoalProduct
                      ? 'border-2 border-indigo-500 bg-white dark:bg-slate-900 shadow-lg shadow-indigo-500/10'
                      : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                          <Icon className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                              {prod.name}
                            </h2>
                            {isCurrentGoalProduct && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800">
                                ACTIVE GOAL
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {prod.tagline}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`shrink-0 px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase ${
                          isPremium
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {isPremium
                          ? ent?.source === 'family_plan'
                            ? 'FAMILY PREMIUM'
                            : 'PREMIUM'
                          : 'FREE TIER'}
                      </span>
                    </div>

                    {/* Price & Quota Split */}
                    <div className="grid grid-cols-2 gap-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60">
                      <div>
                        <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          Free Forever Limits
                        </div>
                        <div className="mt-1 space-y-0.5 text-[11px] text-slate-700 dark:text-slate-300">
                          <div>{prod.freeLimits.aiRequestsPerDay} AI queries / day</div>
                          <div>{prod.freeLimits.notesGenerationsPerDay} notes / day</div>
                          <div>{prod.freeLimits.testsGenerationsPerMonth} mocks / month</div>
                        </div>
                      </div>
                      <div className="border-l border-slate-200 dark:border-slate-700 pl-3">
                        <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                          Premium (₹{price} / {periodLabel})
                        </div>
                        <div className="mt-1 space-y-0.5 text-[11px] text-slate-800 dark:text-slate-200 font-medium">
                          <div>{prod.premiumLimits.aiRequestsPerDay} AI queries / day</div>
                          <div>{prod.premiumLimits.notesGenerationsPerDay} notes / day</div>
                          <div>{prod.premiumLimits.testsGenerationsPerMonth} mocks / month</div>
                        </div>
                      </div>
                    </div>

                    {/* Premium Features */}
                    <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                      {prod.premiumFeatures.map((feat, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="pt-5 mt-5 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2.5">
                    {isPremium ? (
                      <button
                        type="button"
                        onClick={onNavigateToMySubscription}
                        className="flex-1 py-2.5 px-4 rounded-xl font-bold text-xs bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer"
                      >
                        Manage Active Entitlement
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleOpenProductCheckout(prod.id)}
                        className="flex-1 py-2.5 px-4 rounded-xl font-bold text-xs bg-indigo-600 hover:bg-indigo-500 text-white shadow-md transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-2"
                      >
                        <Crown className="w-3.5 h-3.5 text-amber-300" />
                        <span>
                          Unlock {prod.shortLabel} Premium (₹{price})
                        </span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={onBackToDashboard}
                      className="px-3.5 py-2.5 rounded-xl font-semibold text-xs bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Continue Free
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Two-Member Family Plan Builder */}
        <div className="rounded-3xl p-6 sm:p-8 bg-gradient-to-br from-emerald-50 via-white to-indigo-50 dark:from-emerald-950/30 dark:via-slate-900 dark:to-indigo-950/30 border-2 border-emerald-400/60 dark:border-emerald-700/60 shadow-lg space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                <Users className="w-3.5 h-3.5" />
                <span>Two-Member Family Plan • {familyDiscountPercent}% Bundle Savings</span>
              </div>
              <h2 className="font-display text-2xl font-extrabold text-slate-900 dark:text-white">
                Share Subscription Entitlements Across 2 Separate Accounts
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
                Strict 2-seat cap (1 owner + 1 invited member). Both learners keep separate Google logins, independent active goals (e.g., UPSC + Class 9 School), private chat/notes history, and separate daily AI quotas.
              </p>
            </div>

            {onNavigateToFamily && (
              <button
                type="button"
                onClick={onNavigateToFamily}
                className="shrink-0 px-4 py-2.5 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white hover:bg-slate-50 cursor-pointer"
              >
                Manage Family Seats & Invites →
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {productPlans.map(prod => {
              const checked = familyBundleProducts.includes(prod.id);
              const price = billingCycle === 'yearly' ? prod.yearlyPrice : prod.monthlyPrice;
              return (
                <button
                  key={prod.id}
                  type="button"
                  onClick={() => toggleFamilyProduct(prod.id)}
                  className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                    checked
                      ? 'border-emerald-600 bg-white dark:bg-slate-900 ring-2 ring-emerald-500/20'
                      : 'border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                      {prod.shortLabel}
                    </span>
                    <div
                      className={`w-4.5 h-4.5 rounded flex items-center justify-center ${
                        checked
                          ? 'bg-emerald-600 text-white'
                          : 'border border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    ₹{price}/{billingCycle === 'yearly' ? 'yr' : 'mo'} per seat
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="space-y-0.5 text-center sm:text-left">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                2 Seats × {familyBundleProducts.map(p => p.toUpperCase()).join(' + ')} ({billingCycle})
              </div>
              <div className="flex items-baseline gap-2 justify-center sm:justify-start">
                <span className="font-display text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
                  ₹{familyBundleFinal}
                </span>
                <span className="text-xs text-slate-400 line-through">
                  ₹{familyRetailTwoSeats}
                </span>
                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  Save ₹{familyDiscountAmount} ({familyDiscountPercent}% off)
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleOpenFamilyCheckout}
              className="w-full sm:w-auto px-6 py-3 rounded-xl font-bold text-xs bg-emerald-600 hover:bg-emerald-500 text-white shadow-md transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-2"
            >
              <Users className="w-4 h-4" />
              <span>Get 2-Seat Family Bundle (₹{familyBundleFinal})</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Quick Coupon Redemption Bar */}
        <div className="p-6 rounded-3xl bg-gradient-to-r from-indigo-50 via-purple-50 to-pink-50 dark:from-indigo-950/40 dark:via-purple-950/30 dark:to-slate-900 border border-indigo-200/80 dark:border-indigo-800/60 shadow-sm">
          <div className="flex flex-col md:flex-row items-center justify-between gap-5">
            <div className="flex items-center gap-4 text-center md:text-left">
              <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-md">
                <Gift className="w-6 h-6" />
              </div>
              <div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white">
                  Have an Access Voucher, Scholarship Pass, or Referral Code?
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Enter your promotional voucher or scholarship code for immediate free access or checkout discounts.
                </p>
              </div>
            </div>

            <form
              onSubmit={handleApplyQuickCoupon}
              className="flex flex-col sm:flex-row items-center gap-2.5 w-full md:w-auto"
            >
              <input
                type="text"
                placeholder="Enter Promo or Voucher Code"
                value={quickCoupon}
                onChange={e => setQuickCoupon(e.target.value.toUpperCase())}
                className="w-full sm:w-56 px-3.5 py-2.5 rounded-xl text-xs font-mono uppercase tracking-wider bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-xs"
              />
              <button
                type="submit"
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white shadow-md transition-colors cursor-pointer shrink-0"
              >
                Redeem Code
              </button>
            </form>
          </div>

          {couponStatus && (
            <div
              className={`mt-3 p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                couponStatus.success
                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800'
                  : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-800'
              }`}
            >
              {couponStatus.success ? (
                <Check className="w-4 h-4 text-emerald-600" />
              ) : (
                <Info className="w-4 h-4 text-rose-600" />
              )}
              <span>{couponStatus.message}</span>
            </div>
          )}
        </div>

        {/* Guarantees Footer */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-bold text-xs">
              <ShieldCheck className="w-4 h-4" />
              <span>Zero Data Loss Policy</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              When a paid plan expires, your notes, flashcards, chats, and mock test scores remain preserved in your account.
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-bold text-xs">
              <QrCode className="w-4 h-4" />
              <span>Server-Verified UPI Orders</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Every checkout order locks its payable price and bundle discount server-side and checks UTR uniqueness.
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-bold text-xs">
              <Clock className="w-4 h-4" />
              <span>Fast Admin Approval</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Payments are verified against merchant bank statements promptly. Track orders and entitlements in My Subscription.
            </p>
          </div>
        </div>
      </div>

      {/* Checkout UPI Modal */}
      <UpiPaymentModal
        isOpen={checkoutModalOpen}
        onClose={() => setCheckoutModalOpen(false)}
        userProfile={userProfile}
        initialPlan={checkoutTargetPlan}
        initialDuration={billingCycle}
        initialCouponCode={checkoutInitialCoupon}
        plans={plans}
        productPlans={productPlans}
        initialProductIds={checkoutProductIds}
        initialIsFamilyBundle={checkoutFamilyBundle}
        familyDiscountPercent={familyDiscountPercent}
        merchantConfig={merchantConfig}
        onSuccess={() => {
          void loadSubscriptionData();
          const updated = storage.getProfile();
          if (onProfileUpdated) onProfileUpdated(updated);
        }}
        onNavigateToMySubscription={onNavigateToMySubscription}
      />
    </div>
  );
};
