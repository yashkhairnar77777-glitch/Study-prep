import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Copy,
  Check,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  AlertCircle,
  Upload,
  ArrowRight,
  Sparkles,
  Crown,
  FileCheck,
  Tag,
  Smartphone,
  Eye,
  Users,
  Layers,
} from 'lucide-react';
import {
  SubscriptionTier,
  BillingDuration,
  UserProfile,
  PlanConfig,
  MerchantPaymentConfig,
  ProductId,
  ProductPlanConfig,
  PaymentOrder,
} from '../types';
import { subscriptionService } from '../lib/subscriptionService';
import { copyToClipboard } from '../lib/clipboard';

interface UpiPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: UserProfile;
  initialPlan?: SubscriptionTier;
  initialDuration?: BillingDuration;
  initialCouponCode?: string;
  plans: PlanConfig[];
  productPlans?: ProductPlanConfig[];
  initialProductIds?: ProductId[];
  initialIsFamilyBundle?: boolean;
  familyDiscountPercent?: number;
  merchantConfig?: MerchantPaymentConfig;
  onSuccess: () => void;
  onNavigateToMySubscription: () => void;
}

const DEFAULT_PRODUCT_OPTIONS: Array<{ id: ProductId; name: string; monthlyPrice: number; yearlyPrice: number }> = [
  { id: 'upsc', name: 'ORYQEN Civil Services (UPSC)', monthlyPrice: 249, yearlyPrice: 2499 },
  { id: 'neet', name: 'ORYQEN Medical (NEET)', monthlyPrice: 179, yearlyPrice: 1799 },
  { id: 'jee', name: 'ORYQEN Engineering (JEE)', monthlyPrice: 179, yearlyPrice: 1799 },
  { id: 'school', name: 'ORYQEN School (Classes 5–10)', monthlyPrice: 99, yearlyPrice: 999 },
];

