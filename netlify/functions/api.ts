import path from 'node:path';
import { studyService } from '../../server/studyService.js';
import { orchestrator } from '../../server/providers/orchestrator.js';
import {
  isFirebaseVerificationConfigured,
  verifyFirebaseIdToken,
  VerifiedFirebaseUser,
} from '../../server/auth/firebaseTokenVerifier.js';
import { rateLimiter } from '../../server/auth/rateLimiter.js';
import { subscriptionStore } from '../../server/subscriptionStore.js';
import type { ProductId } from '../../server/payments/types.js';

export interface HandlerEvent {
  path: string;
  httpMethod: string;
  headers: Record<string, string | undefined>;
  body: string | null;
  queryStringParameters?: Record<string, string | undefined> | null;
  multiValueQueryStringParameters?: Record<string, string[] | undefined> | null;
  rawQuery?: string;
  rawUrl?: string;
}

export interface HandlerResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const ALLOWED_LOCAL_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'https://oryqen.netlify.app',
  'https://oryqenprep.dpdns.org',
]);

const QUERY_ADMIN_CREDENTIAL_KEYS = new Set([
  'token',
  'admintoken',
  'admin_token',
  'x-admin-token',
  'password',
  'adminpassword',
  'admin_password',
  'x-admin-password',
]);

const LARGE_UPLOAD_ROUTES = new Set([
  '/solve-photo',
  '/study-generator/ocr',
  '/analyze-doc',
  '/payments/request',
]);

function getHeader(
  headers: Record<string, string | undefined> | undefined,
  name: string
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() === target && typeof val === 'string') {
      return val;
    }
  }
  return undefined;
}

function getEdgeClientIp(event: HandlerEvent): string {
  const nfIp = getHeader(event.headers, 'x-nf-client-connection-ip');
  if (nfIp && nfIp.trim()) return nfIp.trim();
  return 'unknown';
}

function resolveAllowedOrigin(rawOrigin?: string): string | null {
  if (!rawOrigin) return null;
  const cleanOrigin = rawOrigin.replace(/\/$/, '');
  if (ALLOWED_LOCAL_ORIGINS.has(cleanOrigin)) return cleanOrigin;

  const envUrls = [process.env.URL, process.env.DEPLOY_PRIME_URL, process.env.ALLOWED_ORIGIN]
    .filter((u): u is string => Boolean(u))
    .map(u => u.replace(/\/$/, ''));
  if (envUrls.includes(cleanOrigin)) return cleanOrigin;

  return null;
}

function buildCorsHeaders(event: HandlerEvent, extraHeaders: Record<string, string> = {}): Record<string, string> {
  const rawOrigin = getHeader(event.headers, 'origin');
  const allowedOrigin = resolveAllowedOrigin(rawOrigin);

  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-product-id, x-admin-token',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
    ...extraHeaders,
  };

  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }

  return headers;
}

function normalizeRoutePath(rawPath: string): string {
  const pathOnly = (rawPath || '/').split('?')[0];
  let decoded = pathOnly;
  try {
    decoded = decodeURIComponent(pathOnly);
  } catch {
    decoded = pathOnly;
  }
  const normalized = path.posix.normalize(decoded.startsWith('/') ? decoded : `/${decoded}`);
  let clean = normalized
    .replace(/^\/\.netlify\/functions\/api(?=\/|$)/, '')
    .replace(/^\/api(?=\/|$)/, '');
  if (!clean.startsWith('/')) clean = `/${clean}`;
  clean = path.posix.normalize(clean);
  if (clean.length > 1 && clean.endsWith('/')) {
    clean = clean.slice(0, -1);
  }
  return clean;
}

function extractQueryParams(event: HandlerEvent): {
  keysLower: Set<string>;
  values: Record<string, string>;
} {
  const keysLower = new Set<string>();
  const values: Record<string, string> = {};

  const recordParam = (key: string, val?: string | null) => {
    if (!key) return;
    keysLower.add(key.toLowerCase());
    if (typeof val === 'string' && !(key in values)) {
      values[key] = val;
    }
  };

  if (event.queryStringParameters) {
    for (const [k, v] of Object.entries(event.queryStringParameters)) {
      recordParam(k, v);
    }
  }

  if (event.multiValueQueryStringParameters) {
    for (const [k, vals] of Object.entries(event.multiValueQueryStringParameters)) {
      recordParam(k, Array.isArray(vals) ? vals[0] : undefined);
    }
  }

  const parseQueryString = (qs?: string) => {
    if (!qs) return;
    const cleaned = qs.startsWith('?') ? qs.slice(1) : qs;
    if (!cleaned) return;
    const params = new URLSearchParams(cleaned);
    for (const [k, v] of params.entries()) {
      recordParam(k, v);
    }
  };

  parseQueryString(event.rawQuery);

  if (event.rawUrl) {
    try {
      const parsed = new URL(event.rawUrl);
      for (const [k, v] of parsed.searchParams.entries()) {
        recordParam(k, v);
      }
    } catch {
      const qIdx = event.rawUrl.indexOf('?');
      if (qIdx >= 0) parseQueryString(event.rawUrl.slice(qIdx + 1));
    }
  }

  if (event.path && event.path.includes('?')) {
    parseQueryString(event.path.split('?').slice(1).join('?'));
  }

  return { keysLower, values };
}

function extractBearerToken(event: HandlerEvent): string | null {
  const authHeader = getHeader(event.headers, 'authorization');
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function parseJsonBody(
  body: string | null,
  maxBytes: number,
  headers: Record<string, string>
): { ok: true; payload: Record<string, any> } | { ok: false; response: HandlerResponse } {
  if (body && body.length > maxBytes) {
    return {
      ok: false,
      response: {
        statusCode: 413,
        headers,
        body: JSON.stringify({ success: false, error: 'Request payload too large.' }),
      },
    };
  }
  if (!body || !body.trim()) {
    return { ok: true, payload: {} };
  }
  try {
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        response: {
          statusCode: 400,
          headers,
          body: JSON.stringify({ success: false, error: 'JSON object request body is required.' }),
        },
      };
    }
    return { ok: true, payload: parsed as Record<string, any> };
  } catch {
    return {
      ok: false,
      response: {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'Invalid JSON request body.' }),
      },
    };
  }
}

