import express, { Request, Response } from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { studyService } from './server/studyService.js';
import { orchestrator } from './server/providers/orchestrator.js';
import {
  subscriptionStore,
  validateBase64ImageMagicBytes,
} from './server/subscriptionStore.js';
import {
  attachOptionalFirebaseAuth,
  isFirebaseVerificationConfigured,
  requireVerifiedFirebaseAuth,
} from './server/auth/firebaseTokenVerifier.js';
import { createRateLimitMiddleware } from './server/auth/rateLimiter.js';
import { ProductId, UsageMetricKey } from './server/payments/types.js';

dotenv.config();

const app = express();
app.set('trust proxy', 1);
// Runtime Environment requires dev server to run strictly on port 3000
const PORT = 3000;

// Baseline security headers
app.use((_req: Request, res: Response, next: () => void) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  next();
});

// Tight global 1MB JSON limit; allow 15MB strictly on photo/document/screenshot upload endpoints
const standardJsonParser = express.json({ limit: '1mb' });
const uploadJsonParser = express.json({ limit: '15mb' });
const LARGE_UPLOAD_PATHS = new Set([
  '/api/solve-photo',
  '/api/study-generator/ocr',
  '/api/analyze-doc',
  '/api/payments/request',
]);
app.use((req, res, next) => {
  if (LARGE_UPLOAD_PATHS.has(req.path)) {
    uploadJsonParser(req, res, next);
  } else {
    standardJsonParser(req, res, next);
  }
});
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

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
 * - If authenticated via Firebase ID Token, ALWAYS trusts token email & uid.
 * - Otherwise scopes anonymous preview requests strictly by client IP so header spoofing
 *   cannot access victim data or bypass daily/monthly usage quotas.
 */
const resolveActorIdentity = (req: Request): { email: string; uid?: string; isVerified: boolean } => {
  if (req.authUser) {
    return {
      email: req.authUser.email,
      uid: req.authUser.uid,
      isVerified: true,
    };
  }
  const rawIp = (req.ip || req.socket.remoteAddress || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_');
  return {
    email: `guest-${rawIp}@guest.oryqen.local`,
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
  if (!isFirebaseVerificationConfigured() || !subscriptionStore.isAdminAllowlistConfigured()) {
    return '';
  }
  if (req.authUser) {
    if (
      req.authUser.email &&
      req.authUser.emailVerified === true &&
      subscriptionStore.isAuthorizedAdmin(req.authUser.email)
    ) {
      return req.authUser.email;
    }
    return '';
  }
  const adminToken = req.headers['x-admin-token'] as string | undefined;
  const sessionEmail = subscriptionStore.getAdminSessionEmail(adminToken);
  return sessionEmail || '';
};

const getPublicMerchantConfig = () => {
  const merchantConfig = subscriptionStore.getMerchantConfig();
  return {
    merchantUpiId: merchantConfig.merchantUpiId,
    merchantName: merchantConfig.merchantName,
    merchantBank: merchantConfig.merchantBank,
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
  return validateBase64ImageMagicBytes(imageBase64, mimeType);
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

app.get('/api/billing/entitlements', billingRateLimit, (req: Request, res: Response) => {
  try {
    const actor = resolveActorIdentity(req);
    const activeProductId = resolveRequestProductId(req);
    const summary = subscriptionStore.getEntitlementSummary(
      actor.email,
      activeProductId,
      actor.uid
    );
    summary.isAdmin = Boolean(
      isFirebaseVerificationConfigured() &&
        actor.isVerified &&
        req.authUser?.emailVerified === true &&
        subscriptionStore.isAuthorizedAdmin(actor.email)
    );
    res.json({
      success: true,
      entitlements: summary,
      verifiedIdentity: actor.isVerified,
    });
  } catch (err: unknown) {
    console.error('[API /api/billing/entitlements error]:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch entitlements' });
  }
});

app.get('/api/usage/summary', billingRateLimit, (req: Request, res: Response) => {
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
    console.error('[API /api/usage/summary error]:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch usage summary' });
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
    console.error('[API /api/subscription/plans error]:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch plans' });
  }
});

app.get('/api/subscription/status', billingRateLimit, (req: Request, res: Response) => {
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
    const isAdmin = Boolean(
      isFirebaseVerificationConfigured() &&
        actor.isVerified &&
        req.authUser?.emailVerified === true &&
        subscriptionStore.isAuthorizedAdmin(actor.email)
    );
    entitlements.isAdmin = isAdmin;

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
    console.error('[API /api/subscription/status error]:', err);
    res.status(500).json({ success: false, error: 'Failed to get subscription status' });
  }
});