export const UpiPaymentModal: React.FC<UpiPaymentModalProps> = ({
  isOpen,
  onClose,
  userProfile,
  initialPlan = 'pro',
  initialDuration = 'monthly',
  initialCouponCode,
  plans,
  productPlans,
  initialProductIds,
  initialIsFamilyBundle = false,
  familyDiscountPercent = 25,
  merchantConfig,
  onSuccess,
  onNavigateToMySubscription,
}) => {
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionTier>(initialPlan);
  const [selectedDuration, setSelectedDuration] = useState<BillingDuration>(initialDuration);
  const [selectedProductIds, setSelectedProductIds] = useState<ProductId[]>(
    initialProductIds && initialProductIds.length > 0 ? initialProductIds : ['school']
  );
  const [isFamilyBundle, setIsFamilyBundle] = useState<boolean>(initialIsFamilyBundle);

  // Server-generated order (authoritative pricing)
  const [serverOrder, setServerOrder] = useState<PaymentOrder | null>(null);
  const [orderLoading, setOrderLoading] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);

  // Form inputs
  const [studentEmail, setStudentEmail] = useState(userProfile.email || '');
  const [studentName, setStudentName] = useState(userProfile.name || '');
  const [payerUpiId, setPayerUpiId] = useState('');
  const [utrNumber, setUtrNumber] = useState('');
  const [screenshotBase64, setScreenshotBase64] = useState<string | undefined>(undefined);
  const [screenshotName, setScreenshotName] = useState<string | undefined>(undefined);

  // Coupon state
  const [couponCode, setCouponCode] = useState('');
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discountPercent?: number;
    discountAmount?: number;
    freePlan?: SubscriptionTier;
    durationDays?: number;
    description?: string;
  } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [submissionSuccess, setSubmissionSuccess] = useState<{
    requestId: string;
    orderId?: string;
    status: string;
    plan: string;
    productIds: ProductId[];
    isFamilyBundle: boolean;
    amount: number;
  } | null>(null);

  const [showFullQrCard, setShowFullQrCard] = useState<boolean>(false);

  const productCatalog = useMemo(() => {
    if (productPlans && productPlans.length > 0) {
      return productPlans.map(p => ({
        id: p.id,
        name: p.name,
        monthlyPrice: p.monthlyPrice,
        yearlyPrice: p.yearlyPrice,
      }));
    }
    return DEFAULT_PRODUCT_OPTIONS;
  }, [productPlans]);

  // Reset modal state on open
  useEffect(() => {
    if (!isOpen) return;
    if (initialPlan) setSelectedPlan(initialPlan);
    if (initialDuration) setSelectedDuration(initialDuration);
    setSelectedProductIds(
      initialProductIds && initialProductIds.length > 0 ? initialProductIds : ['school']
    );
    setIsFamilyBundle(Boolean(initialIsFamilyBundle));
    setStudentEmail(userProfile.email || '');
    setStudentName(userProfile.name || '');
    setSubmissionSuccess(null);
    setSubmitError(null);
    setOrderError(null);
    setCouponError(null);
    setShowFullQrCard(false);
    setPayerUpiId('');
    setUtrNumber('');
    setScreenshotBase64(undefined);
    setScreenshotName(undefined);
    if (initialCouponCode) {
      setCouponCode(initialCouponCode);
      void handleApplyCoupon(initialCouponCode);
    } else {
      setCouponCode('');
      setAppliedCoupon(null);
    }
  }, [
    initialPlan,
    initialDuration,
    initialProductIds,
    initialIsFamilyBundle,
    userProfile,
    isOpen,
    initialCouponCode,
  ]);

  // Fetch authoritative server-generated PaymentOrder whenever selections change
  useEffect(() => {
    if (!isOpen || submissionSuccess) return;
    if (selectedProductIds.length === 0) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      setOrderLoading(true);
      setOrderError(null);
      try {
        const res = await subscriptionService.createPaymentOrder({
          studentEmail,
          studentName,
          productIds: selectedProductIds,
          isFamilyBundle,
          billingDuration: selectedDuration,
          couponCode: appliedCoupon?.code,
        });
        if (!cancelled) {
          setServerOrder(res.order);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setOrderError(
            err instanceof Error ? err.message : 'Unable to generate server payment order'
          );
        }
      } finally {
        if (!cancelled) setOrderLoading(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    isOpen,
    submissionSuccess,
    selectedProductIds,
    isFamilyBundle,
    selectedDuration,
    appliedCoupon?.code,
    studentEmail,
    studentName,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showFullQrCard) {
          setShowFullQrCard(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, showFullQrCard, onClose]);

  if (!isOpen) return null;

  const toggleProductId = (pid: ProductId) => {
    setSelectedProductIds(prev => {
      if (prev.includes(pid)) {
        if (prev.length === 1) return prev; // Keep at least 1 product selected
        return prev.filter(id => id !== pid);
      }
      return [...prev, pid];
    });
  };

  const merchantUpi = merchantConfig?.merchantUpiId || '';
  const merchantName = merchantConfig?.merchantName || 'ORYQEN Official Merchant';
  const verifiedQrImage = merchantConfig?.qrImageUrl || '';

  // Local fallback computation ONLY while awaiting server order response
  const perSeatSubtotal = selectedProductIds.reduce((sum, pid) => {
    const item = productCatalog.find(p => p.id === pid);
    if (!item) return sum;
    return sum + (selectedDuration === 'yearly' ? item.yearlyPrice : item.monthlyPrice);
  }, 0);
  const estimatedBase = isFamilyBundle ? perSeatSubtotal * 2 : perSeatSubtotal;
  const estimatedFamilyDiscount = isFamilyBundle
    ? Math.round((estimatedBase * familyDiscountPercent) / 100)
    : 0;

  const activePlanFallback = plans.find(p => p.id === selectedPlan);
  const displayBaseAmount =
    serverOrder?.baseAmount ??
    (estimatedBase ||
      (selectedDuration === 'yearly'
        ? activePlanFallback?.yearlyPrice ?? 999
        : activePlanFallback?.monthlyPrice ?? 99));
  const displayFamilyDiscount = serverOrder?.familyDiscountAmount ?? estimatedFamilyDiscount;
  const displayCouponDiscount = serverOrder?.couponDiscountAmount ?? 0;
  const totalDiscount = displayFamilyDiscount + displayCouponDiscount;
  const finalAmount =
    serverOrder?.finalAmount ?? Math.max(0, displayBaseAmount - totalDiscount);

  const upiPayUrl = merchantUpi
    ? `upi://pay?pa=${encodeURIComponent(merchantUpi)}&pn=${encodeURIComponent(
        merchantName
      )}&am=${finalAmount}&cu=INR&tn=${encodeURIComponent(
        `${serverOrder?.orderId || 'ORYQEN'}_${selectedProductIds.join('+').toUpperCase()}`
      )}`
    : '#';

  const handleCopyUpi = () => {
    if (!merchantUpi) return;
    void copyToClipboard(merchantUpi);
    setCopiedUpi(true);
    setTimeout(() => setCopiedUpi(false), 2000);
  };

  const handleApplyCoupon = async (codeToUse?: string) => {
    const code = (codeToUse || couponCode).trim().toUpperCase();
    if (!code) return;

    setValidatingCoupon(true);
    setCouponError(null);

    try {
      const val = await subscriptionService.validateCoupon(code, studentEmail);
      if (!val || !val.isValid) {
        setCouponError(val?.reason || val?.error || 'Invalid or expired coupon code.');
        setAppliedCoupon(null);
      } else {
        const freePlan =
          val.freePlan ||
          val.freePlanGranted ||
          (val.coupon?.type === 'free_pro'
            ? 'pro'
            : val.coupon?.type === 'free_plus'
            ? 'plus'
            : undefined);

        if (freePlan) {
          setSelectedPlan(freePlan);
        }

        setAppliedCoupon({
          code: val.coupon?.code || code,
          discountPercent: val.discountPercent,
          discountAmount: val.discountAmount,
          freePlan,
          durationDays: val.durationDays || val.coupon?.durationDays,
          description:
            val.coupon?.description ||
            (freePlan
              ? `100% Free ${freePlan.toUpperCase()} access for ${val.durationDays || 30} days`
              : 'Discount coupon applied'),
        });
        setCouponError(null);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Coupon check failed';
      setCouponError(msg);
    } finally {
      setValidatingCoupon(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      setSubmitError('Screenshot file size must be under 5MB.');
      return;
    }

    setScreenshotName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setScreenshotBase64(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleInstantCouponRedeem = async () => {
    if (!appliedCoupon) return;
    if (!studentEmail.trim() || !studentEmail.includes('@')) {
      setSubmitError('Please sign in or enter a valid account email address to redeem.');
      return;
    }
    setSubmitting(true);
    setSubmitError(null);

    try {
      const res = await subscriptionService.redeemCoupon(
        appliedCoupon.code,
        studentEmail.trim(),
        studentName.trim() || 'Student',
        appliedCoupon.freePlan || selectedPlan,
        selectedProductIds[0] || 'school'
      );
      const planGranted = res.planGranted || appliedCoupon.freePlan || selectedPlan;
      setSubmissionSuccess({
        requestId: `CPN-${appliedCoupon.code}`,
        status: 'approved',
        plan: planGranted,
        productIds: res.productIdsGranted || selectedProductIds,
        isFamilyBundle: false,
        amount: 0,
      });
      onSuccess();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to redeem coupon';
      setSubmitError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!studentEmail.trim() || !studentEmail.includes('@')) {
      setSubmitError('Please enter a valid registered email address.');
      return;
    }

    const cleanUtr = utrNumber.trim();
    if (!cleanUtr || cleanUtr.length < 8) {
      setSubmitError('Please enter a valid 12-digit UPI Reference / UTR Number.');
      return;
    }

    if (!payerUpiId.trim() || !payerUpiId.includes('@')) {
      setSubmitError('Please enter a valid Payer UPI ID (e.g. name@upi or mobile@upi).');
      return;
    }

    setSubmitting(true);

    try {
      let activeOrder = serverOrder;
      if (!activeOrder) {
        const orderRes = await subscriptionService.createPaymentOrder({
          studentEmail,
          studentName,
          productIds: selectedProductIds,
          isFamilyBundle,
          billingDuration: selectedDuration,
          couponCode: appliedCoupon?.code,
        });
        activeOrder = orderRes.order;
        setServerOrder(activeOrder);
      }

      const res = await subscriptionService.submitUpiPayment({
        orderId: activeOrder.orderId,
        studentEmail,
        studentName,
        payerUpiId: payerUpiId.trim(),
        utrNumber: cleanUtr,
        plan: 'pro',
        productIds: activeOrder.productIds,
        isFamilyBundle: activeOrder.isFamilyBundle,
        duration: activeOrder.billingDuration,
        amount: activeOrder.finalAmount,
        couponCodeApplied: appliedCoupon ? appliedCoupon.code : undefined,
        discountAmount: activeOrder.familyDiscountAmount + activeOrder.couponDiscountAmount,
        screenshotBase64,
      });

      setSubmissionSuccess({
        requestId: res.paymentRequest.id,
        orderId: res.paymentRequest.orderId || activeOrder.orderId,
        status: res.paymentRequest.status,
        plan: res.paymentRequest.plan,
        productIds: res.paymentRequest.productIds || selectedProductIds,
        isFamilyBundle: Boolean(res.paymentRequest.isFamilyBundle),
        amount: res.paymentRequest.amount,
      });
      onSuccess();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Payment submission failed';
      setSubmitError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-sm overflow-y-auto animate-fade-in">
      <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden my-auto">
        {/* Modal Header */}
        <div className="relative p-5 sm:p-6 bg-gradient-to-r from-indigo-900 via-slate-900 to-indigo-950 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
              {isFamilyBundle ? (
                <Users className="w-5 h-5 text-emerald-300" />
              ) : (
                <Crown className="w-5 h-5 text-amber-400" />
              )}
            </div>
            <div>
              <h3 className="text-lg font-bold">
                {submissionSuccess
                  ? 'Payment Request Received'
                  : isFamilyBundle
                  ? '2-Seat Family Plan UPI Checkout'
                  : 'Product Subscription UPI Checkout'}
              </h3>
              <p className="text-xs text-indigo-200/80">
                Server-Verified Order Pricing • Zero Gateway Surcharge
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        {submissionSuccess ? (
          <div className="p-6 sm:p-8 space-y-6 text-center">
            <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-700 mx-auto flex items-center justify-center text-emerald-600 dark:text-emerald-400 shadow-lg shadow-emerald-500/20">
              <FileCheck className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <span className="inline-block px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                {submissionSuccess.status === 'approved' ? 'Instant Activation' : 'Pending Bank Verification'}
              </span>
              <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
                {submissionSuccess.status === 'approved'
                  ? 'Your Subscription is Active!'
                  : 'Payment Request Submitted Successfully!'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                {submissionSuccess.status === 'approved'
                  ? `Access unlocked for ${submissionSuccess.productIds.map(p => p.toUpperCase()).join(', ')}.`
                  : 'Our administrator will verify the UTR against bank records and activate your selected ORYQEN product entitlements promptly.'}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-left space-y-2 text-xs">
              {submissionSuccess.orderId && (
                <div className="flex justify-between py-1 border-b border-slate-200/60 dark:border-slate-700">
                  <span className="text-slate-500 dark:text-slate-400">Server Order ID:</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {submissionSuccess.orderId}
                  </span>
                </div>
              )}
              <div className="flex justify-between py-1 border-b border-slate-200/60 dark:border-slate-700">
                <span className="text-slate-500 dark:text-slate-400">Request Reference:</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">
                  {submissionSuccess.requestId}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-200/60 dark:border-slate-700">
                <span className="text-slate-500 dark:text-slate-400">Products Covered:</span>
                <span className="font-bold text-indigo-600 dark:text-indigo-400 uppercase">
                  {submissionSuccess.productIds.join(', ')}
                  {submissionSuccess.isFamilyBundle ? ' (2-Seat Family)' : ''}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500 dark:text-slate-400">Server-Locked Amount:</span>
                <span className="font-bold text-slate-900 dark:text-white">
                  ₹{submissionSuccess.amount}
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateToMySubscription();
                }}
                className="flex-1 py-3 px-4 rounded-xl font-bold text-xs bg-indigo-600 hover:bg-indigo-500 text-white shadow-md transition-transform active:scale-95 cursor-pointer"
              >
                Go to My Subscription
              </button>
              <button
                type="button"
                onClick={onClose}
                className="py-3 px-4 rounded-xl font-bold text-xs bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmitPayment} className="p-5 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto">
            {/* Step 1: Select Products & Family Bundle */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  1. Select ORYQEN Product(s) & Billing Cycle
                </label>
                {serverOrder && (
                  <span className="text-[11px] font-mono font-bold text-indigo-600 dark:text-indigo-400">
                    Order: {serverOrder.orderId}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {productCatalog.map(prod => {
                  const selected = selectedProductIds.includes(prod.id);
                  const unitPrice = selectedDuration === 'yearly' ? prod.yearlyPrice : prod.monthlyPrice;
                  return (
                    <button
                      key={prod.id}
                      type="button"
                      onClick={() => toggleProductId(prod.id)}
                      className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                        selected
                          ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40 ring-2 ring-indigo-500/20'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {prod.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          ₹{unitPrice} / {selectedDuration === 'yearly' ? 'yr' : 'mo'} per seat
                        </div>
                      </div>
                      <div
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {selected && <Check className="w-3.5 h-3.5" />}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* 2-Member Family Bundle Toggle */}
              <div
                onClick={() => setIsFamilyBundle(prev => !prev)}
                className={`p-3.5 rounded-2xl border cursor-pointer transition-all flex items-center justify-between gap-3 ${
                  isFamilyBundle
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <Users
                    className={`w-4.5 h-4.5 mt-0.5 shrink-0 ${
                      isFamilyBundle ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                    }`}
                  />
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <span>2-Member Family Plan Bundle</span>
                      <span className="text-[10px] font-extrabold bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded-full">
                        {familyDiscountPercent}% OFF 2 Seats
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Covers up to 2 separate accounts with independent learning goals, history, and usage quotas.
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={isFamilyBundle}
                  onChange={() => {}}
                  aria-label="Enable 2-Member Family Bundle"
                  className="w-4 h-4 accent-emerald-600 cursor-pointer"
                />
              </div>

              {/* Monthly vs Yearly Switch */}
              <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                <button
                  type="button"
                  onClick={() => setSelectedDuration('monthly')}
                  className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    selectedDuration === 'monthly'
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Monthly Billing
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDuration('yearly')}
                  className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1 ${
                    selectedDuration === 'yearly'
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <span>Annual Billing</span>
                  <span className="text-[10px] bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.2 rounded-full">
                    Save ~16%
                  </span>
                </button>
              </div>
            </div>

            {/* Step 2: Coupon Code Box */}
            <div className="p-4 rounded-2xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/50 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-indigo-900 dark:text-indigo-200">
                <Tag className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>Have a Coupon or Friend Access Code?</span>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Enter promo, pass, or scholarship code"
                  value={couponCode}
                  onChange={e => setCouponCode(e.target.value.toUpperCase())}
                  className="flex-1 px-3 py-2 text-xs uppercase font-mono tracking-wider bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => handleApplyCoupon()}
                  disabled={validatingCoupon || !couponCode.trim()}
                  className="px-4 py-2 text-xs font-bold bg-indigo-600 text-white rounded-xl hover:bg-indigo-500 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {validatingCoupon ? 'Checking...' : 'Apply'}
                </button>
              </div>

              {couponError && (
                <div className="flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400 pt-1">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>{couponError}</span>
                </div>
              )}

              {appliedCoupon && (
                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-200">
                  <div className="flex items-center gap-2">
                    <Check className="w-4 h-4 text-emerald-600" />
                    <div>
                      <span className="font-bold">{appliedCoupon.code}</span> applied: {appliedCoupon.description}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAppliedCoupon(null)}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              )}

              {appliedCoupon && appliedCoupon.freePlan && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={handleInstantCouponRedeem}
                    disabled={submitting}
                    className="w-full py-3 px-4 rounded-xl font-bold text-xs bg-emerald-600 hover:bg-emerald-500 text-white shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Redeem 100% Free Access Now</span>
                  </button>
                </div>
              )}
            </div>

            {/* Step 3: Server-Calculated Order Summary & Verified Merchant QR */}
            {(!appliedCoupon || !appliedCoupon.freePlan) && (
              <>
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-4">
                  {/* Server Pricing Breakdown */}
                  <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between font-bold text-slate-900 dark:text-white">
                      <span className="flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-indigo-500" />
                        <span>Authoritative Server Order Breakdown</span>
                      </span>
                      {orderLoading && (
                        <span className="text-[11px] font-medium text-indigo-500">Syncing...</span>
                      )}
                    </div>
                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                      <span>Base Retail ({isFamilyBundle ? '2 Seats' : '1 Seat'} · {selectedProductIds.join(', ').toUpperCase()})</span>
                      <span>₹{displayBaseAmount}</span>
                    </div>
                    {displayFamilyDiscount > 0 && (
                      <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold">
                        <span>2-Seat Family Bundle Discount ({familyDiscountPercent}%)</span>
                        <span>-₹{displayFamilyDiscount}</span>
                      </div>
                    )}
                    {displayCouponDiscount > 0 && (
                      <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold">
                        <span>Coupon Discount ({appliedCoupon?.code})</span>
                        <span>-₹{displayCouponDiscount}</span>
                      </div>
                    )}
                    <div className="flex justify-between pt-1.5 border-t border-slate-200 dark:border-slate-800 font-extrabold text-sm text-slate-900 dark:text-white">
                      <span>Total Payable</span>
                      <span className="text-indigo-600 dark:text-indigo-400">₹{finalAmount}</span>
                    </div>
                  </div>

                  {orderError && (
                    <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                      {orderError}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row items-center gap-5">
                    {/* Verified QR Code Card */}
                    <div className="flex flex-col items-center gap-1.5 shrink-0">
                      <div className="relative p-2 rounded-2xl bg-white border-2 border-indigo-500/40 shadow-md">
                        <div className="relative w-44 h-44 overflow-hidden rounded-xl bg-white flex items-center justify-center">
                          {verifiedQrImage ? (
                            <img
                              src={verifiedQrImage}
                              alt="Scan Verified Merchant UPI QR Code"
                              className="w-full h-full object-cover object-[center_60%] scale-150"
                            />
                          ) : (
                            <div className="text-xs text-slate-500 flex flex-col items-center gap-2 p-4 text-center">
                              <QrCode className="w-8 h-8 text-slate-300" />
                              <span>Use UPI ID to pay</span>
                            </div>
                          )}
                        </div>
                        <div className="absolute top-3 right-3 bg-indigo-600 text-white p-1 rounded-lg shadow-sm" title="Verified Merchant QR Code">
                          <QrCode className="w-3.5 h-3.5" />
                        </div>
                      </div>

                      {verifiedQrImage && (
                        <button
                          type="button"
                          onClick={() => setShowFullQrCard(!showFullQrCard)}
                          className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer pt-0.5"
                        >
                          <Eye className="w-3 h-3" />
                          <span>{showFullQrCard ? 'Hide Full QR Preview' : 'View Full QR Preview'}</span>
                        </button>
                      )}
                    </div>

                    {/* Payee Name & UPI ID */}
                    <div className="space-y-3 flex-1 text-center sm:text-left">
                      <div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                          Verified Payee Name:
                        </span>
                        <div className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-1.5 justify-center sm:justify-start">
                          <span>{merchantName}</span>
                          <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-800 flex items-center gap-1">
                            <ShieldCheck className="w-3 h-3" />
                            Verified
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                          Verified UPI ID:
                        </span>
                        <div className="flex items-center gap-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 font-mono text-xs font-bold text-slate-900 dark:text-white justify-between">
                          <span className="truncate">{merchantUpi || 'Loading merchant UPI...'}</span>
                          <button
                            type="button"
                            onClick={handleCopyUpi}
                            disabled={!merchantUpi}
                            className="flex items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 shrink-0 cursor-pointer disabled:opacity-40"
                          >
                            {copiedUpi ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                                <span className="text-emerald-500 font-semibold">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {merchantUpi && (
                        <div>
                          <a
                            href={upiPayUrl}
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white font-bold text-xs shadow-md shadow-indigo-600/20 transition-transform active:scale-95 cursor-pointer"
                          >
                            <Smartphone className="w-3.5 h-3.5" />
                            <span>Pay ₹{finalAmount} directly via UPI app</span>
                          </a>
                        </div>
                      )}
                    </div>
                  </div>

                  {showFullQrCard && verifiedQrImage && (
                    <div className="p-3.5 rounded-2xl bg-slate-100 dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 space-y-2 animate-fade-in">
                      <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                        <span>Verified Merchant Payment QR:</span>
                        <button
                          type="button"
                          onClick={() => setShowFullQrCard(false)}
                          className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-[11px]"
                        >
                          Close Preview
                        </button>
                      </div>
                      <div className="max-w-xs mx-auto rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-sm bg-white">
                        <img
                          src={verifiedQrImage}
                          alt="Full Verified Merchant QR"
                          className="w-full h-auto object-contain"
                        />
                      </div>
                    </div>
                  )}

                  <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/50 flex items-start gap-2.5 text-[11px] text-amber-900 dark:text-amber-300">
                    <ShieldAlert className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
                    <div>
                      <strong className="font-bold">Security Guarantee:</strong> Payable amounts and bundle discounts are locked on the server. Every UTR is checked for uniqueness and independently verified before activation.
                    </div>
                  </div>
                </div>

                {/* Step 4: Submission Form */}
                <div className="space-y-4">
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    2. Submit Payment Reference for Verification
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Registered Email
                      </label>
                      <input
                        type="email"
                        required
                        placeholder="your.email@example.com"
                        value={studentEmail}
                        onChange={e => setStudentEmail(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Student Full Name
                      </label>
                      <input
                        type="text"
                        required
                        value={studentName}
                        onChange={e => setStudentName(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Payer UPI ID (Used to pay)
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. name@upi or mobile@upi"
                        value={payerUpiId}
                        onChange={e => setPayerUpiId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        12-Digit UPI Ref / UTR Number
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={20}
                        placeholder="e.g. 412345678901"
                        value={utrNumber}
                        onChange={e => setUtrNumber(e.target.value.replace(/[^a-zA-Z0-9]/g, ''))}
                        className="w-full px-3 py-2 text-xs font-mono tracking-wider bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Payment Screenshot (Optional, PNG/JPEG)
                    </label>
                    <label className="flex items-center gap-2 px-3 py-2 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50/50 dark:bg-slate-800/30 hover:bg-slate-100/50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer text-xs text-slate-600 dark:text-slate-300">
                      <Upload className="w-4 h-4 text-slate-400" />
                      <span className="truncate">
                        {screenshotName || 'Attach transaction receipt screenshot (PNG/JPEG)'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleFileChange}
                        className="hidden"
                      />
                    </label>
                  </div>

                  {submitError && (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || orderLoading}
                    className="w-full py-3 px-4 rounded-xl font-bold text-xs bg-indigo-600 hover:bg-indigo-500 text-white shadow-md transition-all active:scale-95 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
                  >
                    {submitting ? (
                      <>
                        <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Submitting Request...</span>
                      </>
                    ) : (
                      <>
                        <span>Submit Payment for Verification (₹{finalAmount})</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