function validateImagePayload(imageBase64?: string, mimeType?: string): string | null {
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return 'Valid base64 image data is required.';
  }
  if (imageBase64.length > 14_000_000) {
    return 'Image file exceeds the maximum allowed upload size (10 MB).';
  }
  let rawPayload = imageBase64.trim();
  const dataUriMatch = rawPayload.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUriMatch) {
    if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(dataUriMatch[1])) {
      return 'Unsupported image format. Please upload PNG, JPEG, or WebP.';
    }
    rawPayload = dataUriMatch[2].trim();
  } else if (mimeType && !/^image\/(png|jpeg|jpg|webp|gif)$/i.test(mimeType)) {
    return 'Unsupported image format. Please upload PNG, JPEG, or WebP.';
  }

  const cleanB64 = rawPayload.replace(/\s+/g, '');
  if (!cleanB64 || cleanB64.length < 16 || !/^[A-Za-z0-9+/=]+$/.test(cleanB64.slice(0, 64))) {
    return 'Invalid base64 image encoding.';
  }
  const headerBuf = Buffer.from(cleanB64.slice(0, 64), 'base64');
  if (headerBuf.length < 8) {
    return 'Corrupted or incomplete image file.';
  }
  const headUtf8 = headerBuf.toString('utf-8').toLowerCase();
  if (headUtf8.includes('<svg') || headUtf8.includes('<html') || headUtf8.includes('<script') || headUtf8.includes('<!doctype')) {
    return 'Active markup/SVG uploads are blocked for security.';
  }

  const isPng = headerBuf[0] === 0x89 && headerBuf[1] === 0x50 && headerBuf[2] === 0x4e && headerBuf[3] === 0x47;
  const isJpeg = headerBuf[0] === 0xff && headerBuf[1] === 0xd8 && headerBuf[2] === 0xff;
  const isGif = headerBuf[0] === 0x47 && headerBuf[1] === 0x49 && headerBuf[2] === 0x46 && headerBuf[3] === 0x38;
  const isWebp =
    headerBuf.length >= 12 &&
    headerBuf.slice(0, 4).toString('ascii') === 'RIFF' &&
    headerBuf.slice(8, 12).toString('ascii') === 'WEBP';

  if (!isPng && !isJpeg && !isGif && !isWebp) {
    return 'Invalid image signature. Only real PNG, JPEG, GIF, and WebP images are accepted.';
  }
  return null;
}

function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  headers: Record<string, string>
) {
  const rl = rateLimiter.checkAndRecord(key, maxRequests, windowMs);
  const rateHeaders: Record<string, string> = {
    ...headers,
    'X-RateLimit-Limit': String(maxRequests),
    'X-RateLimit-Remaining': String(rl.remaining),
  };
  if (!rl.allowed) {
    return {
      allowed: false as const,
      response: {
        statusCode: 429,
        headers: {
          ...rateHeaders,
          'Retry-After': String(rl.retryAfterSeconds),
        },
        body: JSON.stringify({
          success: false,
          error: `Too many requests. Please wait ${rl.retryAfterSeconds}s before trying again.`,
          code: 'RATE_LIMITED',
          retryAfterSeconds: rl.retryAfterSeconds,
        }),
      },
    };
  }
  return { allowed: true as const, headers: rateHeaders };
}

function getPublicMerchantConfig() {
  const merchantConfig = subscriptionStore.getMerchantConfig();
  return {
    merchantUpiId: merchantConfig.merchantUpiId,
    merchantName: merchantConfig.merchantName,
    merchantBank: merchantConfig.merchantBank,
    qrImageUrl: merchantConfig.qrImageUrl,
    instructions: merchantConfig.instructions,
  };
}

function resolveActorIdentity(
  verifiedUser: VerifiedFirebaseUser | null,
  edgeIp: string
): { email: string; uid?: string; isVerified: boolean } {
  if (verifiedUser) {
    return {
      email: verifiedUser.email,
      uid: verifiedUser.uid,
      isVerified: true,
    };
  }
  const safeIp = edgeIp.replace(/[^a-zA-Z0-9._-]/g, '_');
  return {
    email: `guest-${safeIp}@guest.oryqen.local`,
    uid: undefined,
    isVerified: false,
  };
}

function resolveProductId(
  event: HandlerEvent,
  queryValues: Record<string, string>,
  payload?: Record<string, any>
): ProductId {
  const raw =
    getHeader(event.headers, 'x-product-id') ||
    queryValues.productId ||
    (typeof payload?.productId === 'string' ? payload.productId : '');
  return subscriptionStore.normalizeProductId(raw);
}