// Server-generated Payment Order (requires verified auth, never trusts client amounts or discounts)
app.post(
  '/api/payments/orders',
  requireVerifiedFirebaseAuth,
  billingRateLimit,
  (req: Request, res: Response) => {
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
      console.error('[API /api/payments/orders error]:', err);
      res.status(500).json({ success: false, error: 'Failed to create payment order' });
    }
  }
);

// Submit manual UPI payment request (requires verified auth, binds to server order)
app.post(
  '/api/payments/request',
  requireVerifiedFirebaseAuth,
  billingRateLimit,
  async (req: Request, res: Response) => {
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
      console.error('[API /api/payments/request error]:', err);
      res.status(500).json({ success: false, error: 'Failed to submit payment request' });
    }
  }
);

// Student's own payment history & server orders (strictly requires verified auth)
app.get(
  '/api/payments/my-requests',
  requireVerifiedFirebaseAuth,
  billingRateLimit,
  (req: Request, res: Response) => {
    try {
      const actor = resolveActorIdentity(req);
      const requests = subscriptionStore.getPaymentRequests({ studentEmail: actor.email });
      const orders = subscriptionStore.getPaymentOrders({ studentEmail: actor.email });
      const redemptions = subscriptionStore.getRedemptions({ studentEmail: actor.email });
      res.json({ success: true, requests, orders, redemptions });
    } catch (err: unknown) {
      console.error('[API /api/payments/my-requests error]:', err);
      res.status(500).json({ success: false, error: 'Failed to fetch payment history' });
    }
  }
);

// Validate Coupon (sanitized response without admin creator PII or redemption metrics)
app.post('/api/coupons/validate', billingRateLimit, (req: Request, res: Response) => {
  try {
    const actor = resolveActorIdentity(req);
    const { code, targetPlan } = req.body || {};

    if (!code || typeof code !== 'string') {
      res.status(400).json({ success: false, error: 'Coupon code is required.' });
      return;
    }

    const validation = subscriptionStore.validateCoupon(code, actor.email, targetPlan);
    const safeCouponPreview = validation.coupon
      ? {
          code: validation.coupon.code,
          type: validation.coupon.type,
          discountValue: validation.coupon.discountValue,
          durationDays: validation.coupon.durationDays,
          targetPlan: validation.coupon.targetPlan,
          description: validation.coupon.description,
        }
      : undefined;

    res.json({
      success: validation.isValid,
      validation: {
        isValid: validation.isValid,
        coupon: safeCouponPreview,
        discountPercent: validation.discountPercent,
        discountAmount: validation.discountAmount,
        isFreeAccess: validation.isFreeAccess,
        freePlanGranted: validation.freePlanGranted,
        freePlan: validation.freePlanGranted,
        durationDays: validation.durationDays,
        error: validation.error,
        reason: validation.error,
        description: validation.coupon?.description,
      },
    });
  } catch (err: unknown) {
    console.error('[API /api/coupons/validate error]:', err);
    res.status(500).json({ success: false, error: 'Failed to validate coupon' });
  }
});

// Redeem Coupon (requires verified Firebase auth)
app.post(
  '/api/coupons/redeem',
  requireVerifiedFirebaseAuth,
  billingRateLimit,
  (req: Request, res: Response) => {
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
      console.error('[API /api/coupons/redeem error]:', err);
      res.status(500).json({ success: false, error: 'Coupon redemption failed' });
    }
  }
);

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
      if (!user.emailVerified) {
        res.status(403).json({
          success: false,
          error: 'Please verify your email address (or sign in with Google) to send Family Plan invitations.',
        });
        return;
      }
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
      console.error('[API /api/family/invitations error]:', err);
      res.status(500).json({ success: false, error: 'Failed to create family invitation' });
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
      if (!user.emailVerified) {
        res.status(403).json({
          success: false,
          error: 'Please verify your email address (or sign in with Google) before accepting a Family Plan invitation.',
        });
        return;
      }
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
      console.error('[API /api/family/invitations/accept error]:', err);
      res.status(500).json({ success: false, error: 'Failed to accept invitation' });
    }
  }
);

