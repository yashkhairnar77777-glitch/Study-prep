import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oryqen-netlify-routing-test-'));
const tmpDbPath = path.join(tmpDir, 'subscriptions.netlify.test.json');
const missingFirebaseConfigPath = path.join(tmpDir, 'nonexistent-firebase-config.json');

process.env.NODE_ENV = 'test';
process.env.NETLIFY = 'true';
process.env.ORYQEN_DB_FILE_PATH = tmpDbPath;
process.env.FIREBASE_PROJECT_ID = 'test-oryqen-project';
process.env.FIREBASE_APPLET_CONFIG_PATH = missingFirebaseConfigPath;
process.env.ADMIN_EMAILS = 'admin1@oryqen.test,admin2@oryqen.test';
delete process.env.ADMIN_PASSCODE;

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const originalFetch = globalThis.fetch;

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function mintFirebaseJwt(overrides: {
  uid?: string;
  email?: string;
  email_verified?: boolean;
  aud?: string;
  iss?: string;
  exp?: number;
  iat?: number;
  auth_time?: number;
  kid?: string;
  name?: string;
  tamperSignature?: boolean;
} = {}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const projectId = overrides.aud ?? 'test-oryqen-project';
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: overrides.kid ?? 'test-kid-1',
  };
  const payload = {
    aud: projectId,
    iss: overrides.iss ?? `https://securetoken.google.com/${projectId}`,
    sub: overrides.uid ?? 'uid-netlify-test',
    email: overrides.email ?? 'admin1@oryqen.test',
    email_verified: overrides.email_verified ?? true,
    name: overrides.name ?? 'Netlify Test User',
    iat: overrides.iat ?? nowSec - 10,
    auth_time: overrides.auth_time ?? nowSec - 10,
    exp: overrides.exp ?? nowSec + 3600,
  };

  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(
    JSON.stringify(payload)
  )}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  let signature = signer.sign(privateKey);
  if (overrides.tamperSignature) {
    signature = Buffer.from(signature);
    signature[0] = signature[0] ^ 0xff;
  }

  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/**
 * Mirrors the exact production redirect rule in netlify.toml:
 *   from = "/api/*" -> to = "/.netlify/functions/api/:splat" (status = 200)
 */
function rewriteApiPathToNetlifyFunction(requestPath: string): string {
  const [pathname, query] = requestPath.split('?');
  const rewritten = pathname.startsWith('/api/')
    ? `/.netlify/functions/api/${pathname.slice('/api/'.length)}`
    : pathname === '/api'
      ? '/.netlify/functions/api'
      : pathname;
  return query ? `${rewritten}?${query}` : rewritten;
}

let netlifyHandler: typeof import('../../netlify/functions/api.js').handler;
let ipCounter = 1;

function nextTestIp(): string {
  ipCounter += 1;
  return `203.0.113.${(ipCounter % 250) + 1}`;
}

async function invokeProductionRoute(
  method: string,
  route: string,
  options: {
    body?: unknown;
    rawBody?: string;
    headers?: Record<string, string>;
    ip?: string;
    queryStringParameters?: Record<string, string>;
    multiValueQueryStringParameters?: Record<string, string[]>;
    rawQuery?: string;
    rawUrl?: string;
    skipRewrite?: boolean;
  } = {}
) {
  const targetPath = options.skipRewrite ? route : rewriteApiPathToNetlifyFunction(route);
  const pathOnly = targetPath.split('?')[0];
  const inlineQuery = targetPath.includes('?') ? targetPath.split('?').slice(1).join('?') : undefined;

  const queryParams: Record<string, string> = { ...(options.queryStringParameters || {}) };
  if (inlineQuery) {
    const sp = new URLSearchParams(inlineQuery);
    for (const [k, v] of sp.entries()) {
      if (!(k in queryParams)) queryParams[k] = v;
    }
  }

  const res = await netlifyHandler({
    path: pathOnly,
    httpMethod: method,
    headers: {
      'x-nf-client-connection-ip': options.ip ?? nextTestIp(),
      ...(options.headers || {}),
    },
    body:
      options.rawBody !== undefined
        ? options.rawBody
        : options.body !== undefined
          ? JSON.stringify(options.body)
          : null,
    queryStringParameters: Object.keys(queryParams).length > 0 ? queryParams : null,
    multiValueQueryStringParameters: options.multiValueQueryStringParameters || null,
    rawQuery: options.rawQuery ?? inlineQuery,
    rawUrl: options.rawUrl,
  });

  let json: any = null;
  try {
    json = res.body ? JSON.parse(res.body) : null;
  } catch {
    json = { raw: res.body };
  }

  return {
    status: res.statusCode,
    headers: res.headers,
    json,
  };
}

