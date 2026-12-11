import {
  SubscriptionTier,
  BillingDuration,
  PlanConfig,
  StudentSubscription,
  PaymentRequest,
  PaymentOrder,
  Coupon,
  CouponRedemption,
  AdminAuditLog,
  MerchantPaymentConfig,
  ProductId,
  ProductPlanConfig,
  ProductUsageLimits,
  ProductSubscriptionRecord,
  EntitlementSummary,
  FamilyMembership,
  FamilyInvitation,
  ProductEntitlementState,
} from '../types';
import { storage } from './storage';
import { getFirebaseIdToken } from './firebaseAuth';

export interface CouponValidationResult {
  isValid: boolean;
  coupon?: Coupon;
  discountPercent?: number;
  discountAmount?: number;
  isFreeAccess?: boolean;
  freePlan?: SubscriptionTier;
  freePlanGranted?: SubscriptionTier;
  durationDays?: number;
  error?: string;
  reason?: string;
  description?: string;
}

export type FeatureKey =
  | 'basic_ai'
  | 'photo_solver'
  | 'basic_notes'
  | 'ncert_visual_sheets'
  | 'oral_viva'
  | 'mock_tests'
  | 'formula_sheets'
  | 'flashcards_unlimited'
  | 'high_capacity_ai'
  | 'full_pdf_textbooks'
  | 'custom_marking_rubrics';

export const FEATURE_REQUIREMENTS: Record<
  FeatureKey,
  {
    name: string;
    description: string;
    requiredTier: SubscriptionTier;
  }
> = {
  basic_ai: {
    name: 'Basic AI Tutor',
    description: 'Everyday conceptual answers and homework help.',
    requiredTier: 'free',
  },
  photo_solver: {
    name: 'Photo Question Solver',
    description: 'Instant image snap-to-solution OCR & step-by-step breakdown.',
    requiredTier: 'free',
  },
  basic_notes: {
    name: 'NCERT Chapter Notes',
    description: 'Core chapter summaries, key definitions, and quick revision.',
    requiredTier: 'free',
  },
  ncert_visual_sheets: {
    name: 'NCERT Visual Graphic Notes',
    description: 'Graphic colored high-impact summary sheets with mindmaps, NCERT callouts, and formulas.',
    requiredTier: 'plus',
  },
  oral_viva: {
    name: 'AI Oral Viva Examination',
    description: 'Interactive spoken viva examiner with keyword matching and speech assessment.',
    requiredTier: 'plus',
  },
  mock_tests: {
    name: 'Full Mock Practice Tests',
    description: 'Extended full-length practice tests with step-by-step solutions.',
    requiredTier: 'plus',
  },
  formula_sheets: {
    name: 'Formula & Equation Reference Sheets',
    description: 'Auto-compiled math, physics, and chemistry formula sheets.',
    requiredTier: 'plus',
  },
  flashcards_unlimited: {
    name: 'Expanded Spaced-Repetition Decks',
    description: 'Build expanded Leitner flashcards per subject.',
    requiredTier: 'plus',
  },
  high_capacity_ai: {
    name: 'High-Capacity AI Models',
    description: 'Priority access to high-capacity reasoning models.',
    requiredTier: 'pro',
  },
  full_pdf_textbooks: {
    name: 'Full-Length PDF Textbook Processing',
    description: 'Upload full chapter PDFs up to 200 pages for deep Q&A and notes extraction.',
    requiredTier: 'pro',
  },
  custom_marking_rubrics: {
    name: 'Custom Board & Mains Marking Rubrics',
    description: 'Subjective evaluation with examiner step-wise grading rubrics.',
    requiredTier: 'pro',
  },
};

const TIER_LEVELS: Record<SubscriptionTier, number> = {
  free: 0,
  plus: 1,
  pro: 2,
};

export const hasTierAccess = (currentTier: SubscriptionTier, requiredTier: SubscriptionTier): boolean => {
  return TIER_LEVELS[currentTier] >= TIER_LEVELS[requiredTier];
};