app.post(
  '/api/family/invitations/:inviteId/revoke',
  requireVerifiedFirebaseAuth,
  (req: Request, res: Response) => {
    try {
      const user = req.authUser!;
      if (!user.emailVerified) {
        res.status(403).json({
          success: false,
          error: 'Please verify your email address (or sign in with Google) to manage invitations.',
        });
        return;
      }
      const { inviteId } = req.params;
      const result = subscriptionStore.revokeFamilyInvitation(inviteId, user.email, user.uid);
      if (!result.success) {
        res.status(400).json({ success: false, error: result.error });
        return;
      }
      res.json({ success: true, message: 'Invitation revoked.' });
    } catch (err: unknown) {
      console.error('[API /api/family/invitations/revoke error]:', err);
      res.status(500).json({ success: false, error: 'Failed to revoke invitation' });
    }
  }
);

app.post('/api/family/remove-member', requireVerifiedFirebaseAuth, (req: Request, res: Response) => {
  try {
    const user = req.authUser!;
    if (!user.emailVerified) {
      res.status(403).json({
        success: false,
        error: 'Please verify your email address (or sign in with Google) to manage Family Plan members.',
      });
      return;
    }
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
    console.error('[API /api/family/remove-member error]:', err);
    res.status(500).json({ success: false, error: 'Failed to remove family member' });
  }
});

app.post(
  '/api/family/transfer-ownership',
  requireVerifiedFirebaseAuth,
  (req: Request, res: Response) => {
    try {
      const user = req.authUser!;
      if (!user.emailVerified) {
        res.status(403).json({
          success: false,
          error: 'Please verify your email address (or sign in with Google) to transfer Family Plan ownership.',
        });
        return;
      }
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
      console.error('[API /api/family/transfer-ownership error]:', err);
      res.status(500).json({ success: false, error: 'Failed to transfer ownership' });
    }
  }
);

// --- ADMIN CONTROL & SERVER-VERIFIED AUTH ROUTES ---
const QUERY_ADMIN_CREDENTIAL_KEYS = [
  'token',
  'admintoken',
  'admin_token',
  'x-admin-token',
  'password',
  'adminpassword',
  'admin_password',
  'x-admin-password',
];

const rejectQueryAdminCredentials = (req: Request, res: Response, next: () => void) => {
  const queryKeys = Object.keys(req.query || {}).map(k => k.toLowerCase());
  if (queryKeys.some(k => QUERY_ADMIN_CREDENTIAL_KEYS.includes(k))) {
    res.status(400).json({
      success: false,
      error: 'Admin credentials and session tokens must not be passed in URL query parameters.',
      code: 'QUERY_TOKEN_FORBIDDEN',
    });
    return;
  }
  next();
};

const requireAdminSecurityConfigured = (_req: Request, res: Response, next: () => void) => {
  if (!isFirebaseVerificationConfigured()) {
    res.status(503).json({
      success: false,
      error: 'Admin authentication unavailable: Firebase token verification is not configured.',
      code: 'ADMIN_AUTH_MISCONFIGURED',
    });
    return;
  }
  if (!subscriptionStore.isAdminAllowlistConfigured()) {
    res.status(403).json({
      success: false,
      error: 'Admin authentication unavailable: Server admin allowlist is not configured.',
      code: 'ADMIN_ALLOWLIST_MISSING',
    });
    return;
  }
  next();
};

app.use('/api/admin', rejectQueryAdminCredentials);

app.get('/api/admin/auth/status', authRateLimit, (req: Request, res: Response) => {
  const securityReady =
    isFirebaseVerificationConfigured() && subscriptionStore.isAdminAllowlistConfigured();
  const status = subscriptionStore.getAdminAuthStatus();
  const isVerifiedAdminEmail = Boolean(
    securityReady &&
      req.authUser?.email &&
      req.authUser.emailVerified === true &&
      subscriptionStore.isAuthorizedAdmin(req.authUser.email)
  );
  res.json({
    success: true,
    requiresBootstrap: isVerifiedAdminEmail ? status.requiresBootstrap : false,
    hasEnvPasscode: isVerifiedAdminEmail ? status.usesEnvPasscode : false,
    hasStoredHash: isVerifiedAdminEmail ? status.hasConfiguredPasscode : false,
    isVerifiedAdminEmail,
  });
});

app.post(
  '/api/admin/auth/bootstrap',
  authRateLimit,
  requireAdminSecurityConfigured,
  requireVerifiedFirebaseAuth,
  (req: Request, res: Response) => {
    try {
      if (
        !req.authUser ||
        req.authUser.emailVerified !== true ||
        !subscriptionStore.isAuthorizedAdmin(req.authUser.email)
      ) {
        res.status(403).json({
          success: false,
          error: 'First-time admin passcode setup requires signing in with a verified allowlisted administrator Google account.',
        });
        return;
      }

      const { passcode } = req.body || {};
      const actorEmail = req.authUser.email;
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
      console.error('[API /api/admin/auth/bootstrap error]:', err);
      res.status(500).json({ success: false, error: 'Admin setup failed' });
    }
  }
);