async function handleAdminRoute(
  event: HandlerEvent,
  cleanPath: string,
  baseHeaders: Record<string, string>
): Promise<HandlerResponse> {
  const adminHeaders = {
    ...baseHeaders,
    'Cache-Control': 'no-store',
  };
  const edgeIp = getEdgeClientIp(event);
  const { keysLower, values: queryValues } = extractQueryParams(event);

  for (const key of keysLower) {
    if (QUERY_ADMIN_CREDENTIAL_KEYS.has(key)) {
      return {
        statusCode: 400,
        headers: adminHeaders,
        body: JSON.stringify({
          success: false,
          error: 'Admin credentials and session tokens must not be passed in URL query parameters.',
          code: 'QUERY_TOKEN_FORBIDDEN',
        }),
      };
    }
  }

  const method = (event.httpMethod || 'GET').toUpperCase();
  const isAuthStatusRoute = method === 'GET' && cleanPath === '/admin/auth/status';
  const isAuthCheckRoute = method === 'GET' && cleanPath === '/admin/auth/check';
  const isAuthLogoutRoute = method === 'POST' && cleanPath === '/admin/auth/logout';
  const isAuthMutationRoute =
    method === 'POST' &&
    (cleanPath === '/admin/auth/bootstrap' ||
      cleanPath === '/admin/auth/verify-firebase' ||
      cleanPath === '/admin/auth/verify-password');

  // Strict rate limit on all admin authentication endpoints
  if (isAuthStatusRoute || isAuthCheckRoute || isAuthLogoutRoute || isAuthMutationRoute) {
    const authRl = checkRateLimit(`netlify-admin-auth:${edgeIp}`, 12, 60_000, adminHeaders);
    if (!authRl.allowed) return authRl.response;
  }

  // Logout never leaks privileges; revokes any local session token
  if (isAuthLogoutRoute) {
    const adminToken = getHeader(event.headers, 'x-admin-token');
    subscriptionStore.revokeAdminSession(adminToken);
    return {
      statusCode: 200,
      headers: adminHeaders,
      body: JSON.stringify({ success: true, message: 'Admin session locked.' }),
    };
  }

  const firebaseReady = isFirebaseVerificationConfigured();
  const allowlistReady = subscriptionStore.isAdminAllowlistConfigured();

  // Fail closed on protected/auth-mutation admin routes BEFORE attempting token verification
  if (!isAuthStatusRoute && !isAuthCheckRoute) {
    if (!firebaseReady) {
      if (!isAuthMutationRoute) {
        const failRl = checkRateLimit(`netlify-admin-auth:${edgeIp}`, 12, 60_000, adminHeaders);
        if (!failRl.allowed) return failRl.response;
      }
      return {
        statusCode: 503,
        headers: adminHeaders,
        body: JSON.stringify({
          success: false,
          error: 'Admin authentication unavailable: Firebase token verification is not configured.',
          code: 'ADMIN_AUTH_MISCONFIGURED',
          needsAuth: true,
        }),
      };
    }

    if (!allowlistReady) {
      if (!isAuthMutationRoute) {
        const failRl = checkRateLimit(`netlify-admin-auth:${edgeIp}`, 12, 60_000, adminHeaders);
        if (!failRl.allowed) return failRl.response;
      }
      return {
        statusCode: 403,
        headers: adminHeaders,
        body: JSON.stringify({
          success: false,
          error: 'Admin authentication unavailable: Server admin allowlist is not configured.',
          code: isAuthMutationRoute ? 'ADMIN_ALLOWLIST_MISSING' : 'ADMIN_CONFIG_MISSING',
          needsAuth: true,
        }),
      };
    }
  }

  // Verify Bearer token when supplied (reject explicitly invalid/expired tokens with 401)
  const bearerToken = extractBearerToken(event);
  let verifiedUser: VerifiedFirebaseUser | null = null;
  if (bearerToken && firebaseReady) {
    verifiedUser = await verifyFirebaseIdToken(bearerToken);
    if (!verifiedUser) {
      if (!isAuthStatusRoute && !isAuthCheckRoute && !isAuthMutationRoute) {
        const failRl = checkRateLimit(`netlify-admin-auth:${edgeIp}`, 12, 60_000, adminHeaders);
        if (!failRl.allowed) return failRl.response;
      }
      return {
        statusCode: 401,
        headers: adminHeaders,
        body: JSON.stringify({
          success: false,
          error: 'Invalid or expired authentication session. Please sign in again.',
          code: 'AUTH_INVALID_TOKEN',
        }),
      };
    }
  }

  const securityReady = firebaseReady && allowlistReady;
  const isVerifiedAdmin = Boolean(
    securityReady &&
      verifiedUser?.email &&
      verifiedUser.emailVerified === true &&
      subscriptionStore.isAuthorizedAdmin(verifiedUser.email)
  );

  if (isAuthStatusRoute) {
    const status = subscriptionStore.getAdminAuthStatus();
    return {
      statusCode: 200,
      headers: adminHeaders,
      body: JSON.stringify({
        success: true,
        requiresBootstrap: isVerifiedAdmin ? status.requiresBootstrap : false,
        hasEnvPasscode: isVerifiedAdmin ? status.usesEnvPasscode : false,
        hasStoredHash: isVerifiedAdmin ? status.hasConfiguredPasscode : false,
        isVerifiedAdminEmail: isVerifiedAdmin,
      }),
    };
  }

  if (isAuthCheckRoute) {
    return {
      statusCode: 200,
      headers: adminHeaders,
      body: JSON.stringify({
        success: true,
        isAuthenticated: isVerifiedAdmin,
      }),
    };
  }

  // Require verified Firebase Bearer token on ALL admin endpoints (never trust spoofed headers or x-admin-token alone)
  if (!verifiedUser) {
    if (!isAuthMutationRoute) {
      const failRl = checkRateLimit(`netlify-admin-auth:${edgeIp}`, 12, 60_000, adminHeaders);
      if (!failRl.allowed) return failRl.response;
    }
    return {
      statusCode: 401,
      headers: adminHeaders,
      body: JSON.stringify({
        success: false,
        error: 'Google or Email sign-in verification is required for this operation.',
        code: 'AUTH_REQUIRED',
        needsAuth: true,
      }),
    };
  }

  if (verifiedUser.emailVerified !== true || !subscriptionStore.isAuthorizedAdmin(verifiedUser.email)) {
    if (!isAuthMutationRoute) {
      const failRl = checkRateLimit(`netlify-admin-auth:${edgeIp}`, 12, 60_000, adminHeaders);
      if (!failRl.allowed) return failRl.response;
    }
    return {
      statusCode: 403,
      headers: adminHeaders,
      body: JSON.stringify({
        success: false,
        error: 'Access denied: Signed-in account is not an authorized verified administrator.',
        code: 'ADMIN_FORBIDDEN',
        needsAuth: true,
      }),
    };
  }

  const actorEmail = verifiedUser.email;

  if (isAuthMutationRoute) {
    const bodyLimit = 64 * 1024;
    const parsed = parseJsonBody(event.body, bodyLimit, adminHeaders);
    if (!parsed.ok) return parsed.response;
    const body = parsed.payload;

    if (cleanPath === '/admin/auth/bootstrap') {
      const result = subscriptionStore.bootstrapAdminPasscode(
        typeof body.passcode === 'string' ? body.passcode : '',
        actorEmail
      );
      if (!result.success) {
        return {
          statusCode: 400,
          headers: adminHeaders,
          body: JSON.stringify({ success: false, error: result.error }),
        };
      }
      const session = subscriptionStore.createAdminSession(actorEmail);
      return {
        statusCode: 200,
        headers: adminHeaders,
        body: JSON.stringify({
          success: true,
          message: 'Administrator passcode claimed and hashed securely.',
          token: session.token,
          expiresAt: session.expiresAt,
          adminEmail: actorEmail,
        }),
      };
    }

    if (cleanPath === '/admin/auth/verify-firebase') {
      const session = subscriptionStore.createAdminSession(actorEmail);
      return {
        statusCode: 200,
        headers: adminHeaders,
        body: JSON.stringify({
          success: true,
          message: 'Admin verified via Firebase Authentication.',
          token: session.token,
          expiresAt: session.expiresAt,
          adminEmail: actorEmail,
        }),
      };
    }

    if (cleanPath === '/admin/auth/verify-password') {
      if (!body.password || typeof body.password !== 'string') {
        return {
          statusCode: 400,
          headers: adminHeaders,
          body: JSON.stringify({ success: false, error: 'Password is required.' }),
        };
      }
      if (subscriptionStore.getAdminAuthStatus().requiresBootstrap) {
        return {
          statusCode: 400,
          headers: adminHeaders,
          body: JSON.stringify({
            success: false,
            error:
              'No admin passcode configured yet. Sign in with the authorized Google Admin account to complete first-time setup.',
            requiresBootstrap: true,
          }),
        };
      }
      if (!subscriptionStore.verifyAdminPassword(body.password)) {
        return {
          statusCode: 401,
          headers: adminHeaders,
          body: JSON.stringify({
            success: false,
            error: 'Incorrect administrator passcode. Access denied.',
          }),
        };
      }
      const session = subscriptionStore.createAdminSession(actorEmail);
      return {
        statusCode: 200,
        headers: adminHeaders,
        body: JSON.stringify({
          success: true,
          message: 'Admin authentication successful.',
          token: session.token,
          expiresAt: session.expiresAt,
          adminEmail: actorEmail,
        }),
      };
    }
  }

  // Rate limit verified admin API operations
  const opsRl = checkRateLimit(
    `netlify-admin-ops:${verifiedUser.uid}:${edgeIp}`,
    60,
    60_000,
    adminHeaders
  );
  if (!opsRl.allowed) return opsRl.response;
  const responseHeaders = opsRl.headers;

  if (method === 'GET' && cleanPath === '/admin/payments') {
    const requests = subscriptionStore.getPaymentRequests({
      status: queryValues.status,
      search: queryValues.search,
    });
    const orders = subscriptionStore.getPaymentOrders();
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({ success: true, requests, orders }),
    };
  }

  const paymentReviewMatch = method === 'POST' ? cleanPath.match(/^\/admin\/payments\/([^/]+)\/review$/) : null;
  if (paymentReviewMatch) {
    const parsed = parseJsonBody(event.body, 1_048_576, responseHeaders);
    if (!parsed.ok) return parsed.response;
    const body = parsed.payload;
    const id = decodeURIComponent(paymentReviewMatch[1]);
    const action = body.action;
    if (action !== 'approve' && action !== 'reject') {
      return {
        statusCode: 400,
        headers: responseHeaders,
        body: JSON.stringify({ success: false, error: 'Action must be approve or reject.' }),
      };
    }
    const result = subscriptionStore.reviewPaymentRequest(id, action, actorEmail, {
      approvedPlan: body.approvedPlan,
      approvedProductIds: body.approvedProductIds,
      approvedDuration: body.approvedDuration,
      adminNotes: body.adminNotes,
      rejectionReason: body.rejectionReason,
    });
    if (!result.success || !result.request) {
      return {
        statusCode: 400,
        headers: responseHeaders,
        body: JSON.stringify({ success: false, error: result.error || 'Failed to review request.' }),
      };
    }
    const updatedSub = subscriptionStore.getSubscription(result.request.studentEmail);
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({
        success: true,
        message: `Payment request ${action}d successfully.`,
        paymentRequest: result.request,
        subscription: updatedSub,
      }),
    };
  }

  if (method === 'GET' && cleanPath === '/admin/coupons') {
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({
        success: true,
        coupons: subscriptionStore.getCoupons(),
        redemptions: subscriptionStore.getRedemptions(),
      }),
    };
  }

  if (method === 'POST' && cleanPath === '/admin/coupons') {
    const parsed = parseJsonBody(event.body, 1_048_576, responseHeaders);
    if (!parsed.ok) return parsed.response;
    const body = parsed.payload;
    const result = subscriptionStore.createCoupon({
      code: typeof body.code === 'string' ? body.code : '',
      type: body.type,
      category: body.category,
      discountValue: Number(body.discountValue) || 0,
      durationDays: Number(body.durationDays) || 30,
      targetPlan: body.targetPlan,
      applicableProducts: body.applicableProducts,
      maxRedemptions: body.maxRedemptions !== undefined ? Number(body.maxRedemptions) : undefined,
      perStudentLimit: body.perStudentLimit !== undefined ? Number(body.perStudentLimit) : undefined,
      startDate: body.startDate !== undefined ? Number(body.startDate) : undefined,
      expiryDate: body.expiryDate !== undefined ? Number(body.expiryDate) : undefined,
      description: typeof body.description === 'string' ? body.description : undefined,
      adminEmail: actorEmail,
    });
    if (!result.success || !result.coupon) {
      return {
        statusCode: 400,
        headers: responseHeaders,
        body: JSON.stringify({ success: false, error: result.error || 'Failed to create coupon.' }),
      };
    }
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({ success: true, coupon: result.coupon }),
    };
  }

  const couponToggleMatch = method === 'PATCH' ? cleanPath.match(/^\/admin\/coupons\/([^/]+)\/toggle$/) : null;
  if (couponToggleMatch) {
    const id = decodeURIComponent(couponToggleMatch[1]);
    const result = subscriptionStore.toggleCouponStatus(id, actorEmail);
    if (!result.success || !result.coupon) {
      return {
        statusCode: 404,
        headers: responseHeaders,
        body: JSON.stringify({ success: false, error: result.error || 'Coupon not found.' }),
      };
    }
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({ success: true, coupon: result.coupon }),
    };
  }

  if (method === 'POST' && cleanPath === '/admin/plans/price') {
    const parsed = parseJsonBody(event.body, 1_048_576, responseHeaders);
    if (!parsed.ok) return parsed.response;
    const { planId, monthlyPrice, yearlyPrice } = parsed.payload;
    if (!planId || monthlyPrice === undefined || yearlyPrice === undefined) {
      return {
        statusCode: 400,
        headers: responseHeaders,
        body: JSON.stringify({
          success: false,
          error: 'planId, monthlyPrice and yearlyPrice are required.',
        }),
      };
    }
    const ok = subscriptionStore.updatePlanPrice(
      planId,
      Number(monthlyPrice),
      Number(yearlyPrice),
      actorEmail
    );
    if (!ok) {
      return {
        statusCode: 404,
        headers: responseHeaders,
        body: JSON.stringify({ success: false, error: 'Plan not found.' }),
      };
    }
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({ success: true, plans: subscriptionStore.getPlans() }),
    };
  }

  const productPlanMatch = method === 'POST' ? cleanPath.match(/^\/admin\/product-plans\/([^/]+)$/) : null;
  if (productPlanMatch) {
    const parsed = parseJsonBody(event.body, 1_048_576, responseHeaders);
    if (!parsed.ok) return parsed.response;
    const productId = subscriptionStore.normalizeProductId(decodeURIComponent(productPlanMatch[1]));
    const { monthlyPrice, yearlyPrice, freeLimits, premiumLimits } = parsed.payload;
    const updated = subscriptionStore.updateProductPlan(
      productId,
      { monthlyPrice, yearlyPrice, freeLimits, premiumLimits },
      actorEmail
    );
    if (!updated) {
      return {
        statusCode: 404,
        headers: responseHeaders,
        body: JSON.stringify({ success: false, error: 'Product plan not found.' }),
      };
    }
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({
        success: true,
        productPlan: updated,
        products: subscriptionStore.getProductPlans(),
      }),
    };
  }

  if (method === 'POST' && cleanPath === '/admin/family-discount') {
    const parsed = parseJsonBody(event.body, 1_048_576, responseHeaders);
    if (!parsed.ok) return parsed.response;
    const percent = Number(parsed.payload.familyDiscountPercent);
    if (!Number.isFinite(percent)) {
      return {
        statusCode: 400,
        headers: responseHeaders,
        body: JSON.stringify({ success: false, error: 'Valid familyDiscountPercent required.' }),
      };
    }
    const updated = subscriptionStore.updateFamilyDiscountPercent(percent, actorEmail);
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({ success: true, familyDiscountPercent: updated }),
    };
  }

  if (method === 'GET' && cleanPath === '/admin/subscriptions') {
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({
        success: true,
        productSubscriptions: subscriptionStore.getAllProductSubscriptions(),
        families: subscriptionStore.getAllFamiliesSummary(),
      }),
    };
  }

  if (method === 'POST' && cleanPath === '/admin/subscriptions/grant') {
    const parsed = parseJsonBody(event.body, 1_048_576, responseHeaders);
    if (!parsed.ok) return parsed.response;
    const { studentEmail, productId, billingDuration, durationDays } = parsed.payload;
    if (!studentEmail || typeof studentEmail !== 'string' || !studentEmail.includes('@')) {
      return {
        statusCode: 400,
        headers: responseHeaders,
        body: JSON.stringify({ success: false, error: 'Valid student email is required.' }),
      };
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
      adminEmail: actorEmail,
    });
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({ success: true, subscription: rec }),
    };
  }

  if (method === 'POST' && cleanPath === '/admin/subscriptions/revoke') {
    const parsed = parseJsonBody(event.body, 1_048_576, responseHeaders);
    if (!parsed.ok) return parsed.response;
    const { studentEmail, productId } = parsed.payload;
    if (!studentEmail || typeof studentEmail !== 'string') {
      return {
        statusCode: 400,
        headers: responseHeaders,
        body: JSON.stringify({ success: false, error: 'studentEmail is required.' }),
      };
    }
    const ok = subscriptionStore.revokeProductSubscription(
      studentEmail,
      subscriptionStore.normalizeProductId(productId),
      actorEmail
    );
    if (!ok) {
      return {
        statusCode: 404,
        headers: responseHeaders,
        body: JSON.stringify({ success: false, error: 'Active product subscription not found.' }),
      };
    }
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({ success: true, message: 'Subscription revoked.' }),
    };
  }

  if (method === 'GET' && cleanPath === '/admin/analytics') {
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({
        success: true,
        analytics: subscriptionStore.getAdminAnalytics(),
        families: subscriptionStore.getAllFamiliesSummary(),
        products: subscriptionStore.getProductPlans(),
      }),
    };
  }

  if (method === 'GET' && cleanPath === '/admin/audit-logs') {
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({
        success: true,
        logs: subscriptionStore.getAdminAuditLogs(),
      }),
    };
  }

  if (method === 'GET' && cleanPath === '/admin/config') {
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({
        success: true,
        merchantConfig: subscriptionStore.getMerchantConfig(),
      }),
    };
  }

  if (method === 'POST' && cleanPath === '/admin/config') {
    const parsed = parseJsonBody(event.body, 2_097_152, responseHeaders);
    if (!parsed.ok) return parsed.response;
    const body = parsed.payload;
    const updated = subscriptionStore.updateMerchantConfig(
      {
        merchantUpiId: body.merchantUpiId,
        merchantName: body.merchantName,
        merchantBank: body.merchantBank,
        accountNumber: body.accountNumber,
        ifscCode: body.ifscCode,
        accountType: body.accountType,
        branchName: body.branchName,
        qrImageUrl: body.qrImageUrl,
        instructions: body.instructions,
      },
      actorEmail
    );
    return {
      statusCode: 200,
      headers: responseHeaders,
      body: JSON.stringify({ success: true, merchantConfig: updated }),
    };
  }

  return {
    statusCode: 404,
    headers: responseHeaders,
    body: JSON.stringify({ success: false, error: `Admin endpoint not found: ${cleanPath}` }),
  };
}

