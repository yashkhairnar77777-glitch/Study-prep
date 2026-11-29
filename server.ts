import express, { Request, Response } from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { studyService } from './server/studyService.js';
import { orchestrator } from './server/providers/orchestrator.js';
import { subscriptionStore } from './server/subscriptionStore.js';
import {
  attachOptionalFirebaseAuth,
  requireVerifiedFirebaseAuth,
} from './server/auth/firebaseTokenVerifier.js';
import { createRateLimitMiddleware } from './server/auth/rateLimiter.js';
import { ProductId, UsageMetricKey } from './server/payments/types.js';

dotenv.config();

const app = express();
// Runtime Environment requires dev server to run strictly on port 3000
const PORT = 3000;

// Request body parser with 25MB limit for photo uploads
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Attach verified Firebase Auth user whenever Authorization Bearer token is present
app.use('/api', attachOptionalFirebaseAuth);

const aiRateLimit = createRateLimitMiddleware({
  scope: 'ai',
  maxRequests: 40,
  windowMs: 60_000,
});

const authRateLimit = createRateLimitMiddleware({
  scope: 'auth',
  maxRequests: 12,
  windowMs: 60_000,
});

const billingRateLimit = createRateLimitMiddleware({
  scope: 'billing',
  maxRequests: 30,
  windowMs: 60_000,
});

/**
 * Resolves caller identity cleanly:
 * - If authenticated via Firebase ID Token, ALWAYS trusts token email & uid (ignoring spoofable headers/body).
 * - Otherwise falls back to local preview student identifier without elevating privileges.
 */
const resolveActorIdentity = (req: Request): { email: string; uid?: string; isVerified: boolean } => {
  if (req.authUser) {
    return {
      email: req.authUser.email,
      uid: req.authUser.uid,
      isVerified: true,
    };
  }
  const candidate =
    (req.headers['x-student-email'] as string) ||
    (req.query.studentEmail as string) ||
    (typeof req.body?.studentEmail === 'string' ? req.body.studentEmail : '') ||
    'student@oryqen.ai';
  return {
    email: subscriptionStore.normalizeEmail(candidate),
    uid: undefined,
    isVerified: false,
  };
};

const resolveRequestProductId = (req: Request): ProductId => {
  const raw =
    (req.headers['x-product-id'] as string) ||
    (req.query.productId as string) ||
    (typeof req.body?.productId === 'string' ? req.body.productId : '');
  return subscriptionStore.normalizeProductId(raw);
};

const getRequestAdminEmail = (req: Request): string => {
  if (req.authUser?.email) return req.authUser.email;
  const adminToken = (req.headers['x-admin-token'] as string) || (req.query.adminToken as string);
  const sessionEmail = subscriptionStore.getAdminSessionEmail(adminToken);
  if (sessionEmail) return sessionEmail;
  return (
    (req.headers['x-admin-email'] as string) ||
    (req.headers['x-student-email'] as string) ||
    req.body?.adminEmail ||
    ''
  );
};

const getPublicMerchantConfig = () => {
  const merchantConfig = subscriptionStore.getMerchantConfig();
  return {
    merchantUpiId: merchantConfig.merchantUpiId,
    merchantName: merchantConfig.merchantName,
    merchantBank: merchantConfig.merchantBank,
    accountNumber: merchantConfig.accountNumber,
    ifscCode: merchantConfig.ifscCode,
    accountType: merchantConfig.accountType,
    branchName: merchantConfig.branchName,
    qrImageUrl: merchantConfig.qrImageUrl,
    instructions: merchantConfig.instructions,
  };
};

function enforceUsageOrRespond(
  req: Request,
  res: Response,
  metric: UsageMetricKey,
  addedStorageBytes?: number
): boolean {
  const actor = resolveActorIdentity(req);
  const productId = resolveRequestProductId(req);
  const check = subscriptionStore.checkAndConsumeUsage({
    userEmail: actor.email,
    userUid: actor.uid,
    productId,
    metric,
    addedStorageBytes,
  });

  res.setHeader('X-Usage-Remaining', String(check.remaining));
  res.setHeader('X-Usage-Limit', String(check.limit));

  if (!check.allowed) {
    res.status(429).json({
      success: false,
      error: check.error,
      code: 'USAGE_LIMIT_REACHED',
      usage: check,
    });
    return false;
  }
  return true;
}

function validateBase64Image(imageBase64: string, mimeType?: string, maxChars = 14_000_000): string | null {
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return 'Valid image data is required.';
  }
  if (imageBase64.length > maxChars) {
    return 'Image file exceeds the maximum allowed upload size (10 MB).';
  }
  if (mimeType && !/^image\/(png|jpeg|jpg|webp|gif)$/i.test(mimeType)) {
    return 'Unsupported image format. Please upload PNG, JPEG, or WebP.';
  }
  return null;
}