app.post(
  '/api/admin/auth/verify-firebase',
  authRateLimit,
  requireAdminSecurityConfigured,
  requireVerifiedFirebaseAuth,
  (req: Request, res: Response) => {
    if (
      !req.authUser ||
      req.authUser.emailVerified !== true ||
      !subscriptionStore.isAuthorizedAdmin(req.authUser.email)
    ) {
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
  }
);

app.post(
  '/api/admin/auth/verify-password',
  authRateLimit,
  requireAdminSecurityConfigured,
  requireVerifiedFirebaseAuth,
  (req: Request, res: Response) => {
    try {
      if (
        !req.authUser ||
        req.authUser.emailVerified !== true ||
        !subscriptionStore.isAuthorizedAdmin(req.authUser.email)
      ) {
        res.status(403).json({
          success: false,
          error: 'Administrator verification requires a verified allowlisted Firebase Google account.',
        });
        return;
      }

      const { password } = req.body || {};
      if (!password || typeof password !== 'string') {
        res.status(400).json({ success: false, error: 'Password is required.' });
        return;
      }

      if (subscriptionStore.getAdminAuthStatus().requiresBootstrap) {
        res.status(400).json({
          success: false,
          error: 'No admin passcode configured yet. Sign in with the authorized Google Admin account to complete first-time setup.',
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

      const actorEmail = req.authUser.email;
      const session = subscriptionStore.createAdminSession(actorEmail);
      res.json({
        success: true,
        message: 'Admin authentication successful.',
        token: session.token,
        expiresAt: session.expiresAt,
        adminEmail: actorEmail,
      });
    } catch (err: unknown) {
      console.error('[API /api/admin/auth/verify-password error]:', err);
      res.status(500).json({ success: false, error: 'Admin authentication failed' });
    }
  }
);

app.get('/api/admin/auth/check', authRateLimit, (req: Request, res: Response) => {
  if (!isFirebaseVerificationConfigured() || !subscriptionStore.isAdminAllowlistConfigured()) {
    res.json({ success: true, isAuthenticated: false });
    return;
  }
  if (req.authUser) {
    const isVerifiedAdmin = Boolean(
      req.authUser.email &&
        req.authUser.emailVerified === true &&
        subscriptionStore.isAuthorizedAdmin(req.authUser.email)
    );
    res.json({ success: true, isAuthenticated: isVerifiedAdmin });
    return;
  }
  const adminToken = req.headers['x-admin-token'] as string | undefined;
  const hasValidToken = subscriptionStore.isValidAdminSession(adminToken);
  res.json({ success: true, isAuthenticated: hasValidToken });
});

app.post('/api/admin/auth/logout', authRateLimit, (req: Request, res: Response) => {
  const adminToken = req.headers['x-admin-token'] as string | undefined;
  subscriptionStore.revokeAdminSession(adminToken);
  res.json({ success: true, message: 'Admin session locked.' });
});

const requireAdmin = (req: Request, res: Response, next: () => void) => {
  if (!isFirebaseVerificationConfigured() || !subscriptionStore.isAdminAllowlistConfigured()) {
    authRateLimit(req, res, () => {
      res.status(403).json({
        success: false,
        error: 'Access denied: Admin authentication or allowlist configuration is missing.',
        code: 'ADMIN_CONFIG_MISSING',
        needsAuth: true,
      });
    });
    return;
  }

  // 1. If a Firebase Bearer identity is presented, enforce that it is a verified allowlisted admin
  if (req.authUser) {
    if (
      req.authUser.email &&
      req.authUser.emailVerified === true &&
      subscriptionStore.isAuthorizedAdmin(req.authUser.email)
    ) {
      next();
      return;
    }
    authRateLimit(req, res, () => {
      res.status(403).json({
        success: false,
        error: 'Access denied: Signed-in account is not an authorized verified administrator.',
        code: 'ADMIN_FORBIDDEN',
        needsAuth: true,
      });
    });
    return;
  }

  // 2. Active server-issued admin session token (header only, never query param, no x-admin-password)
  const adminToken = req.headers['x-admin-token'] as string | undefined;
  if (adminToken && subscriptionStore.isValidAdminSession(adminToken)) {
    next();
    return;
  }

  authRateLimit(req, res, () => {
    res.status(401).json({
      success: false,
      error: 'Access denied: Verified administrator session or Firebase admin sign-in required.',
      needsAuth: true,
    });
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
    const {
      code,
      type,
      category,
      discountValue,
      durationDays,
      targetPlan,
      applicableProducts,
      maxRedemptions,
      perStudentLimit,
      startDate,
      expiryDate,
      description,
    } = req.body || {};

    const result = subscriptionStore.createCoupon({
      code: typeof code === 'string' ? code : '',
      type,
      category,
      discountValue: Number(discountValue) || 0,
      durationDays: Number(durationDays) || 30,
      targetPlan,
      applicableProducts,
      maxRedemptions: maxRedemptions !== undefined ? Number(maxRedemptions) : undefined,
      perStudentLimit: perStudentLimit !== undefined ? Number(perStudentLimit) : undefined,
      startDate: startDate !== undefined ? Number(startDate) : undefined,
      expiryDate: expiryDate !== undefined ? Number(expiryDate) : undefined,
      description: typeof description === 'string' ? description : undefined,
      adminEmail,
    });

    if (!result.success || !result.coupon) {
      res.status(400).json({ success: false, error: result.error || 'Failed to create coupon.' });
      return;
    }

    res.json({ success: true, coupon: result.coupon });
  } catch (err: unknown) {
    console.error('[API /api/admin/coupons error]:', err);
    res.status(500).json({ success: false, error: 'Failed to create coupon' });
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

app.get('/api/admin/config', requireAdmin, (_req: Request, res: Response) => {
  try {
    res.json({
      success: true,
      merchantConfig: subscriptionStore.getMerchantConfig(),
    });
  } catch (err: unknown) {
    console.error('[API /api/admin/config get error]:', err);
    res.status(500).json({ success: false, error: 'Failed to retrieve merchant config' });
  }
});

app.post('/api/admin/config', requireAdmin, (req: Request, res: Response) => {
  try {
    const adminEmail = getRequestAdminEmail(req);
    const {
      merchantUpiId,
      merchantName,
      merchantBank,
      accountNumber,
      ifscCode,
      accountType,
      branchName,
      qrImageUrl,
      instructions,
    } = req.body || {};

    const updated = subscriptionStore.updateMerchantConfig(
      {
        merchantUpiId,
        merchantName,
        merchantBank,
        accountNumber,
        ifscCode,
        accountType,
        branchName,
        qrImageUrl,
        instructions,
      },
      adminEmail
    );
    res.json({ success: true, merchantConfig: updated });
  } catch (err: unknown) {
    console.error('[API /api/admin/config error]:', err);
    res.status(500).json({ success: false, error: 'Failed to update merchant config' });
  }
});

// --- STUDY AI ROUTES (WITH USAGE ENFORCEMENT & RATE LIMITING) ---
app.get('/api/providers/status', (_req: Request, res: Response) => {
  try {
    const status = orchestrator.getStatus();
    res.json({ success: true, status });
  } catch (err: unknown) {
    console.error('[API /api/providers/status error]:', err);
    res.status(500).json({ success: false, error: 'Failed to retrieve provider status' });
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
    res.status(500).json({ success: false, error: 'Chat processing failed. Please try again.' });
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
    res.status(500).json({ success: false, error: 'Photo solving failed. Please try again.' });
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
    res.status(500).json({ success: false, error: 'Exam generation failed. Please try again.' });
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
    console.error('[API /api/evaluate-answer error]:', err);
    res.status(500).json({ success: false, error: 'Answer evaluation failed. Please try again.' });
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
    console.error('[API /api/evaluate-oral-answer error]:', err);
    res.status(500).json({ success: false, error: 'Oral evaluation failed. Please try again.' });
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
    console.error('[API /api/analyze-doc error]:', err);
    res.status(500).json({ success: false, error: 'Document analysis failed. Please try again.' });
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
    res.status(500).json({ success: false, error: 'Study Pack generation failed. Please try again.' });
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
    res.status(500).json({ success: false, error: 'Document OCR extraction failed. Please try again.' });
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
    res.status(500).json({ success: false, error: 'Failed to generate study schedule. Please try again.' });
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

export { app };

if (process.env.NODE_ENV !== 'test' && process.env.ORYQEN_DISABLE_AUTO_START !== '1') {
  startServer().catch(err => {
    console.error('[Fatal Error starting server]:', err);
    process.exit(1);
  });
}