export const handler = async (event: HandlerEvent): Promise<HandlerResponse> => {
  const headers = buildCorsHeaders(event);

  if ((event.httpMethod || '').toUpperCase() === 'OPTIONS') {
    const rawOrigin = getHeader(event.headers, 'origin');
    if (rawOrigin && !headers['Access-Control-Allow-Origin']) {
      return { statusCode: 403, headers, body: JSON.stringify({ success: false, error: 'Origin not allowed' }) };
    }
    return { statusCode: 204, headers, body: '' };
  }

  const cleanPath = normalizeRoutePath(event.path);
  const method = (event.httpMethod || 'GET').toUpperCase();
  const edgeIp = getEdgeClientIp(event);
  const { values: queryValues } = extractQueryParams(event);

  try {
    // 1. Public health, provider status, and catalog/plan routes (never require login globally)
    if (method === 'GET' && cleanPath === '/providers/status') {
      const status = orchestrator.getStatus();
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true, status }),
      };
    }

    if (method === 'GET' && cleanPath === '/health') {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ status: 'ok', name: 'ORYQEN STUDY AI Netlify Function' }),
      };
    }

    if (method === 'GET' && cleanPath === '/billing/catalog') {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          products: subscriptionStore.getProductPlans(),
          legacyPlans: subscriptionStore.getPlans(),
          familyDiscountPercent: subscriptionStore.getFamilyDiscountPercent(),
          merchantConfig: getPublicMerchantConfig(),
        }),
      };
    }

    if (method === 'GET' && cleanPath === '/subscription/plans') {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          plans: subscriptionStore.getPlans(),
          productPlans: subscriptionStore.getProductPlans(),
          familyDiscountPercent: subscriptionStore.getFamilyDiscountPercent(),
          merchantConfig: getPublicMerchantConfig(),
        }),
      };
    }

    // 2. All /api/admin/* routes go through strict independent Firebase + allowlist verification
    if (cleanPath === '/admin' || cleanPath.startsWith('/admin/')) {
      return await handleAdminRoute(event, cleanPath, headers);
    }

    // 3. Optional-auth Firebase verification for public/guest preview endpoints
    const token = extractBearerToken(event);
    let verified: VerifiedFirebaseUser | null = null;
    if (token) {
      verified = await verifyFirebaseIdToken(token);
      if (!verified) {
        return {
          statusCode: 401,
          headers,
          body: JSON.stringify({
            success: false,
            error: 'Invalid or expired authentication session. Please sign in again.',
            code: 'AUTH_INVALID_TOKEN',
          }),
        };
      }
    }

    const isOptionalAuthStudentRoute =
      (method === 'GET' &&
        (cleanPath === '/billing/entitlements' ||
          cleanPath === '/usage/summary' ||
          cleanPath === '/subscription/status')) ||
      (method === 'POST' && cleanPath === '/coupons/validate');

    if (isOptionalAuthStudentRoute) {
      const actor = resolveActorIdentity(verified, edgeIp);
      const billingRl = checkRateLimit(
        `netlify-billing:${actor.uid || edgeIp}`,
        30,
        60_000,
        headers
      );
      if (!billingRl.allowed) return billingRl.response;
      const rlHeaders = billingRl.headers;

      if (method === 'GET' && cleanPath === '/billing/entitlements') {
        const activeProductId = resolveProductId(event, queryValues);
        const summary = subscriptionStore.getEntitlementSummary(
          actor.email,
          activeProductId,
          actor.uid
        );
        summary.isAdmin = Boolean(
          isFirebaseVerificationConfigured() &&
            actor.isVerified &&
            verified?.emailVerified === true &&
            subscriptionStore.isAuthorizedAdmin(actor.email)
        );
        return {
          statusCode: 200,
          headers: rlHeaders,
          body: JSON.stringify({
            success: true,
            entitlements: summary,
            verifiedIdentity: actor.isVerified,
          }),
        };
      }

      if (method === 'GET' && cleanPath === '/usage/summary') {
        const activeProductId = resolveProductId(event, queryValues);
        const summary = subscriptionStore.getEntitlementSummary(
          actor.email,
          activeProductId,
          actor.uid
        );
        return {
          statusCode: 200,
          headers: rlHeaders,
          body: JSON.stringify({
            success: true,
            activeProductId,
            activeProduct: summary.products[activeProductId],
            products: summary.products,
          }),
        };
      }

      if (method === 'GET' && cleanPath === '/subscription/status') {
        const activeProductId = resolveProductId(event, queryValues);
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
            verified?.emailVerified === true &&
            subscriptionStore.isAuthorizedAdmin(actor.email)
        );
        entitlements.isAdmin = isAdmin;
        return {
          statusCode: 200,
          headers: rlHeaders,
          body: JSON.stringify({
            success: true,
            subscription,
            planConfig,
            entitlements,
            isAdmin,
            verifiedIdentity: actor.isVerified,
            merchantConfig: getPublicMerchantConfig(),
          }),
        };
      }

      if (method === 'POST' && cleanPath === '/coupons/validate') {
        const parsedBody = parseJsonBody(event.body, 64 * 1024, rlHeaders);
        if (!parsedBody.ok) return parsedBody.response;
        const { code, targetPlan } = parsedBody.payload;
        if (!code || typeof code !== 'string') {
          return {
            statusCode: 400,
            headers: rlHeaders,
            body: JSON.stringify({ success: false, error: 'Coupon code is required.' }),
          };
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
        return {
          statusCode: 200,
          headers: rlHeaders,
          body: JSON.stringify({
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
          }),
        };
      }
    }

    // 4. All AI, payment mutations, and family actions require a cryptographically verified Firebase ID token
    if (!verified) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({
          success: false,
          error: 'Google or Email sign-in verification is required for this operation.',
          code: 'AUTH_REQUIRED',
        }),
      };
    }

    const studentRl = checkRateLimit(`netlify-ai:${verified.uid}:${edgeIp}`, 30, 60_000, headers);
    if (!studentRl.allowed) return studentRl.response;
    const rlHeaders = studentRl.headers;

    const maxBodyBytes = LARGE_UPLOAD_ROUTES.has(cleanPath) ? 15_500_000 : 1_048_576;
    const parsedBody = parseJsonBody(event.body, maxBodyBytes, rlHeaders);
    if (!parsedBody.ok) return parsedBody.response;
    const payload = parsedBody.payload;

    // Student Payments & Family Routes (identity derived strictly from verified token)
    if (method === 'POST' && cleanPath === '/payments/orders') {
      const { productIds, isFamilyBundle, billingDuration, couponCode, studentName } = payload;
      if (!Array.isArray(productIds) || productIds.length === 0) {
        return {
          statusCode: 400,
          headers: rlHeaders,
          body: JSON.stringify({
            success: false,
            error: 'At least one ORYQEN product must be selected to create a payment order.',
          }),
        };
      }
      const result = subscriptionStore.createPaymentOrder({
        userUid: verified.uid,
        studentEmail: verified.email,
        studentName: typeof studentName === 'string' ? studentName : verified.name,
        productIds,
        isFamilyBundle: Boolean(isFamilyBundle),
        billingDuration: billingDuration === 'yearly' ? 'yearly' : 'monthly',
        couponCode: typeof couponCode === 'string' ? couponCode : undefined,
      });
      if (!result.success || !result.order) {
        return {
          statusCode: 400,
          headers: rlHeaders,
          body: JSON.stringify({ success: false, error: result.error || 'Could not create order.' }),
        };
      }
      return {
        statusCode: 200,
        headers: rlHeaders,
        body: JSON.stringify({
          success: true,
          order: result.order,
          merchantConfig: getPublicMerchantConfig(),
        }),
      };
    }

    if (method === 'POST' && cleanPath === '/payments/request') {
      const result = subscriptionStore.createPaymentRequest({
        orderId: payload.orderId,
        userUid: verified.uid,
        studentEmail: verified.email,
        studentName: payload.studentName || verified.name || 'Student',
        payerUpiId: payload.payerUpiId,
        utrNumber: payload.utrNumber,
        plan: payload.plan || 'pro',
        productIds: payload.productIds,
        isFamilyBundle: Boolean(payload.isFamilyBundle),
        duration: payload.duration === 'yearly' ? 'yearly' : 'monthly',
        couponCodeApplied: payload.couponCodeApplied,
        screenshotBase64: payload.screenshotBase64,
      });
      if (!result.success) {
        return {
          statusCode: 400,
          headers: rlHeaders,
          body: JSON.stringify({ success: false, error: result.error }),
        };
      }
      return {
        statusCode: 200,
        headers: rlHeaders,
        body: JSON.stringify({
          success: true,
          message: 'Payment request submitted successfully for manual verification.',
          paymentRequest: result.request,
        }),
      };
    }

    if (method === 'GET' && cleanPath === '/payments/my-requests') {
      return {
        statusCode: 200,
        headers: rlHeaders,
        body: JSON.stringify({
          success: true,
          requests: subscriptionStore.getPaymentRequests({ studentEmail: verified.email }),
          orders: subscriptionStore.getPaymentOrders({ studentEmail: verified.email }),
          redemptions: subscriptionStore.getRedemptions({ studentEmail: verified.email }),
        }),
      };
    }

    if (method === 'POST' && cleanPath === '/coupons/redeem') {
      const productId = resolveProductId(event, queryValues, payload);
      const { code, studentName, targetPlan } = payload;
      if (!code || typeof code !== 'string') {
        return {
          statusCode: 400,
          headers: rlHeaders,
          body: JSON.stringify({ success: false, error: 'Coupon code is required.' }),
        };
      }
      const result = subscriptionStore.redeemCoupon(
        code,
        verified.email,
        studentName || verified.name,
        targetPlan,
        productId
      );
      if (!result.success) {
        return {
          statusCode: 400,
          headers: rlHeaders,
          body: JSON.stringify({ success: false, error: result.error }),
        };
      }
      return {
        statusCode: 200,
        headers: rlHeaders,
        body: JSON.stringify({
          success: true,
          message: 'Coupon redeemed successfully!',
          planGranted: result.planGranted,
          productIdsGranted: result.productIdsGranted,
          durationDaysGranted: result.coupon?.durationDays || 30,
          expiresAt: result.expiresAt,
          subscription: result.subscription,
          discountApplied: result.discountApplied,
        }),
      };
    }

    if (method === 'GET' && cleanPath === '/family/status') {
      const summary = subscriptionStore.getEntitlementSummary(verified.email, 'school', verified.uid);
      return {
        statusCode: 200,
        headers: rlHeaders,
        body: JSON.stringify({
          success: true,
          family: summary.family,
          pendingIncomingInvite: summary.pendingIncomingInvite,
          pendingOutgoingInvites: summary.pendingOutgoingInvites,
          familyDiscountPercent: subscriptionStore.getFamilyDiscountPercent(),
        }),
      };
    }

    if (method === 'POST' && cleanPath.startsWith('/family/')) {
      if (!verified.emailVerified) {
        return {
          statusCode: 403,
          headers: rlHeaders,
          body: JSON.stringify({
            success: false,
            error: 'Please verify your email address (or sign in with Google) to manage Family Plan.',
          }),
        };
      }

      if (cleanPath === '/family/invitations') {
        const result = subscriptionStore.createFamilyInvitation({
          ownerUid: verified.uid,
          ownerEmail: verified.email,
          ownerName: verified.name,
          invitedEmail: typeof payload.invitedEmail === 'string' ? payload.invitedEmail : '',
        });
        if (!result.success) {
          return {
            statusCode: 400,
            headers: rlHeaders,
            body: JSON.stringify({ success: false, error: result.error }),
          };
        }
        return {
          statusCode: 200,
          headers: rlHeaders,
          body: JSON.stringify({ success: true, invitation: result.invitation }),
        };
      }

      const acceptMatch = cleanPath.match(/^\/family\/invitations\/([^/]+)\/accept$/);
      if (acceptMatch) {
        const result = subscriptionStore.acceptFamilyInvitation({
          token: decodeURIComponent(acceptMatch[1]),
          memberUid: verified.uid,
          memberEmail: verified.email,
          memberName: verified.name,
        });
        if (!result.success) {
          return {
            statusCode: 400,
            headers: rlHeaders,
            body: JSON.stringify({ success: false, error: result.error }),
          };
        }
        return {
          statusCode: 200,
          headers: rlHeaders,
          body: JSON.stringify({
            success: true,
            message: 'Welcome to the Family Plan! Your private workspace and limits remain completely independent.',
            family: result.family,
          }),
        };
      }

      const revokeMatch = cleanPath.match(/^\/family\/invitations\/([^/]+)\/revoke$/);
      if (revokeMatch) {
        const result = subscriptionStore.revokeFamilyInvitation(
          decodeURIComponent(revokeMatch[1]),
          verified.email,
          verified.uid
        );
        if (!result.success) {
          return {
            statusCode: 400,
            headers: rlHeaders,
            body: JSON.stringify({ success: false, error: result.error }),
          };
        }
        return {
          statusCode: 200,
          headers: rlHeaders,
          body: JSON.stringify({ success: true, message: 'Invitation revoked.' }),
        };
      }

      if (cleanPath === '/family/remove-member') {
        const result = subscriptionStore.removeFamilyMember({
          actorEmail: verified.email,
          actorUid: verified.uid,
        });
        if (!result.success) {
          return {
            statusCode: 400,
            headers: rlHeaders,
            body: JSON.stringify({ success: false, error: result.error }),
          };
        }
        return {
          statusCode: 200,
          headers: rlHeaders,
          body: JSON.stringify({
            success: true,
            message: 'Family member removed. Their private learning records remain untouched in their own account.',
            family: result.family,
          }),
        };
      }

      if (cleanPath === '/family/transfer-ownership') {
        const result = subscriptionStore.transferFamilyOwnership({
          currentOwnerEmail: verified.email,
          currentOwnerUid: verified.uid,
        });
        if (!result.success) {
          return {
            statusCode: 400,
            headers: rlHeaders,
            body: JSON.stringify({ success: false, error: result.error }),
          };
        }
        return {
          statusCode: 200,
          headers: rlHeaders,
          body: JSON.stringify({
            success: true,
            message: 'Family Plan ownership transferred successfully.',
            family: result.family,
          }),
        };
      }
    }

    // Study AI Routes
    if (method === 'POST') {
      if (cleanPath === '/chat') {
        if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
          return {
            statusCode: 400,
            headers: rlHeaders,
            body: JSON.stringify({ success: false, error: 'Valid messages array is required.' }),
          };
        }
        const response = await studyService.chat(payload as any);
        return { statusCode: 200, headers: rlHeaders, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/solve-photo') {
        const imgErr = validateImagePayload(payload.imageBase64, payload.mimeType);
        if (imgErr) {
          return { statusCode: 400, headers: rlHeaders, body: JSON.stringify({ success: false, error: imgErr }) };
        }
        const response = await studyService.solvePhoto(payload as any);
        return { statusCode: 200, headers: rlHeaders, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/generate-exam') {
        const response = await studyService.generateExamPaper(payload as any);
        return { statusCode: 200, headers: rlHeaders, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/evaluate-answer') {
        const response = await studyService.evaluateSubjectiveAnswer(payload as any);
        return { statusCode: 200, headers: rlHeaders, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/evaluate-oral-answer') {
        const productId = resolveProductId(event, queryValues, payload);
        const entitlements = subscriptionStore.getEntitlementSummary(
          verified.email,
          productId,
          verified.uid
        );
        const productEnt = entitlements.products[productId];
        const hasOralAccess =
          productEnt.tier === 'premium' || Boolean(productEnt.flags.oralVivaAccess);
        if (!hasOralAccess) {
          return {
            statusCode: 403,
            headers: rlHeaders,
            body: JSON.stringify({
              success: false,
              error: `AI Oral Viva Examination requires an active ${productEnt.productName} Premium subscription.`,
              code: 'FEATURE_LOCKED',
              requiredProduct: productId,
            }),
          };
        }
        const { question, studentSpeech, modelAnswer, expectedKeywords, grade, subject } = payload;
        if (!question || !studentSpeech) {
          return {
            statusCode: 400,
            headers: rlHeaders,
            body: JSON.stringify({
              success: false,
              error: 'Question and spoken/transcribed answer are required.',
            }),
          };
        }
        const response = await studyService.evaluateOralAnswer({
          question,
          studentSpeech,
          modelAnswer: modelAnswer || '',
          expectedKeywords: Array.isArray(expectedKeywords) ? expectedKeywords : [],
          grade,
          subject,
        });
        return { statusCode: 200, headers: rlHeaders, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/analyze-doc') {
        const response = await studyService.analyzeDocument(payload as any);
        return { statusCode: 200, headers: rlHeaders, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/study-generator/generate') {
        if (!payload?.sourceMode) {
          return {
            statusCode: 400,
            headers: rlHeaders,
            body: JSON.stringify({ success: false, error: 'Valid study generator payload is required.' }),
          };
        }
        const response = await studyService.generateStudyPack(payload as any);
        return { statusCode: 200, headers: rlHeaders, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/study-generator/ocr') {
        const imgErr = validateImagePayload(payload.imageBase64, payload.mimeType);
        if (imgErr) {
          return { statusCode: 400, headers: rlHeaders, body: JSON.stringify({ success: false, error: imgErr }) };
        }
        const prompt = `You are ORYQEN STUDY AI's High-Precision Document OCR Engine.
Transcribe all readable text, formulas, headings, bullet points, and diagram labels from this study document or handwritten notes page.
${payload.pageNumber ? `Target: Page ${payload.pageNumber}` : ''}
Output clean Markdown with LaTeX for equations.`;
        const ocrResponse = await orchestrator.executeVision(
          prompt,
          payload.imageBase64,
          payload.mimeType || 'image/jpeg'
        );
        return {
          statusCode: 200,
          headers: rlHeaders,
          body: JSON.stringify({ success: true, text: ocrResponse.content, providerUsed: ocrResponse.providerUsed }),
        };
      }

      if (cleanPath === '/generate-study-schedule') {
        const response = await studyService.generateStudySchedule(payload as any);
        return { statusCode: 200, headers: rlHeaders, body: JSON.stringify({ success: true, data: response }) };
      }
    }

    return {
      statusCode: 404,
      headers: rlHeaders,
      body: JSON.stringify({
        success: false,
        error: `Endpoint not found on Netlify Function: ${cleanPath}.`,
      }),
    };
  } catch (err: unknown) {
    console.error('[Netlify API Gateway error]:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ success: false, error: 'Internal server error. Please try again.' }),
    };
  }
};