before(async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url === FIREBASE_CERTS_URL) {
      return new Response(JSON.stringify({ 'test-kid-1': publicKeyPem }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }
    throw new Error(`Unexpected outbound fetch during Netlify routing tests: ${url}`);
  }) as typeof fetch;

  const mod = await import('../../netlify/functions/api.js');
  netlifyHandler = mod.handler;
});

after(() => {
  globalThis.fetch = originalFetch;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Netlify Production Routing Security (/api/* -> /.netlify/functions/api/:splat)', () => {
  const protectedAdminRoutes: Array<{ method: string; path: string; body?: unknown }> = [
    { method: 'GET', path: '/api/admin/payments' },
    { method: 'POST', path: '/api/admin/payments/pay_missing/review', body: { action: 'approve' } },
    { method: 'GET', path: '/api/admin/coupons' },
    { method: 'POST', path: '/api/admin/coupons', body: { code: 'NETLIFY100', type: 'free_pro' } },
    { method: 'PATCH', path: '/api/admin/coupons/cpn_missing/toggle' },
    { method: 'POST', path: '/api/admin/plans/price', body: { planId: 'pro', monthlyPrice: 1, yearlyPrice: 1 } },
    { method: 'POST', path: '/api/admin/product-plans/upsc', body: { monthlyPrice: 1 } },
    { method: 'POST', path: '/api/admin/family-discount', body: { familyDiscountPercent: 99 } },
    { method: 'GET', path: '/api/admin/subscriptions' },
    { method: 'POST', path: '/api/admin/subscriptions/grant', body: { studentEmail: 'x@oryqen.test', productId: 'upsc' } },
    { method: 'POST', path: '/api/admin/subscriptions/revoke', body: { studentEmail: 'x@oryqen.test', productId: 'upsc' } },
    { method: 'GET', path: '/api/admin/analytics' },
    { method: 'GET', path: '/api/admin/audit-logs' },
    { method: 'GET', path: '/api/admin/config' },
    { method: 'POST', path: '/api/admin/config', body: { merchantUpiId: 'evil@upi' } },
  ];

  it('confirms netlify.toml routes /api/* to /.netlify/functions/api/:splat before SPA fallback', () => {
    const netlifyToml = fs.readFileSync(path.resolve(process.cwd(), 'netlify.toml'), 'utf-8');
    const apiRedirectIdx = netlifyToml.indexOf('from = "/api/*"');
    const fnTargetIdx = netlifyToml.indexOf('to = "/.netlify/functions/api/:splat"');
    const spaFallbackIdx = netlifyToml.indexOf('from = "/*"');

    assert.ok(apiRedirectIdx !== -1, 'netlify.toml must define /api/* redirect');
    assert.ok(fnTargetIdx !== -1, 'netlify.toml must target /.netlify/functions/api/:splat');
    assert.ok(spaFallbackIdx !== -1, 'netlify.toml must define /* SPA fallback');
    assert.ok(apiRedirectIdx < spaFallbackIdx, '/api/* redirect must precede /* SPA fallback');
  });

  it('rejects unauthenticated requests and spoofed headers across all Netlify admin routes', async () => {
    for (const ep of [
      { method: 'POST', path: '/api/admin/auth/bootstrap', body: { passcode: 'Attacker123!', email: 'admin1@oryqen.test' } },
      { method: 'POST', path: '/api/admin/auth/verify-firebase' },
      { method: 'POST', path: '/api/admin/auth/verify-password', body: { password: 'Attacker123!', email: 'admin1@oryqen.test' } },
      ...protectedAdminRoutes,
    ]) {
      const res = await invokeProductionRoute(ep.method, ep.path, {
        body: ep.body,
        headers: {
          'x-admin-email': 'admin1@oryqen.test',
          'x-student-email': 'admin1@oryqen.test',
          'x-admin-password': 'Attacker123!',
          'x-admin-token': 'adm_forged_session_token',
        },
      });
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${ep.method} ${ep.path}`);
      assert.equal(res.json.code, 'AUTH_REQUIRED');
      assert.equal(res.headers['Cache-Control'], 'no-store');
    }

    const checkRes = await invokeProductionRoute('GET', '/api/admin/auth/check', {
      headers: {
        'x-admin-email': 'admin1@oryqen.test',
        'x-admin-token': 'adm_forged_session_token',
      },
    });
    assert.equal(checkRes.status, 200);
    assert.equal(checkRes.json.isAuthenticated, false);
  });

  it('blocks credentials in URL query parameters on Netlify admin routes', async () => {
    const adminJwt = mintFirebaseJwt({ email: 'admin1@oryqen.test', email_verified: true });
    const queryCases = [
      { path: '/api/admin/payments?token=adm_leak' },
      { path: '/api/admin/auth/check?adminToken=adm_leak' },
      { path: '/api/admin/auth/verify-password?password=secret' },
      {
        path: '/api/admin/analytics',
        rawQuery: 'x-admin-token=adm_leak',
      },
      {
        path: '/api/admin/config',
        multiValueQueryStringParameters: { admin_password: ['secret'] },
      },
      {
        path: '/.netlify/functions/api/admin/payments?token=inline_leak',
        skipRewrite: true,
      },
    ];

    for (const qc of queryCases) {
      const res = await invokeProductionRoute('GET', qc.path, {
        headers: { Authorization: `Bearer ${adminJwt}` },
        rawQuery: qc.rawQuery,
        multiValueQueryStringParameters: qc.multiValueQueryStringParameters,
        skipRewrite: qc.skipRewrite,
      });
      assert.equal(res.status, 400);
      assert.equal(res.json.code, 'QUERY_TOKEN_FORBIDDEN');
    }
  });

  it('denies non-admin students and unverified admin emails on all Netlify admin routes', async () => {
    const studentJwt = mintFirebaseJwt({
      uid: 'uid-student',
      email: 'student@oryqen.test',
      email_verified: true,
    });
    const unverifiedAdminJwt = mintFirebaseJwt({
      uid: 'uid-unverified-admin',
      email: 'admin1@oryqen.test',
      email_verified: false,
    });

    for (const jwt of [studentJwt, unverifiedAdminJwt]) {
      const statusRes = await invokeProductionRoute('GET', '/api/admin/auth/status', {
        headers: { Authorization: `Bearer ${jwt}` },
      });
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.json.isVerifiedAdminEmail, false);
      assert.equal(statusRes.json.requiresBootstrap, false);

      const checkRes = await invokeProductionRoute('GET', '/api/admin/auth/check', {
        headers: { Authorization: `Bearer ${jwt}` },
      });
      assert.equal(checkRes.status, 200);
      assert.equal(checkRes.json.isAuthenticated, false);

      const bootRes = await invokeProductionRoute('POST', '/api/admin/auth/bootstrap', {
        headers: { Authorization: `Bearer ${jwt}` },
        body: { passcode: 'StudentPass123!' },
      });
      assert.equal(bootRes.status, 403);

      for (const route of protectedAdminRoutes) {
        const res = await invokeProductionRoute(route.method, route.path, {
          headers: {
            Authorization: `Bearer ${jwt}`,
            'x-admin-email': 'admin1@oryqen.test',
          },
          body: route.body,
        });
        assert.equal(res.status, 403, `Expected 403 for forbidden user on ${route.method} ${route.path}`);
        assert.equal(res.json.code, 'ADMIN_FORBIDDEN');
      }
    }
  });

  it('rejects tampered or expired JWTs and fails closed when allowlist or Firebase config is missing', async () => {
    const expiredJwt = mintFirebaseJwt({
      email: 'admin1@oryqen.test',
      exp: Math.floor(Date.now() / 1000) - 60,
    });
    const tamperedJwt = mintFirebaseJwt({
      email: 'admin1@oryqen.test',
      tamperSignature: true,
    });

    for (const badJwt of [expiredJwt, tamperedJwt]) {
      const res = await invokeProductionRoute('GET', '/api/admin/payments', {
        headers: { Authorization: `Bearer ${badJwt}` },
      });
      assert.equal(res.status, 401);
      assert.equal(res.json.code, 'AUTH_INVALID_TOKEN');

      const statusRes = await invokeProductionRoute('GET', '/api/admin/auth/status', {
        headers: { Authorization: `Bearer ${badJwt}` },
      });
      assert.equal(statusRes.status, 401);
      assert.equal(statusRes.json.code, 'AUTH_INVALID_TOKEN');
    }

    const validAdminJwt = mintFirebaseJwt({ email: 'admin1@oryqen.test', email_verified: true });
    const prevAllowlist = process.env.ADMIN_EMAILS;
    const prevProjectId = process.env.FIREBASE_PROJECT_ID;

    try {
      delete process.env.ADMIN_EMAILS;
      const missingAllowlistRes = await invokeProductionRoute('GET', '/api/admin/payments', {
        headers: { Authorization: `Bearer ${validAdminJwt}` },
      });
      assert.equal(missingAllowlistRes.status, 403);
      assert.equal(missingAllowlistRes.json.code, 'ADMIN_CONFIG_MISSING');

      process.env.ADMIN_EMAILS = prevAllowlist;
      delete process.env.FIREBASE_PROJECT_ID;
      const missingFirebaseRes = await invokeProductionRoute('GET', '/api/admin/payments', {
        headers: { Authorization: `Bearer ${validAdminJwt}` },
      });
      assert.equal(missingFirebaseRes.status, 503);
      assert.equal(missingFirebaseRes.json.code, 'ADMIN_AUTH_MISCONFIGURED');
    } finally {
      process.env.ADMIN_EMAILS = prevAllowlist;
      process.env.FIREBASE_PROJECT_ID = prevProjectId;
    }
  });

  it('authenticates verified allowlisted admins, ignores spoofed email bodies, and executes admin endpoints', async () => {
    const adminJwt = mintFirebaseJwt({
      uid: 'uid-admin-1',
      email: 'admin1@oryqen.test',
      email_verified: true,
    });

    const statusBefore = await invokeProductionRoute('GET', '/api/admin/auth/status', {
      headers: { Authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.json.isVerifiedAdminEmail, true);
    assert.equal(statusBefore.json.requiresBootstrap, true);

    // Bootstrap claims passcode using verified Firebase email (ignores spoofed body email)
    const bootRes = await invokeProductionRoute('POST', '/api/admin/auth/bootstrap', {
      headers: { Authorization: `Bearer ${adminJwt}` },
      body: { passcode: 'NetlifyAdminSecret123!', email: 'spoofed@evil.test' },
    });
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.json.adminEmail, 'admin1@oryqen.test');
    assert.ok(typeof bootRes.json.token === 'string' && bootRes.json.token.startsWith('adm_'));

    // Password-only verification without Firebase Bearer token MUST fail even with valid passcode
    const pwOnlyRes = await invokeProductionRoute('POST', '/api/admin/auth/verify-password', {
      body: { password: 'NetlifyAdminSecret123!' },
    });
    assert.equal(pwOnlyRes.status, 401);

    // Verified admin + correct passcode succeeds; wrong passcode returns 401
    const wrongPwRes = await invokeProductionRoute('POST', '/api/admin/auth/verify-password', {
      headers: { Authorization: `Bearer ${adminJwt}` },
      body: { password: 'WrongPassword123!' },
    });
    assert.equal(wrongPwRes.status, 401);

    const goodPwRes = await invokeProductionRoute('POST', '/api/admin/auth/verify-password', {
      headers: { Authorization: `Bearer ${adminJwt}` },
      body: { password: 'NetlifyAdminSecret123!' },
    });
    assert.equal(goodPwRes.status, 200);
    assert.equal(goodPwRes.json.adminEmail, 'admin1@oryqen.test');

    // Protected admin endpoints refuse x-admin-token alone (must present verified Firebase identity)
    const sessionOnlyRes = await invokeProductionRoute('GET', '/api/admin/analytics', {
      headers: { 'x-admin-token': goodPwRes.json.token },
    });
    assert.equal(sessionOnlyRes.status, 401);

    // Full admin flow works with verified Firebase admin token
    const createCouponRes = await invokeProductionRoute('POST', '/api/admin/coupons', {
      headers: {
        Authorization: `Bearer ${adminJwt}`,
        'x-admin-token': goodPwRes.json.token,
      },
      body: {
        code: 'NETLIFYSECURE',
        type: 'percent_discount',
        category: 'PROMOTIONAL',
        discountValue: 30,
        durationDays: 30,
      },
    });
    assert.equal(createCouponRes.status, 200);
    assert.equal(createCouponRes.json.coupon.code, 'NETLIFYSECURE');
    assert.equal(createCouponRes.json.coupon.createdBy, 'admin1@oryqen.test');

    const toggleRes = await invokeProductionRoute(
      'PATCH',
      `/api/admin/coupons/${encodeURIComponent(createCouponRes.json.coupon.id)}/toggle`,
      {
        headers: { Authorization: `Bearer ${adminJwt}` },
      }
    );
    assert.equal(toggleRes.status, 200);
    assert.equal(toggleRes.json.coupon.isActive, false);

    const grantRes = await invokeProductionRoute('POST', '/api/admin/subscriptions/grant', {
      headers: { Authorization: `Bearer ${adminJwt}` },
      body: { studentEmail: 'learner@oryqen.test', productId: 'upsc', billingDuration: 'monthly' },
    });
    assert.equal(grantRes.status, 200);
    assert.equal(grantRes.json.subscription.userKey, 'learner@oryqen.test');

    const revokeRes = await invokeProductionRoute('POST', '/api/admin/subscriptions/revoke', {
      headers: { Authorization: `Bearer ${adminJwt}` },
      body: { studentEmail: 'learner@oryqen.test', productId: 'upsc' },
    });
    assert.equal(revokeRes.status, 200);

    const cfgPostRes = await invokeProductionRoute('POST', '/api/admin/config', {
      headers: { Authorization: `Bearer ${adminJwt}` },
      body: { merchantUpiId: 'oryqen@upi', merchantName: 'ORYQEN EDU' },
    });
    assert.equal(cfgPostRes.status, 200);
    assert.equal(cfgPostRes.json.merchantConfig.merchantUpiId, 'oryqen@upi');

    const cfgGetRes = await invokeProductionRoute('GET', '/api/admin/config', {
      headers: { Authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(cfgGetRes.status, 200);
    assert.equal(cfgGetRes.json.merchantConfig.merchantUpiId, 'oryqen@upi');

    const logsRes = await invokeProductionRoute('GET', '/api/admin/audit-logs', {
      headers: { Authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(logsRes.status, 200);
    assert.ok(Array.isArray(logsRes.json.logs) && logsRes.json.logs.length > 0);
  });

  it('enforces strict CORS origins/methods and rate limits admin auth bursts', async () => {
    const allowedPreflight = await invokeProductionRoute('OPTIONS', '/api/admin/coupons/cpn_1/toggle', {
      headers: { Origin: 'https://oryqenprep.dpdns.org' },
    });
    assert.equal(allowedPreflight.status, 204);
    assert.equal(allowedPreflight.headers['Access-Control-Allow-Origin'], 'https://oryqenprep.dpdns.org');
    assert.match(allowedPreflight.headers['Access-Control-Allow-Methods'], /PATCH/);
    assert.doesNotMatch(allowedPreflight.headers['Access-Control-Allow-Headers'], /x-admin-email|x-student-email|x-admin-password/i);

    const evilPreflight = await invokeProductionRoute('OPTIONS', '/api/admin/payments', {
      headers: { Origin: 'https://evil-attacker.netlify.app' },
    });
    assert.equal(evilPreflight.status, 403);

    const bruteIp = '203.0.113.250';
    let hitRateLimit = false;
    for (let i = 0; i < 15; i++) {
      const r = await invokeProductionRoute('POST', '/api/admin/auth/verify-password', {
        ip: bruteIp,
        body: { password: 'guess' },
      });
      if (r.status === 429) {
        hitRateLimit = true;
        assert.equal(r.json.code, 'RATE_LIMITED');
        assert.ok(Number(r.headers['Retry-After']) >= 1);
        break;
      }
    }
    assert.equal(hitRateLimit, true, 'Admin auth endpoint must rate limit repeated attempts');
  });

  it('blocks path-normalization and percent-encoding bypasses targeting /api/admin/*', async () => {
    const studentJwt = mintFirebaseJwt({
      uid: 'uid-path-probe',
      email: 'student.probe@oryqen.test',
      email_verified: true,
    });

    for (const bypassPath of [
      '/.netlify/functions/api//admin/payments',
      '/.netlify/functions/api/billing/../admin/payments',
      '/.netlify/functions/api/%61dmin/payments',
      '/.netlify/functions/api/admin/auth/../analytics',
    ]) {
      const unauthRes = await invokeProductionRoute('GET', bypassPath, { skipRewrite: true });
      assert.equal(unauthRes.status, 401, `Expected 401 for unauthenticated ${bypassPath}`);

      const studentRes = await invokeProductionRoute('GET', bypassPath, {
        skipRewrite: true,
        headers: { Authorization: `Bearer ${studentJwt}` },
      });
      assert.equal(studentRes.status, 403, `Expected 403 for student on ${bypassPath}`);
      assert.equal(studentRes.json.code, 'ADMIN_FORBIDDEN');
    }
  });

  it('preserves public catalog/status routes without forcing login and secures student AI, payment, and family flows', async () => {
    const healthRes = await invokeProductionRoute('GET', '/api/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.json.status, 'ok');

    const providersRes = await invokeProductionRoute('GET', '/api/providers/status');
    assert.equal(providersRes.status, 200);
    assert.equal(providersRes.json.success, true);

    // Public catalog & plan endpoints MUST work without login and without leaking sensitive merchant bank fields
    const catalogRes = await invokeProductionRoute('GET', '/api/billing/catalog');
    assert.equal(catalogRes.status, 200);
    assert.equal(catalogRes.json.success, true);
    assert.ok(Array.isArray(catalogRes.json.products) && catalogRes.json.products.length > 0);
    assert.equal(catalogRes.json.merchantConfig.accountNumber, undefined);

    const plansRes = await invokeProductionRoute('GET', '/api/subscription/plans');
    assert.equal(plansRes.status, 200);
    assert.equal(plansRes.json.success, true);

    // Optional-auth preview endpoints work for unauthenticated visitors while ignoring spoofed student headers
    const guestEntRes = await invokeProductionRoute('GET', '/api/billing/entitlements', {
      headers: { 'x-student-email': 'learner@oryqen.test' },
    });
    assert.equal(guestEntRes.status, 200);
    assert.equal(guestEntRes.json.verifiedIdentity, false);
    assert.equal(guestEntRes.json.entitlements.isAdmin, false);

    const guestStatusRes = await invokeProductionRoute('GET', '/api/subscription/status');
    assert.equal(guestStatusRes.status, 200);
    assert.equal(guestStatusRes.json.verifiedIdentity, false);

    const guestUsageRes = await invokeProductionRoute('GET', '/api/usage/summary');
    assert.equal(guestUsageRes.status, 200);
    assert.equal(guestUsageRes.json.success, true);

    const couponPreviewRes = await invokeProductionRoute('POST', '/api/coupons/validate', {
      body: { code: 'NONEXISTENT_CODE' },
    });
    assert.equal(couponPreviewRes.status, 200);
    assert.equal(couponPreviewRes.json.success, false);

    // Tampered Bearer tokens are still rejected on optional-auth routes
    const badToken = mintFirebaseJwt({ email: 'bad@oryqen.test', tamperSignature: true });
    const badStatusRes = await invokeProductionRoute('GET', '/api/subscription/status', {
      headers: { Authorization: `Bearer ${badToken}` },
    });
    assert.equal(badStatusRes.status, 401);
    assert.equal(badStatusRes.json.code, 'AUTH_INVALID_TOKEN');

    // Protected AI, payment mutation, and family endpoints require verified login
    const unauthChatRes = await invokeProductionRoute('POST', '/api/chat', {
      body: { messages: [{ role: 'user', content: 'Hello' }] },
    });
    assert.equal(unauthChatRes.status, 401);

    const unauthOrderRes = await invokeProductionRoute('POST', '/api/payments/orders', {
      body: { productIds: ['upsc'], billingDuration: 'monthly' },
    });
    assert.equal(unauthOrderRes.status, 401);

    const unauthFamilyRes = await invokeProductionRoute('GET', '/api/family/status');
    assert.equal(unauthFamilyRes.status, 401);

    const studentJwt = mintFirebaseJwt({
      uid: 'uid-student-preserved',
      email: 'student.preserved@oryqen.test',
      email_verified: true,
    });

    // Verified student can create payment order bound to token identity (ignoring spoofed studentEmail)
    const orderRes = await invokeProductionRoute('POST', '/api/payments/orders', {
      headers: { Authorization: `Bearer ${studentJwt}` },
      body: {
        studentEmail: 'victim@oryqen.test',
        productIds: ['upsc'],
        billingDuration: 'monthly',
      },
    });
    assert.equal(orderRes.status, 200);
    assert.equal(orderRes.json.order.studentEmail, 'student.preserved@oryqen.test');

    const myReqRes = await invokeProductionRoute('GET', '/api/payments/my-requests', {
      headers: { Authorization: `Bearer ${studentJwt}` },
    });
    assert.equal(myReqRes.status, 200);
    assert.ok(Array.isArray(myReqRes.json.orders) && myReqRes.json.orders.length >= 1);

    const familyStatusRes = await invokeProductionRoute('GET', '/api/family/status', {
      headers: { Authorization: `Bearer ${studentJwt}` },
    });
    assert.equal(familyStatusRes.status, 200);
    assert.equal(familyStatusRes.json.success, true);

    const malformedJsonRes = await invokeProductionRoute('POST', '/api/chat', {
      headers: { Authorization: `Bearer ${studentJwt}` },
      rawBody: '{bad-json',
    });
    assert.equal(malformedJsonRes.status, 400);

    const emptyChatRes = await invokeProductionRoute('POST', '/api/chat', {
      headers: { Authorization: `Bearer ${studentJwt}` },
      body: { messages: [] },
    });
    assert.equal(emptyChatRes.status, 400);

    const svgUploadRes = await invokeProductionRoute('POST', '/api/solve-photo', {
      headers: { Authorization: `Bearer ${studentJwt}` },
      body: {
        imageBase64: `data:image/png;base64,${Buffer.from('<svg onload=alert(1)></svg>').toString('base64')}`,
        mimeType: 'image/png',
      },
    });
    assert.equal(svgUploadRes.status, 400);
    assert.match(svgUploadRes.json.error, /markup\/SVG/i);
  });
});