export const hasFeatureAccess = (currentTier: SubscriptionTier, feature: FeatureKey): boolean => {
  const req = FEATURE_REQUIREMENTS[feature];
  if (!req) return true;
  return hasTierAccess(currentTier, req.requiredTier);
};

let inMemoryAdminToken: string | null = null;

async function authHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...(extra || {}) };
  const token = await getFirebaseIdToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

async function safeParseJson(res: Response): Promise<any> {
  try {
    const text = await res.text();
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export interface AdminAnalyticsSummary {
  totalUsersWithSubscriptions: number;
  activeDirectSubscriptions: number;
  activeFamilies: number;
  pendingPayments: number;
  approvedPayments: number;
  rejectedPayments: number;
  totalRevenueInr: number;
  perProduct: Record<
    ProductId,
    {
      name: string;
      activeSubscribers: number;
      familyCoveredSeats: number;
      revenueInr: number;
      aiRequestsToday: number;
    }
  >;
}

export const subscriptionService = {
  async getBillingCatalog(): Promise<{
    products: ProductPlanConfig[];
    legacyPlans: PlanConfig[];
    familyDiscountPercent: number;
    merchantConfig: Partial<MerchantPaymentConfig>;
  }> {
    const res = await fetch('/api/billing/catalog', {
      headers: await authHeaders(),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to load billing catalog');
    }
    return {
      products: json.products || [],
      legacyPlans: json.legacyPlans || [],
      familyDiscountPercent: Number(json.familyDiscountPercent ?? 25),
      merchantConfig: json.merchantConfig || {},
    };
  },

  async getEntitlements(
    _studentEmail?: string,
    productId: ProductId = 'school'
  ): Promise<{ entitlements: EntitlementSummary; verifiedIdentity: boolean }> {
    const headers = await authHeaders({
      'x-product-id': productId,
    });
    const res = await fetch('/api/billing/entitlements', { headers });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to fetch entitlements');
    }
    return {
      entitlements: json.entitlements,
      verifiedIdentity: Boolean(json.verifiedIdentity),
    };
  },

  async getUsageSummary(
    _studentEmail?: string,
    productId: ProductId = 'school'
  ): Promise<{
    activeProductId: ProductId;
    activeProduct: ProductEntitlementState;
    products: Record<ProductId, ProductEntitlementState>;
  }> {
    const headers = await authHeaders({
      'x-product-id': productId,
    });
    const res = await fetch('/api/usage/summary', { headers });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to fetch usage summary');
    }
    return {
      activeProductId: json.activeProductId,
      activeProduct: json.activeProduct,
      products: json.products,
    };
  },

  async getPlans(): Promise<{
    plans: PlanConfig[];
    productPlans: ProductPlanConfig[];
    familyDiscountPercent: number;
    merchantConfig: Partial<MerchantPaymentConfig>;
  }> {
    const res = await fetch('/api/subscription/plans');
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to fetch subscription plans');
    }
    return {
      plans: json.plans || [],
      productPlans: json.productPlans || [],
      familyDiscountPercent: Number(json.familyDiscountPercent ?? 25),
      merchantConfig: json.merchantConfig || {},
    };
  },

  async getStatus(
    _studentEmail?: string,
    productId: ProductId = 'school'
  ): Promise<{
    subscription: StudentSubscription;
    planConfig: PlanConfig;
    entitlements?: EntitlementSummary;
    isAdmin: boolean;
    verifiedIdentity?: boolean;
    merchantConfig: MerchantPaymentConfig;
  }> {
    const headers = await authHeaders({
      'x-product-id': productId,
    });
    const res = await fetch('/api/subscription/status', { headers });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to fetch subscription status');
    }
    return {
      subscription: json.subscription,
      planConfig: json.planConfig,
      entitlements: json.entitlements,
      isAdmin: Boolean(json.isAdmin),
      verifiedIdentity: Boolean(json.verifiedIdentity),
      merchantConfig: json.merchantConfig,
    };
  },

  async createPaymentOrder(payload: {
    studentEmail?: string;
    studentName?: string;
    productIds: ProductId[];
    isFamilyBundle?: boolean;
    billingDuration: BillingDuration;
    couponCode?: string;
  }): Promise<{ order: PaymentOrder; merchantConfig: Partial<MerchantPaymentConfig> }> {
    const headers = await authHeaders({
      'Content-Type': 'application/json',
    });
    const res = await fetch('/api/payments/orders', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to create server payment order');
    }
    return {
      order: json.order,
      merchantConfig: json.merchantConfig || {},
    };
  },

  async submitUpiPayment(payload: {
    orderId?: string;
    studentEmail: string;
    studentName: string;
    payerUpiId: string;
    utrNumber: string;
    plan: SubscriptionTier;
    productIds?: ProductId[];
    isFamilyBundle?: boolean;
    duration: BillingDuration;
    amount: number;
    couponCodeApplied?: string;
    discountAmount?: number;
    screenshotBase64?: string;
  }): Promise<{ message: string; paymentRequest: PaymentRequest }> {
    const headers = await authHeaders({
      'Content-Type': 'application/json',
    });
    const res = await fetch('/api/payments/request', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to submit payment request');
    }
    return {
      message: json.message,
      paymentRequest: json.paymentRequest,
    };
  },

  async getMyRequests(_studentEmail?: string): Promise<{
    requests: PaymentRequest[];
    orders: PaymentOrder[];
    redemptions: CouponRedemption[];
  }> {
    const headers = await authHeaders();
    const res = await fetch('/api/payments/my-requests', { headers });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to fetch payment history');
    }
    return {
      requests: json.requests || [],
      orders: json.orders || [],
      redemptions: json.redemptions || [],
    };
  },

  async validateCoupon(
    code: string,
    studentEmail?: string,
    targetPlan?: SubscriptionTier
  ): Promise<CouponValidationResult> {
    try {
      const headers = await authHeaders({
        'Content-Type': 'application/json',
      });
      const res = await fetch('/api/coupons/validate', {
        method: 'POST',
        headers,
        body: JSON.stringify({ code: code.trim().toUpperCase(), studentEmail, targetPlan }),
      });
      const json = await safeParseJson(res);
      const val = json?.validation || {};
      const freePlan =
        val.freePlan ||
        val.freePlanGranted ||
        (val.coupon?.type === 'free_pro' ? 'pro' : val.coupon?.type === 'free_plus' ? 'plus' : undefined);
      const isFree = Boolean(
        val.isFreeAccess || freePlan || val.coupon?.type === 'free_plus' || val.coupon?.type === 'free_pro'
      );
      const errorMsg = val.error || json?.error;

      return {
        isValid: Boolean(json?.success && val.isValid !== false),
        error: errorMsg,
        reason: errorMsg || 'Invalid or expired coupon code.',
        coupon: val.coupon,
        discountPercent: val.discountPercent,
        discountAmount: val.discountAmount,
        isFreeAccess: isFree,
        freePlan: freePlan,
        freePlanGranted: freePlan,
        durationDays: val.durationDays || val.coupon?.durationDays || 30,
        description:
          val.coupon?.description ||
          (freePlan ? `100% Free ${freePlan.toUpperCase()} access for ${val.durationDays || 30} days` : ''),
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Coupon validation failed';
      return {
        isValid: false,
        error: msg,
        reason: msg,
      };
    }
  },

  async redeemCoupon(
    code: string,
    studentEmail?: string,
    studentName?: string,
    targetPlan?: SubscriptionTier,
    productId: ProductId = 'school'
  ): Promise<{
    message: string;
    planGranted?: SubscriptionTier;
    productIdsGranted?: ProductId[];
    durationDaysGranted?: number;
    expiresAt?: number;
    subscription?: StudentSubscription;
    discountApplied?: number;
  }> {
    const headers = await authHeaders({
      'Content-Type': 'application/json',
      'x-product-id': productId,
    });
    const res = await fetch('/api/coupons/redeem', {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: code.trim().toUpperCase(), studentEmail, studentName, targetPlan }),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Coupon redemption failed');
    }

    if (json.planGranted) {
      try {
        const currentProf = storage.getProfile();
        currentProf.subscriptionTier = json.planGranted;
        storage.saveProfile(currentProf);
        window.dispatchEvent(
          new CustomEvent('oryqen:subscription_updated', {
            detail: { plan: json.planGranted, subscription: json.subscription },
          })
        );
      } catch {}
    }

    return json;
  },

  // --- TWO-MEMBER FAMILY PLAN APIS ---
  async getFamilyStatus(): Promise<{
    family: FamilyMembership | null;
    pendingIncomingInvite: FamilyInvitation | null;
    pendingOutgoingInvites: FamilyInvitation[];
    familyDiscountPercent: number;
  }> {
    const headers = await authHeaders();
    const res = await fetch('/api/family/status', { headers });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to load Family Plan status');
    }
    return {
      family: json.family || null,
      pendingIncomingInvite: json.pendingIncomingInvite || null,
      pendingOutgoingInvites: json.pendingOutgoingInvites || [],
      familyDiscountPercent: Number(json.familyDiscountPercent ?? 25),
    };
  },

  async createFamilyInvitation(invitedEmail: string): Promise<FamilyInvitation> {
    const headers = await authHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/family/invitations', {
      method: 'POST',
      headers,
      body: JSON.stringify({ invitedEmail }),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to create family invitation');
    }
    return json.invitation;
  },

  async acceptFamilyInvitation(token: string): Promise<{ message: string; family: FamilyMembership }> {
    const headers = await authHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(`/api/family/invitations/${encodeURIComponent(token.trim())}/accept`, {
      method: 'POST',
      headers,
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to accept family invitation');
    }
    return { message: json.message, family: json.family };
  },

  async revokeFamilyInvitation(inviteId: string): Promise<void> {
    const headers = await authHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(`/api/family/invitations/${encodeURIComponent(inviteId)}/revoke`, {
      method: 'POST',
      headers,
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to revoke invitation');
    }
  },

  async removeFamilyMember(): Promise<{ message: string; family: FamilyMembership }> {
    const headers = await authHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/family/remove-member', {
      method: 'POST',
      headers,
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to remove family member');
    }
    return { message: json.message, family: json.family };
  },

  async transferFamilyOwnership(): Promise<{ message: string; family: FamilyMembership }> {
    const headers = await authHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/family/transfer-ownership', {
      method: 'POST',
      headers,
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to transfer family ownership');
    }
    return { message: json.message, family: json.family };
  },

  // --- ADMIN AUTHENTICATION & MANAGEMENT (IN-MEMORY TOKEN ONLY) ---
  getAdminAuthToken(): string | null {
    try {
      sessionStorage.removeItem('oryqen_admin_token');
    } catch {}
    return inMemoryAdminToken;
  },

  setAdminAuthToken(token: string): void {
    inMemoryAdminToken = token;
    try {
      sessionStorage.removeItem('oryqen_admin_token');
    } catch {}
  },

  clearAdminAuthToken(): void {
    inMemoryAdminToken = null;
    try {
      sessionStorage.removeItem('oryqen_admin_token');
    } catch {}
  },

  async logoutAdmin(): Promise<void> {
    const token = this.getAdminAuthToken();
    this.clearAdminAuthToken();
    if (!token) return;
    try {
      await fetch('/api/admin/auth/logout', {
        method: 'POST',
        headers: await authHeaders({ 'x-admin-token': token }),
      });
    } catch {}
  },

  async getAdminHeaders(_adminEmail?: string): Promise<Record<string, string>> {
    const token = this.getAdminAuthToken() || '';
    return authHeaders({
      ...(token ? { 'x-admin-token': token } : {}),
    });
  },

  async getAdminAuthStatus(): Promise<{
    requiresBootstrap: boolean;
    hasEnvPasscode: boolean;
    hasStoredHash: boolean;
    isVerifiedAdminEmail: boolean;
  }> {
    const res = await fetch('/api/admin/auth/status', {
      headers: await authHeaders(),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to check admin auth status');
    }
    return {
      requiresBootstrap: Boolean(json.requiresBootstrap),
      hasEnvPasscode: Boolean(json.hasEnvPasscode),
      hasStoredHash: Boolean(json.hasStoredHash),
      isVerifiedAdminEmail: Boolean(json.isVerifiedAdminEmail),
    };
  },

  async bootstrapAdminPasscode(
    passcode: string,
    email?: string
  ): Promise<{ success: boolean; token?: string; error?: string }> {
    const headers = await authHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/admin/auth/bootstrap', {
      method: 'POST',
      headers,
      body: JSON.stringify({ passcode, email }),
    });
    const json = (await safeParseJson(res)) || { success: false, error: 'Failed to configure administrator passcode' };
    if (res.ok && json.success && json.token) {
      this.setAdminAuthToken(json.token);
    }
    return json;
  },

  async verifyAdminFirebase(): Promise<{ success: boolean; token?: string; error?: string }> {
    const headers = await authHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/admin/auth/verify-firebase', {
      method: 'POST',
      headers,
    });
    const json = (await safeParseJson(res)) || { success: false, error: 'Firebase admin verification failed' };
    if (res.ok && json.success && json.token) {
      this.setAdminAuthToken(json.token);
    }
    return json;
  },

  async verifyAdminPassword(
    password: string,
    email?: string
  ): Promise<{ success: boolean; token?: string; error?: string; requiresBootstrap?: boolean }> {
    const headers = await authHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/admin/auth/verify-password', {
      method: 'POST',
      headers,
      body: JSON.stringify({ password, email }),
    });
    const json = (await safeParseJson(res)) || { success: false, error: 'Authentication failed' };
    if (res.ok && json.success && json.token) {
      this.setAdminAuthToken(json.token);
    }
    return json;
  },

  async getAdminPayments(
    adminEmail: string,
    filter?: { status?: string; search?: string }
  ): Promise<PaymentRequest[]> {
    const query = new URLSearchParams();
    if (filter?.status && filter.status !== 'all') query.set('status', filter.status);
    if (filter?.search) query.set('search', filter.search);

    const res = await fetch(`/api/admin/payments?${query.toString()}`, {
      headers: await this.getAdminHeaders(adminEmail),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to load payments for admin');
    }
    return json.requests || [];
  },

  async reviewPayment(
    adminEmail: string,
    requestId: string,
    data: {
      action: 'approve' | 'reject';
      approvedPlan?: SubscriptionTier;
      approvedProductIds?: ProductId[];
      approvedDuration?: BillingDuration;
      adminNotes?: string;
      rejectionReason?: string;
    }
  ): Promise<{ message: string; paymentRequest: PaymentRequest; subscription?: StudentSubscription }> {
    const headers = await this.getAdminHeaders(adminEmail);
    const res = await fetch(`/api/admin/payments/${encodeURIComponent(requestId)}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(data),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to review payment request');
    }
    return json;
  },

  async getAdminCoupons(adminEmail: string): Promise<{ coupons: Coupon[]; redemptions: CouponRedemption[] }> {
    const res = await fetch('/api/admin/coupons', {
      headers: await this.getAdminHeaders(adminEmail),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to load admin coupons');
    }
    return {
      coupons: json.coupons || [],
      redemptions: json.redemptions || [],
    };
  },

  async createCoupon(adminEmail: string, payload: Partial<Coupon>): Promise<Coupon> {
    const headers = await this.getAdminHeaders(adminEmail);
    const res = await fetch('/api/admin/coupons', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(payload),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to create coupon');
    }
    return json.coupon;
  },

  async toggleCouponActive(adminEmail: string, couponId: string): Promise<Coupon> {
    const res = await fetch(`/api/admin/coupons/${encodeURIComponent(couponId)}/toggle`, {
      method: 'PATCH',
      headers: await this.getAdminHeaders(adminEmail),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to toggle coupon status');
    }
    return json.coupon;
  },

  async updatePlanPrice(
    adminEmail: string,
    planId: SubscriptionTier,
    monthlyPrice: number,
    yearlyPrice: number
  ): Promise<PlanConfig[]> {
    const headers = await this.getAdminHeaders(adminEmail);
    const res = await fetch('/api/admin/plans/price', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ planId, monthlyPrice, yearlyPrice }),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to update plan price');
    }
    return json.plans || [];
  },

  async updateProductPlan(
    adminEmail: string,
    productId: ProductId,
    payload: {
      monthlyPrice?: number;
      yearlyPrice?: number;
      freeLimits?: Partial<ProductUsageLimits>;
      premiumLimits?: Partial<ProductUsageLimits>;
    }
  ): Promise<{ productPlan: ProductPlanConfig; products: ProductPlanConfig[] }> {
    const headers = await this.getAdminHeaders(adminEmail);
    const res = await fetch(`/api/admin/product-plans/${encodeURIComponent(productId)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(payload),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to update product plan');
    }
    return { productPlan: json.productPlan, products: json.products || [] };
  },

  async updateFamilyDiscount(adminEmail: string, familyDiscountPercent: number): Promise<number> {
    const headers = await this.getAdminHeaders(adminEmail);
    const res = await fetch('/api/admin/family-discount', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ familyDiscountPercent }),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to update family discount');
    }
    return Number(json.familyDiscountPercent);
  },

  async getAdminSubscriptions(adminEmail: string): Promise<{
    productSubscriptions: ProductSubscriptionRecord[];
    families: FamilyMembership[];
  }> {
    const res = await fetch('/api/admin/subscriptions', {
      headers: await this.getAdminHeaders(adminEmail),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to load subscriptions');
    }
    return {
      productSubscriptions: json.productSubscriptions || [],
      families: json.families || [],
    };
  },

  async grantAdminProductSubscription(
    adminEmail: string,
    payload: {
      studentEmail: string;
      productId: ProductId;
      billingDuration: BillingDuration;
      durationDays?: number;
    }
  ): Promise<ProductSubscriptionRecord> {
    const headers = await this.getAdminHeaders(adminEmail);
    const res = await fetch('/api/admin/subscriptions/grant', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(payload),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to grant product subscription');
    }
    return json.subscription;
  },

  async revokeAdminProductSubscription(
    adminEmail: string,
    studentEmail: string,
    productId: ProductId
  ): Promise<void> {
    const headers = await this.getAdminHeaders(adminEmail);
    const res = await fetch('/api/admin/subscriptions/revoke', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ studentEmail, productId }),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to revoke product subscription');
    }
  },

  async getAdminAnalytics(adminEmail: string): Promise<{
    analytics: AdminAnalyticsSummary;
    families: FamilyMembership[];
    products: ProductPlanConfig[];
  }> {
    const res = await fetch('/api/admin/analytics', {
      headers: await this.getAdminHeaders(adminEmail),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to load admin analytics');
    }
    return {
      analytics: json.analytics,
      families: json.families || [],
      products: json.products || [],
    };
  },

  async getAdminAuditLogs(adminEmail: string): Promise<AdminAuditLog[]> {
    const res = await fetch('/api/admin/audit-logs', {
      headers: await this.getAdminHeaders(adminEmail),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to retrieve audit logs');
    }
    return json.logs || [];
  },

  async getAdminMerchantConfig(adminEmail: string): Promise<MerchantPaymentConfig> {
    const res = await fetch('/api/admin/config', {
      headers: await this.getAdminHeaders(adminEmail),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to retrieve merchant configuration');
    }
    return json.merchantConfig;
  },

  async updateMerchantConfig(
    adminEmail: string,
    config: Partial<MerchantPaymentConfig>
  ): Promise<MerchantPaymentConfig> {
    const headers = await this.getAdminHeaders(adminEmail);
    const res = await fetch('/api/admin/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(config),
    });
    const json = await safeParseJson(res);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to update merchant configuration');
    }
    return json.merchantConfig;
  },
};