// --- HEALTH ---
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    name: 'ORYQEN STUDY AI Engine',
  });
});

// --- CENTRAL BILLING CATALOG & ENTITLEMENTS ---
app.get('/api/billing/catalog', (_req: Request, res: Response) => {
  try {
    res.json({
      success: true,
      products: subscriptionStore.getProductPlans(),
      legacyPlans: subscriptionStore.getPlans(),
      familyDiscountPercent: subscriptionStore.getFamilyDiscountPercent(),
      merchantConfig: getPublicMerchantConfig(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load billing catalog';
    res.status(500).json({ success: false, error: message });
  }
});

app.get('/api/billing/entitlements', (req: Request, res: Response) => {
  try {
    const actor = resolveActorIdentity(req);
    const activeProductId = resolveRequestProductId(req);
    const summary = subscriptionStore.getEntitlementSummary(
      actor.email,
      activeProductId,
      actor.uid
    );
    res.json({
      success: true,
      entitlements: summary,
      verifiedIdentity: actor.isVerified,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch entitlements';
    res.status(500).json({ success: false, error: message });
  }
});

app.get('/api/usage/summary', (req: Request, res: Response) => {
  try {
    const actor = resolveActorIdentity(req);
    const activeProductId = resolveRequestProductId(req);
    const summary = subscriptionStore.getEntitlementSummary(
      actor.email,
      activeProductId,
      actor.uid
    );
    res.json({
      success: true,
      activeProductId,
      activeProduct: summary.products[activeProductId],
      products: summary.products,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch usage summary';
    res.status(500).json({ success: false, error: message });
  }
});

// --- LEGACY-COMPATIBLE SUBSCRIPTION & PAYMENT ROUTES ---
app.get('/api/subscription/plans', (_req: Request, res: Response) => {
  try {
    res.json({
      success: true,
      plans: subscriptionStore.getPlans(),
      productPlans: subscriptionStore.getProductPlans(),
      familyDiscountPercent: subscriptionStore.getFamilyDiscountPercent(),
      merchantConfig: getPublicMerchantConfig(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch plans';
    res.status(500).json({ success: false, error: message });
  }
});

app.get('/api/subscription/status', (req: Request, res: Response) => {
  try {
    const actor = resolveActorIdentity(req);
    const activeProductId = resolveRequestProductId(req);
    const subscription = subscriptionStore.getSubscription(actor.email);
    const entitlements = subscriptionStore.getEntitlementSummary(
      actor.email,
      activeProductId,
      actor.uid
    );
    const planConfig = subscriptionStore.getPlan(subscription.plan);
    const isAdmin = subscriptionStore.isAuthorizedAdmin(actor.email);

    res.json({
      success: true,
      subscription,
      planConfig,
      entitlements,
      isAdmin,
      verifiedIdentity: actor.isVerified,
      merchantConfig: getPublicMerchantConfig(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to get subscription status';
    res.status(500).json({ success: false, error: message });
  }
});

// Server-generated Payment Order (never trust frontend amounts or discounts)
app.post('/api/payments/orders', billingRateLimit, (req: Request, res: Response) => {
  try {
    const actor = resolveActorIdentity(req);
    const {
      productIds,
      isFamilyBundle,
      billingDuration,
      couponCode,
      studentName,
    } = req.body || {};

    if (!Array.isArray(productIds) || productIds.length === 0) {
      res.status(400).json({
        success: false,
        error: 'At least one ORYQEN product must be selected to create a payment order.',
      });
      return;
    }

    const result = subscriptionStore.createPaymentOrder({
      userUid: actor.uid,
      studentEmail: actor.email,
      studentName: typeof studentName === 'string' ? studentName : req.authUser?.name,
      productIds,
      isFamilyBundle: Boolean(isFamilyBundle),
      billingDuration: billingDuration === 'yearly' ? 'yearly' : 'monthly',
      couponCode: typeof couponCode === 'string' ? couponCode : undefined,
    });

    if (!result.success || !result.order) {
      res.status(400).json({ success: false, error: result.error || 'Could not create order.' });
      return;
    }

    res.json({
      success: true,
      order: result.order,
      merchantConfig: getPublicMerchantConfig(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to create payment order';
    res.status(500).json({ success: false, error: message });
  }
});

// Submit manual UPI payment request (binds to server order & ignores client-supplied amount)
app.post('/api/payments/request', billingRateLimit, async (req: Request, res: Response) => {
  try {
    const actor = resolveActorIdentity(req);
    const {
      orderId,
      studentName,
      payerUpiId,
      utrNumber,
      plan,
      productIds,
      isFamilyBundle,
      duration,
      couponCodeApplied,
      screenshotBase64,
    } = req.body || {};

    const result = subscriptionStore.createPaymentRequest({
      orderId,
      userUid: actor.uid,
      studentEmail: actor.email,
      studentName: studentName || req.authUser?.name || 'Student',
      payerUpiId,
      utrNumber,
      plan: plan || 'pro',
      productIds,
      isFamilyBundle: Boolean(isFamilyBundle),
      duration: duration === 'yearly' ? 'yearly' : 'monthly',
      couponCodeApplied,
      screenshotBase64,
    });

    if (!result.success) {
      res.status(400).json({ success: false, error: result.error });
      return;
    }

    res.json({
      success: true,
      message: 'Payment request submitted successfully for manual verification.',
      paymentRequest: result.request,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to submit payment request';
    res.status(500).json({ success: false, error: message });
  }
});

// Student's own payment history & server orders
app.get('/api/payments/my-requests', (req: Request, res: Response) => {
  try {
    const actor = resolveActorIdentity(req);
    const requests = subscriptionStore.getPaymentRequests({ studentEmail: actor.email });
    const orders = subscriptionStore.getPaymentOrders({ studentEmail: actor.email });
    const redemptions = subscriptionStore.getRedemptions({ studentEmail: actor.email });
    res.json({ success: true, requests, orders, redemptions });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch payment history';
    res.status(500).json({ success: false, error: message });
  }
});

// Validate Coupon
app.post('/api/coupons/validate', billingRateLimit, (req: Request, res: Response) => {
  try {
    const actor = resolveActorIdentity(req);
    const { code, targetPlan } = req.body || {};

    if (!code || typeof code !== 'string') {
      res.status(400).json({ success: false, error: 'Coupon code is required.' });
      return;
    }

    const validation = subscriptionStore.validateCoupon(code, actor.email, targetPlan);
    res.json({
      success: validation.isValid,
      validation: {
        ...validation,
        reason: validation.error,
        freePlan: validation.freePlanGranted,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to validate coupon';
    res.status(500).json({ success: false, error: message });
  }
});

// Redeem Coupon
app.post('/api/coupons/redeem', billingRateLimit, (req: Request, res: Response) => {
  try {
    const actor = resolveActorIdentity(req);
    const productId = resolveRequestProductId(req);
    const { code, studentName, targetPlan } = req.body || {};

    if (!code || typeof code !== 'string') {
      res.status(400).json({ success: false, error: 'Coupon code is required.' });
      return;
    }

    const result = subscriptionStore.redeemCoupon(
      code,
      actor.email,
      studentName || req.authUser?.name,
      targetPlan,
      productId
    );
    if (!result.success) {
      res.status(400).json({ success: false, error: result.error });
      return;
    }

    res.json({
      success: true,
      message: 'Coupon redeemed successfully!',
      planGranted: result.planGranted,
      productIdsGranted: result.productIdsGranted,
      durationDaysGranted: result.coupon?.durationDays || 30,
      expiresAt: result.expiresAt,
      subscription: result.subscription,
      discountApplied: result.discountApplied,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Coupon redemption failed';
    res.status(500).json({ success: false, error: message });
  }
});

// --- TWO-MEMBER FAMILY PLAN ROUTES (STRICT FIREBASE AUTH + PRIVACY ISOLATION) ---
app.get('/api/family/status', requireVerifiedFirebaseAuth, (req: Request, res: Response) => {
  try {
    const user = req.authUser!;
    const summary = subscriptionStore.getEntitlementSummary(user.email, 'school', user.uid);
    res.json({
      success: true,
      family: summary.family,
      pendingIncomingInvite: summary.pendingIncomingInvite,
      pendingOutgoingInvites: summary.pendingOutgoingInvites,
      familyDiscountPercent: subscriptionStore.getFamilyDiscountPercent(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load family membership status';
    res.status(500).json({ success: false, error: message });
  }
});

app.post(
  '/api/family/invitations',
  requireVerifiedFirebaseAuth,
  billingRateLimit,
  (req: Request, res: Response) => {
    try {
      const user = req.authUser!;
      const { invitedEmail } = req.body || {};
      const result = subscriptionStore.createFamilyInvitation({
        ownerUid: user.uid,
        ownerEmail: user.email,
        ownerName: user.name,
        invitedEmail: typeof invitedEmail === 'string' ? invitedEmail : '',
      });

      if (!result.success) {
        res.status(400).json({ success: false, error: result.error });
        return;
      }

      res.json({
        success: true,
        invitation: result.invitation,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to create family invitation';
      res.status(500).json({ success: false, error: message });
    }
  }
);

app.post(
  '/api/family/invitations/:token/accept',
  requireVerifiedFirebaseAuth,
  billingRateLimit,
  (req: Request, res: Response) => {
    try {
      const user = req.authUser!;
      const { token } = req.params;
      const result = subscriptionStore.acceptFamilyInvitation({
        token,
        memberUid: user.uid,
        memberEmail: user.email,
        memberName: user.name,
      });

      if (!result.success) {
        res.status(400).json({ success: false, error: result.error });
        return;
      }

      res.json({
        success: true,
        message: 'Welcome to the Family Plan! Your private workspace and limits remain completely independent.',
        family: result.family,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to accept invitation';
      res.status(500).json({ success: false, error: message });
    }
  }
);

app.post(
  '/api/family/invitations/:inviteId/revoke',
  requireVerifiedFirebaseAuth,
  (req: Request, res: Response) => {
    try {
      const user = req.authUser!;
      const { inviteId } = req.params;
      const result = subscriptionStore.revokeFamilyInvitation(inviteId, user.email, user.uid);
      if (!result.success) {
        res.status(400).json({ success: false, error: result.error });
        return;
      }
      res.json({ success: true, message: 'Invitation revoked.' });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to revoke invitation';
      res.status(500).json({ success: false, error: message });
    }
  }
);

app.post('/api/family/remove-member', requireVerifiedFirebaseAuth, (req: Request, res: Response) => {
  try {
    const user = req.authUser!;
    const result = subscriptionStore.removeFamilyMember({
      actorEmail: user.email,
      actorUid: user.uid,
    });
    if (!result.success) {
      res.status(400).json({ success: false, error: result.error });
      return;
    }
    res.json({
      success: true,
      message: 'Family member removed. Their private learning records remain untouched in their own account.',
      family: result.family,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to remove family member';
    res.status(500).json({ success: false, error: message });
  }
});

app.post(
  '/api/family/transfer-ownership',
  requireVerifiedFirebaseAuth,
  (req: Request, res: Response) => {
    try {
      const user = req.authUser!;
      const result = subscriptionStore.transferFamilyOwnership({
        currentOwnerEmail: user.email,
        currentOwnerUid: user.uid,
      });
      if (!result.success) {
        res.status(400).json({ success: false, error: result.error });
        return;
      }
      res.json({
        success: true,
        message: 'Family Plan ownership transferred successfully.',
        family: result.family,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to transfer ownership';
      res.status(500).json({ success: false, error: message });
    }
  }
);

// --- ADMIN CONTROL & SERVER-VERIFIED AUTH ROUTES ---
app.get('/api/admin/auth/status', (req: Request, res: Response) => {
  const status = subscriptionStore.getAdminAuthStatus();
  const isVerifiedAdminEmail = Boolean(
    req.authUser?.email && subscriptionStore.isAuthorizedAdmin(req.authUser.email)
  );
  res.json({
    success: true,
    ...status,
    isVerifiedAdminEmail,
  });
});

app.post('/api/admin/auth/bootstrap', authRateLimit, (req: Request, res: Response) => {
  try {
    const { passcode, email } = req.body || {};
    const actorEmail = req.authUser?.email || email || 'yashkhairnar77777@gmail.com';
    const result = subscriptionStore.bootstrapAdminPasscode(passcode, actorEmail);
    if (!result.success) {
      res.status(400).json({ success: false, error: result.error });
      return;
    }

    const session = subscriptionStore.createAdminSession(actorEmail);
    res.json({
      success: true,
      message: 'Administrator passcode claimed and hashed securely.',
      token: session.token,
      expiresAt: session.expiresAt,
      adminEmail: actorEmail,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Admin setup failed';
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/admin/auth/verify-firebase', authRateLimit, (req: Request, res: Response) => {
  if (!req.authUser || !subscriptionStore.isAuthorizedAdmin(req.authUser.email)) {
    res.status(403).json({
      success: false,
      error: 'Signed-in Google account is not authorized as an administrator.',
    });
    return;
  }

  const session = subscriptionStore.createAdminSession(req.authUser.email);
  res.json({
    success: true,
    message: 'Admin verified via Firebase Authentication.',
    token: session.token,
    expiresAt: session.expiresAt,
    adminEmail: req.authUser.email,
  });
});

app.post('/api/admin/auth/verify-password', authRateLimit, (req: Request, res: Response) => {
  try {
    const { password, email } = req.body || {};
    if (!password || typeof password !== 'string') {
      res.status(400).json({ success: false, error: 'Password is required.' });
      return;
    }

    if (subscriptionStore.getAdminAuthStatus().requiresBootstrap) {
      res.status(400).json({
        success: false,
        error: 'No admin passcode configured yet. Complete first-time setup first.',
        requiresBootstrap: true,
      });
      return;
    }

    if (!subscriptionStore.verifyAdminPassword(password)) {
      res.status(401).json({
        success: false,
        error: 'Incorrect administrator passcode. Access denied.',
      });
      return;
    }

    const actorEmail = req.authUser?.email || email || 'yashkhairnar77777@gmail.com';
    const session = subscriptionStore.createAdminSession(actorEmail);
    res.json({
      success: true,
      message: 'Admin authentication successful.',
      token: session.token,
      expiresAt: session.expiresAt,
      adminEmail: actorEmail,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Admin authentication failed';
    res.status(500).json({ success: false, error: message });
  }
});

app.get('/api/admin/auth/check', (req: Request, res: Response) => {
  const adminToken = (req.headers['x-admin-token'] as string) || (req.query.adminToken as string);
  const hasValidToken = subscriptionStore.isValidAdminSession(adminToken);
  const hasVerifiedAdmin = Boolean(
    req.authUser?.email && subscriptionStore.isAuthorizedAdmin(req.authUser.email)
  );
  res.json({ success: true, isAuthenticated: hasValidToken || hasVerifiedAdmin });
});

const requireAdmin = (req: Request, res: Response, next: () => void) => {
  const adminToken = (req.headers['x-admin-token'] as string) || (req.query.adminToken as string);
  const adminPassword = req.headers['x-admin-password'] as string;

  // 1. Cryptographically verified Firebase Admin user
  if (req.authUser?.email && subscriptionStore.isAuthorizedAdmin(req.authUser.email)) {
    next();
    return;
  }

  // 2. Active server-issued admin session token
  if (adminToken && subscriptionStore.isValidAdminSession(adminToken)) {
    next();
    return;
  }

  // 3. Explicit header passcode matching scrypt/env passcode
  if (adminPassword && subscriptionStore.verifyAdminPassword(adminPassword)) {
    next();
    return;
  }

  res.status(401).json({
    success: false,
    error: 'Access denied: Verified administrator session or Firebase admin sign-in required.',
    needsAuth: true,
  });
};

// Admin: Get all payment requests
app.get('/api/admin/payments', requireAdmin, (req: Request, res: Response) => {
  try {
    const status = req.query.status as string | undefined;
    const search = req.query.search as string | undefined;
    const requests = subscriptionStore.getPaymentRequests({ status, search });
    const orders = subscriptionStore.getPaymentOrders();
    res.json({ success: true, requests, orders });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to retrieve payment requests';
    res.status(500).json({ success: false, error: message });
  }
});

// Admin: Review payment request (approve/reject with duplicate approval lock)
app.post('/api/admin/payments/:id/review', requireAdmin, (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const {
      action,
      approvedPlan,
      approvedProductIds,
      approvedDuration,
      adminNotes,
      rejectionReason,
    } = req.body || {};
    const adminEmail = getRequestAdminEmail(req);

    if (!action || !['approve', 'reject'].includes(action)) {
      res.status(400).json({ success: false, error: 'Action must be approve or reject.' });
      return;
    }

    const result = subscriptionStore.reviewPaymentRequest(id, action, adminEmail, {
      approvedPlan,
      approvedProductIds,
      approvedDuration,
      adminNotes,
      rejectionReason,
    });

    if (!result.success || !result.request) {
      res.status(400).json({ success: false, error: result.error || 'Failed to review request.' });
      return;
    }

    const updatedSub = subscriptionStore.getSubscription(result.request.studentEmail);
    res.json({
      success: true,
      message: `Payment request ${action}d successfully.`,
      paymentRequest: result.request,
      subscription: updatedSub,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to review payment request';
    res.status(500).json({ success: false, error: message });
  }
});

// Admin: Coupons
app.get('/api/admin/coupons', requireAdmin, (_req: Request, res: Response) => {
  try {
    const coupons = subscriptionStore.getCoupons();
    const redemptions = subscriptionStore.getRedemptions();
    res.json({ success: true, coupons, redemptions });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch coupons';
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/admin/coupons', requireAdmin, (req: Request, res: Response) => {
  try {
    const adminEmail = getRequestAdminEmail(req);
    const result = subscriptionStore.createCoupon({
      ...req.body,
      adminEmail,
    });

    if (!result.success || !result.coupon) {
      res.status(400).json({ success: false, error: result.error || 'Failed to create coupon.' });
      return;
    }

    res.json({ success: true, coupon: result.coupon });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to create coupon';
    res.status(500).json({ success: false, error: message });
  }
});

app.patch('/api/admin/coupons/:id/toggle', requireAdmin, (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const adminEmail = getRequestAdminEmail(req);
    const result = subscriptionStore.toggleCouponStatus(id, adminEmail);

    if (!result.success || !result.coupon) {
      res.status(404).json({ success: false, error: result.error || 'Coupon not found.' });
      return;
    }

    res.json({ success: true, coupon: result.coupon });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to toggle coupon';
    res.status(500).json({ success: false, error: message });
  }
});

// Admin: Update legacy plan pricing
app.post('/api/admin/plans/price', requireAdmin, (req: Request, res: Response) => {
  try {
    const { planId, monthlyPrice, yearlyPrice } = req.body || {};
    const adminEmail = getRequestAdminEmail(req);

    if (!planId || monthlyPrice === undefined || yearlyPrice === undefined) {
      res.status(400).json({
        success: false,
        error: 'planId, monthlyPrice and yearlyPrice are required.',
      });
      return;
    }

    const success = subscriptionStore.updatePlanPrice(
      planId,
      Number(monthlyPrice),
      Number(yearlyPrice),
      adminEmail
    );
    if (!success) {
      res.status(404).json({ success: false, error: 'Plan not found.' });
      return;
    }

    res.json({ success: true, plans: subscriptionStore.getPlans() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update plan price';
    res.status(500).json({ success: false, error: message });
  }
});

// Admin: Update product-specific plans & configurable usage limits
app.post('/api/admin/product-plans/:productId', requireAdmin, (req: Request, res: Response) => {
  try {
    const productId = subscriptionStore.normalizeProductId(req.params.productId);
    const adminEmail = getRequestAdminEmail(req);
    const { monthlyPrice, yearlyPrice, freeLimits, premiumLimits } = req.body || {};

    const updated = subscriptionStore.updateProductPlan(
      productId,
      { monthlyPrice, yearlyPrice, freeLimits, premiumLimits },
      adminEmail
    );
    if (!updated) {
      res.status(404).json({ success: false, error: 'Product plan not found.' });
      return;
    }

    res.json({
      success: true,
      productPlan: updated,
      products: subscriptionStore.getProductPlans(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update product plan';
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/admin/family-discount', requireAdmin, (req: Request, res: Response) => {
  try {
    const adminEmail = getRequestAdminEmail(req);
    const percent = Number(req.body?.familyDiscountPercent);
    if (!Number.isFinite(percent)) {
      res.status(400).json({ success: false, error: 'Valid familyDiscountPercent required.' });
      return;
    }
    const updated = subscriptionStore.updateFamilyDiscountPercent(percent, adminEmail);
    res.json({ success: true, familyDiscountPercent: updated });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update family discount';
    res.status(500).json({ success: false, error: message });
  }
});

// Admin: Subscriptions, Families & Product Analytics
app.get('/api/admin/subscriptions', requireAdmin, (_req: Request, res: Response) => {
  try {
    res.json({
      success: true,
      productSubscriptions: subscriptionStore.getAllProductSubscriptions(),
      families: subscriptionStore.getAllFamiliesSummary(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch subscriptions';
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/admin/subscriptions/grant', requireAdmin, (req: Request, res: Response) => {
  try {
    const adminEmail = getRequestAdminEmail(req);
    const { studentEmail, productId, billingDuration, durationDays } = req.body || {};
    if (!studentEmail || typeof studentEmail !== 'string' || !studentEmail.includes('@')) {
      res.status(400).json({ success: false, error: 'Valid student email is required.' });
      return;
    }

    const pid = subscriptionStore.normalizeProductId(productId);
    const duration: 'monthly' | 'yearly' = billingDuration === 'yearly' ? 'yearly' : 'monthly';
    const days = Math.max(1, Math.min(3650, Number(durationDays) || (duration === 'yearly' ? 365 : 30)));

    const rec = subscriptionStore.grantProductSubscription({
      studentEmail,
      productId: pid,
      tier: 'premium',
      billingDuration: duration,
      durationDays: days,
      source: 'admin_grant',
      adminEmail,
    });

    res.json({ success: true, subscription: rec });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to grant subscription';
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/admin/subscriptions/revoke', requireAdmin, (req: Request, res: Response) => {
  try {
    const adminEmail = getRequestAdminEmail(req);
    const { studentEmail, productId } = req.body || {};
    if (!studentEmail || typeof studentEmail !== 'string') {
      res.status(400).json({ success: false, error: 'studentEmail is required.' });
      return;
    }
    const ok = subscriptionStore.revokeProductSubscription(
      studentEmail,
      subscriptionStore.normalizeProductId(productId),
      adminEmail
    );
    if (!ok) {
      res.status(404).json({ success: false, error: 'Active product subscription not found.' });
      return;
    }
    res.json({ success: true, message: 'Subscription revoked.' });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to revoke subscription';
    res.status(500).json({ success: false, error: message });
  }
});

app.get('/api/admin/analytics', requireAdmin, (_req: Request, res: Response) => {
  try {
    res.json({
      success: true,
      analytics: subscriptionStore.getAdminAnalytics(),
      families: subscriptionStore.getAllFamiliesSummary(),
      products: subscriptionStore.getProductPlans(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to compute analytics';
    res.status(500).json({ success: false, error: message });
  }
});

app.get('/api/admin/audit-logs', requireAdmin, (_req: Request, res: Response) => {
  try {
    const logs = subscriptionStore.getAdminAuditLogs();
    res.json({ success: true, logs });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch audit logs';
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/admin/config', requireAdmin, (req: Request, res: Response) => {
  try {
    const adminEmail = getRequestAdminEmail(req);
    const updated = subscriptionStore.updateMerchantConfig(req.body, adminEmail);
    res.json({ success: true, merchantConfig: updated });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update merchant config';
    res.status(500).json({ success: false, error: message });
  }
});

// --- STUDY AI ROUTES (WITH USAGE ENFORCEMENT & RATE LIMITING) ---
app.get('/api/providers/status', (_req: Request, res: Response) => {
  try {
    const status = orchestrator.getStatus();
    res.json({ success: true, status });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to retrieve provider status';
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/chat', aiRateLimit, async (req: Request, res: Response) => {
  try {
    const {
      messages,
      grade,
      selectedClass,
      collegeCourse,
      competitiveExamCategory,
      studentName,
      primaryGoal,
      subject,
      language,
      explanationDepth,
      preferredProvider,
    } = req.body || {};

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ success: false, error: 'Valid messages array is required.' });
      return;
    }

    if (!enforceUsageOrRespond(req, res, 'aiRequests')) return;

    const response = await studyService.chat({
      messages,
      grade,
      selectedClass,
      collegeCourse,
      competitiveExamCategory,
      studentName,
      primaryGoal,
      subject,
      language,
      explanationDepth,
      preferredProvider,
    });

    res.json({ success: true, data: response });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Chat processing failed';
    console.error('[API /api/chat error]:', message);
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/solve-photo', aiRateLimit, async (req: Request, res: Response) => {
  try {
    const { imageBase64, mimeType, questionPrompt, grade, subject, preferredProvider } =
      req.body || {};
    const imgErr = validateBase64Image(imageBase64, mimeType);
    if (imgErr) {
      res.status(400).json({ success: false, error: imgErr });
      return;
    }

    if (!enforceUsageOrRespond(req, res, 'fileUploads', Math.ceil(imageBase64.length * 0.75))) {
      return;
    }

    const response = await studyService.solvePhoto({
      imageBase64,
      mimeType: mimeType || 'image/jpeg',
      questionPrompt,
      grade,
      subject,
      preferredProvider,
    });

    res.json({ success: true, data: response });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Photo solving failed';
    console.error('[API /api/solve-photo error]:', message);
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/generate-exam', aiRateLimit, async (req: Request, res: Response) => {
  try {
    const {
      grade,
      subject,
      topics,
      difficulty,
      numQuestions,
      questionTypes,
      totalMarks,
      durationMinutes,
      specialInstructions,
    } = req.body || {};

    if (!grade || !subject || !topics || !numQuestions) {
      res.status(400).json({ success: false, error: 'Missing required exam parameters.' });
      return;
    }

    if (!enforceUsageOrRespond(req, res, 'testsGenerations')) return;

    const examPaper = await studyService.generateExamPaper({
      grade,
      subject,
      topics: Array.isArray(topics) ? topics : [String(topics)],
      difficulty: difficulty || 'Medium',
      numQuestions: Math.min(60, Math.max(1, Number(numQuestions) || 5)),
      questionTypes: questionTypes || ['mcq', 'short'],
      totalMarks: Number(totalMarks) || 20,
      durationMinutes: Number(durationMinutes) || 30,
      specialInstructions,
    });

    res.json({ success: true, data: examPaper });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Exam generation failed';
    console.error('[API /api/generate-exam error]:', message);
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/evaluate-answer', aiRateLimit, async (req: Request, res: Response) => {
  try {
    const { question, studentAnswer, modelSolution, maxMarks, grade } = req.body || {};
    if (!question || !studentAnswer) {
      res.status(400).json({
        success: false,
        error: 'Question and student answer are required.',
      });
      return;
    }

    if (!enforceUsageOrRespond(req, res, 'answerEvaluations')) return;

    const evaluation = await studyService.evaluateSubjectiveAnswer({
      question,
      studentAnswer,
      modelSolution: modelSolution || '',
      maxMarks: Number(maxMarks) || 5,
      grade,
    });

    res.json({ success: true, data: evaluation });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Answer evaluation failed';
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/evaluate-oral-answer', aiRateLimit, async (req: Request, res: Response) => {
  try {
    const actor = resolveActorIdentity(req);
    const productId = resolveRequestProductId(req);
    const entitlements = subscriptionStore.getEntitlementSummary(
      actor.email,
      productId,
      actor.uid
    );
    const productEnt = entitlements.products[productId];
    const hasOralAccess =
      productEnt.tier === 'premium' || Boolean(productEnt.flags.oralVivaAccess);

    if (!hasOralAccess) {
      res.status(403).json({
        success: false,
        error: `AI Oral Viva Examination requires an active ${productEnt.productName} Premium subscription.`,
        code: 'FEATURE_LOCKED',
        requiredProduct: productId,
      });
      return;
    }

    const { question, studentSpeech, modelAnswer, expectedKeywords, grade, subject } =
      req.body || {};
    if (!question || !studentSpeech) {
      res.status(400).json({
        success: false,
        error: 'Question and spoken/transcribed answer are required.',
      });
      return;
    }

    if (!enforceUsageOrRespond(req, res, 'answerEvaluations')) return;

    const evaluation = await studyService.evaluateOralAnswer({
      question,
      studentSpeech,
      modelAnswer: modelAnswer || '',
      expectedKeywords: Array.isArray(expectedKeywords) ? expectedKeywords : [],
      grade,
      subject,
    });

    res.json({ success: true, data: evaluation });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Oral evaluation failed';
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/analyze-doc', aiRateLimit, async (req: Request, res: Response) => {
  try {
    const { documentTitle, documentContent, question, grade, subject } = req.body || {};
    if (!documentContent || !question) {
      res.status(400).json({
        success: false,
        error: 'Document content and question are required.',
      });
      return;
    }

    if (
      !enforceUsageOrRespond(
        req,
        res,
        'fileUploads',
        Buffer.byteLength(String(documentContent), 'utf-8')
      )
    ) {
      return;
    }

    const response = await studyService.analyzeDocument({
      documentTitle: documentTitle || 'Uploaded Document',
      documentContent,
      question,
      grade,
      subject,
    });

    res.json({ success: true, data: response });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Document analysis failed';
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/study-generator/generate', aiRateLimit, async (req: Request, res: Response) => {
  try {
    const payload = req.body;
    if (!payload || !payload.sourceMode) {
      res.status(400).json({
        success: false,
        error: 'Valid study generator payload is required.',
      });
      return;
    }

    const metric: UsageMetricKey =
      payload.outputMode === 'flashcards' ? 'flashcardsGenerations' : 'notesGenerations';
    if (!enforceUsageOrRespond(req, res, metric)) return;

    const studyPack = await studyService.generateStudyPack(payload);
    res.json({ success: true, data: studyPack });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Study Pack generation failed';
    console.error('[API /api/study-generator/generate error]:', message);
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/study-generator/ocr', aiRateLimit, async (req: Request, res: Response) => {
  try {
    const { imageBase64, mimeType, pageNumber } = req.body || {};
    const imgErr = validateBase64Image(imageBase64, mimeType);
    if (imgErr) {
      res.status(400).json({ success: false, error: imgErr });
      return;
    }

    if (!enforceUsageOrRespond(req, res, 'fileUploads', Math.ceil(imageBase64.length * 0.75))) {
      return;
    }

    const prompt = `You are ORYQEN STUDY AI's High-Precision Document OCR Engine.
Transcribe all readable text, formulas, headings, bullet points, and diagram labels from this study document or handwritten notes page.
${pageNumber ? `Target: Page ${pageNumber}` : ''}

RULES:
1. Output the exact transcribed text cleanly formatted in Markdown.
2. For mathematical or chemical formulas, transcribe into LaTeX notation (e.g. $E=mc^2$).
3. Maintain structure: preserve headings, lists, tables, and notes.
4. Do not include commentary, meta-chatter, or preambles. Output only the transcribed content.`;

    const ocrResponse = await orchestrator.executeVision(
      prompt,
      imageBase64,
      mimeType || 'image/jpeg'
    );

    res.json({
      success: true,
      text: ocrResponse.content,
      providerUsed: ocrResponse.providerUsed,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Document OCR extraction failed';
    console.error('[API /api/study-generator/ocr error]:', message);
    res.status(500).json({ success: false, error: message });
  }
});

app.post('/api/generate-study-schedule', aiRateLimit, async (req: Request, res: Response) => {
  try {
    const { subject, topic, totalDurationMinutes, energyLevel, goalType, customContext, grade } =
      req.body || {};
    if (!subject || !topic || !totalDurationMinutes) {
      res.status(400).json({
        success: false,
        error: 'subject, topic, and totalDurationMinutes are required to generate an AI study schedule.',
      });
      return;
    }

    if (!enforceUsageOrRespond(req, res, 'aiRequests')) return;

    const schedule = await studyService.generateStudySchedule({
      subject,
      topic,
      totalDurationMinutes: Number(totalDurationMinutes) || 60,
      energyLevel: energyLevel || 'moderate',
      goalType: goalType || 'deep_learning',
      customContext,
      grade,
    });

    res.json({ success: true, data: schedule });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to generate study schedule';
    console.error('[API /api/generate-study-schedule error]:', message);
    res.status(500).json({ success: false, error: message });
  }
});

// START SERVER / VITE MIDDLEWARE
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ORYQEN STUDY AI] Server active on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('[Fatal Error starting server]:', err);
  process.exit(1);
});
