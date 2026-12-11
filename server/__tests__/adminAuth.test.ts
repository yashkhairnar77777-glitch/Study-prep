import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oryqen-admin-auth-test-'));
const tmpDbPath = path.join(tmpDir, 'subscriptions.test.json');
const missingFirebaseConfigPath = path.join(tmpDir, 'nonexistent-firebase-config.json');

// Isolate environment BEFORE dynamically importing server.ts
process.env.NODE_ENV = 'test';
process.env.ORYQEN_DISABLE_AUTO_START = '1';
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
const originalDateNow = Date.now;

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
    sub: overrides.uid ?? 'uid-test-user',
    email: overrides.email ?? 'admin1@oryqen.test',
    email_verified: overrides.email_verified ?? true,
    name: overrides.name ?? 'Test User',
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

let server: http.Server;
let baseUrl = '';
let ipCounter = 1;

function nextTestIp(): string {
  ipCounter += 1;
  return `198.51.100.${(ipCounter % 250) + 1}`;
}

async function apiRequest(
  method: string,
  route: string,
  options: {
    body?: unknown;
    headers?: Record<string, string>;
    ip?: string;
  } = {}
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {
    'X-Forwarded-For': options.ip ?? nextTestIp(),
    ...(options.headers || {}),
  };
  if (options.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await originalFetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

before(async () => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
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
    if (url.startsWith(baseUrl)) {
      return originalFetch(input, init);
    }
    throw new Error(`Unexpected outbound fetch during security tests: ${url}`);
  }) as typeof fetch;

  const { app } = await import('../../server.js');
  server = http.createServer(app);
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  Date.now = originalDateNow;
  globalThis.fetch = originalFetch;
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server.close(err => (err ? reject(err) : resolve()));
    });
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('ORYQEN Admin Authentication & Authorization Security Hotfix', () => {
  const protectedAdminRoutes: Array<{ method: string; path: string; body?: unknown }> = [
    { method: 'GET', path: '/api/admin/payments' },
    { method: 'POST', path: '/api/admin/payments/pay_missing/review', body: { action: 'approve' } },
    { method: 'GET', path: '/api/admin/coupons' },
    { method: 'POST', path: '/api/admin/coupons', body: { code: 'HACK100', type: 'free_access' } },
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

  it('rejects unauthenticated requests across bootstrap, verify routes, and all protected admin endpoints', async () => {
    const bootRes = await apiRequest('POST', '/api/admin/auth/bootstrap', {
      body: { passcode: 'AttackerSecret123!' },
    });
    assert.equal(bootRes.status, 401);
    assert.equal(bootRes.json.code, 'AUTH_REQUIRED');

    const verifyFbRes = await apiRequest('POST', '/api/admin/auth/verify-firebase');
    assert.equal(verifyFbRes.status, 401);
    assert.equal(verifyFbRes.json.code, 'AUTH_REQUIRED');

    const verifyPwRes = await apiRequest('POST', '/api/admin/auth/verify-password', {
      body: { password: 'AttackerSecret123!' },
    });
    assert.equal(verifyPwRes.status, 401);
    assert.equal(verifyPwRes.json.code, 'AUTH_REQUIRED');

    for (const route of protectedAdminRoutes) {
      const res = await apiRequest(route.method, route.path, { body: route.body });
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${route.method} ${route.path}`);
      assert.equal(res.json.needsAuth, true);
    }

    const checkRes = await apiRequest('GET', '/api/admin/auth/check');
    assert.equal(checkRes.status, 200);
    assert.equal(checkRes.json.isAuthenticated, false);
  });

  it('ignores spoofed client adminEmail, x-admin-email, x-student-email, and removes x-admin-password access', async () => {
    const spoofedHeaders = {
      'x-admin-email': 'admin1@oryqen.test',
      'x-student-email': 'admin1@oryqen.test',
      'x-admin-password': 'StrongAdminPasscode#2026',
    };

    const bootSpoof = await apiRequest('POST', '/api/admin/auth/bootstrap', {
      headers: spoofedHeaders,
      body: { passcode: 'StrongAdminPasscode#2026', adminEmail: 'admin1@oryqen.test', email: 'admin1@oryqen.test' },
    });
    assert.equal(bootSpoof.status, 401);

    const paymentsSpoof = await apiRequest('GET', '/api/admin/payments', {
      headers: spoofedHeaders,
    });
    assert.equal(paymentsSpoof.status, 401);

    const studentJwt = mintFirebaseJwt({
      uid: 'uid-student-spoof',
      email: 'student@oryqen.test',
      email_verified: true,
    });
    const studentWithSpoofedHeaders = await apiRequest('POST', '/api/admin/auth/verify-firebase', {
      headers: {
        Authorization: `Bearer ${studentJwt}`,
        ...spoofedHeaders,
      },
      body: { adminEmail: 'admin1@oryqen.test' },
    });
    assert.equal(studentWithSpoofedHeaders.status, 403);
  });

  it('blocks admin tokens and passwords in URL query parameters across admin routes', async () => {
    const adminJwt = mintFirebaseJwt({
      uid: 'uid-admin-1',
      email: 'admin1@oryqen.test',
      email_verified: true,
    });

    const queryPayloads = [
      '/api/admin/payments?token=adm_123',
      '/api/admin/payments?adminToken=adm_123',
      '/api/admin/payments?admin_token=adm_123',
      '/api/admin/auth/check?x-admin-token=adm_123',
      '/api/admin/auth/verify-password?password=secret',
      '/api/admin/config?adminPassword=secret',
      '/api/admin/analytics?x-admin-password=secret',
    ];

    for (const urlPath of queryPayloads) {
      const res = await apiRequest('GET', urlPath, {
        headers: { Authorization: `Bearer ${adminJwt}` },
      });
      assert.equal(res.status, 400, `Expected 400 for query credential on ${urlPath}`);
      assert.equal(res.json.code, 'QUERY_TOKEN_FORBIDDEN');
    }
  });

  it('denies authenticated non-admin students and unverified allowlisted admin accounts', async () => {
    const studentJwt = mintFirebaseJwt({
      uid: 'uid-student-1',
      email: 'student@oryqen.test',
      email_verified: true,
    });

    const unverifiedAdminJwt = mintFirebaseJwt({
      uid: 'uid-admin-unverified',
      email: 'admin1@oryqen.test',
      email_verified: false,
    });

    for (const [label, jwt] of [
      ['non-admin student', studentJwt],
      ['unverified admin email', unverifiedAdminJwt],
    ] as const) {
      const bootRes = await apiRequest('POST', '/api/admin/auth/bootstrap', {
        headers: { Authorization: `Bearer ${jwt}` },
        body: { passcode: 'StrongBootstrap#2026' },
      });
      assert.equal(bootRes.status, 403, `${label} must get 403 on bootstrap`);

      const fbRes = await apiRequest('POST', '/api/admin/auth/verify-firebase', {
        headers: { Authorization: `Bearer ${jwt}` },
      });
      assert.equal(fbRes.status, 403, `${label} must get 403 on verify-firebase`);

      const pwRes = await apiRequest('POST', '/api/admin/auth/verify-password', {
        headers: { Authorization: `Bearer ${jwt}` },
        body: { password: 'StrongBootstrap#2026' },
      });
      assert.equal(pwRes.status, 403, `${label} must get 403 on verify-password`);

      const checkRes = await apiRequest('GET', '/api/admin/auth/check', {
        headers: { Authorization: `Bearer ${jwt}` },
      });
      assert.equal(checkRes.status, 200);
      assert.equal(checkRes.json.isAuthenticated, false, `${label} check must be false`);

      const statusRes = await apiRequest('GET', '/api/admin/auth/status', {
        headers: { Authorization: `Bearer ${jwt}` },
      });
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.json.isVerifiedAdminEmail, false);
      assert.equal(statusRes.json.requiresBootstrap, false);

      for (const route of protectedAdminRoutes) {
        const res = await apiRequest(route.method, route.path, {
          headers: { Authorization: `Bearer ${jwt}` },
          body: route.body,
        });
        assert.equal(res.status, 403, `${label} must get 403 on ${route.method} ${route.path}`);
      }
    }
  });

  it('supports authorized verified admin bootstrap, verify-firebase, verify-password, full route access, and logout', async () => {
    const adminJwt = mintFirebaseJwt({
      uid: 'uid-admin-1',
      email: 'admin1@oryqen.test',
      email_verified: true,
    });
    const studentJwt = mintFirebaseJwt({
      uid: 'uid-student-for-session-test',
      email: 'student2@oryqen.test',
      email_verified: true,
    });

    // 1. Authorized admin sees true bootstrap status
    const statusRes = await apiRequest('GET', '/api/admin/auth/status', {
      headers: { Authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.json.isVerifiedAdminEmail, true);
    assert.equal(statusRes.json.requiresBootstrap, true);

    // 2. Authorized admin claims initial passcode via verified Firebase token
    const bootPasscode = 'VerifiedAdminBoot#2026';
    const bootRes = await apiRequest('POST', '/api/admin/auth/bootstrap', {
      headers: { Authorization: `Bearer ${adminJwt}` },
      body: { passcode: bootPasscode },
    });
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.json.adminEmail, 'admin1@oryqen.test');
    assert.match(bootRes.json.token, /^adm_[a-f0-9]{64}$/);

    // Second bootstrap attempt is locked
    const bootRepeat = await apiRequest('POST', '/api/admin/auth/bootstrap', {
      headers: { Authorization: `Bearer ${adminJwt}` },
      body: { passcode: 'AnotherPasscode#2026' },
    });
    assert.equal(bootRepeat.status, 400);

    // 3. Password-only login WITHOUT Firebase auth fails even with the valid bootstrapped passcode
    const pwOnlyRes = await apiRequest('POST', '/api/admin/auth/verify-password', {
      body: { password: bootPasscode },
    });
    assert.equal(pwOnlyRes.status, 401);

    // Non-admin student WITH the valid bootstrapped passcode still fails
    const pwStudentRes = await apiRequest('POST', '/api/admin/auth/verify-password', {
      headers: { Authorization: `Bearer ${studentJwt}` },
      body: { password: bootPasscode },
    });
    assert.equal(pwStudentRes.status, 403);

    // Passing x-admin-password header directly on protected route is ignored -> 401
    const headerPwRes = await apiRequest('GET', '/api/admin/analytics', {
      headers: { 'x-admin-password': bootPasscode },
    });
    assert.equal(headerPwRes.status, 401);

    // 4. Verified admin + correct passcode issues a valid session
    const pwAdminRes = await apiRequest('POST', '/api/admin/auth/verify-password', {
      headers: { Authorization: `Bearer ${adminJwt}` },
      body: { password: bootPasscode },
    });
    assert.equal(pwAdminRes.status, 200);
    const sessionToken = pwAdminRes.json.token as string;
    assert.match(sessionToken, /^adm_[a-f0-9]{64}$/);

    // Even with a valid x-admin-token, presenting a non-admin student Bearer token is rejected
    const mixedRes = await apiRequest('GET', '/api/admin/analytics', {
      headers: {
        Authorization: `Bearer ${studentJwt}`,
        'x-admin-token': sessionToken,
      },
    });
    assert.equal(mixedRes.status, 403);

    // 5. Authorized session accesses payments, coupons, plans, grants, analytics, audit logs, and config
    const analyticsRes = await apiRequest('GET', '/api/admin/analytics', {
      headers: { 'x-admin-token': sessionToken },
    });
    assert.equal(analyticsRes.status, 200);
    assert.equal(analyticsRes.json.success, true);

    const paymentsRes = await apiRequest('GET', '/api/admin/payments', {
      headers: { 'x-admin-token': sessionToken },
    });
    assert.equal(paymentsRes.status, 200);
    assert.ok(Array.isArray(paymentsRes.json.requests));

    const createCouponRes = await apiRequest('POST', '/api/admin/coupons', {
      headers: { 'x-admin-token': sessionToken },
      body: {
        code: 'SEC2026',
        type: 'percent_discount',
        discountValue: 20,
        durationDays: 30,
      },
    });
    assert.equal(createCouponRes.status, 200);
    assert.equal(createCouponRes.json.coupon.createdBy, 'admin1@oryqen.test');

    const toggleCouponRes = await apiRequest(
      'PATCH',
      `/api/admin/coupons/${createCouponRes.json.coupon.id}/toggle`,
      { headers: { 'x-admin-token': sessionToken } }
    );
    assert.equal(toggleCouponRes.status, 200);
    assert.equal(toggleCouponRes.json.coupon.isActive, false);

    const planPriceRes = await apiRequest('POST', '/api/admin/plans/price', {
      headers: { 'x-admin-token': sessionToken },
      body: { planId: 'pro', monthlyPrice: 199, yearlyPrice: 1999 },
    });
    assert.equal(planPriceRes.status, 200);

    const prodPlanRes = await apiRequest('POST', '/api/admin/product-plans/upsc', {
      headers: { 'x-admin-token': sessionToken },
      body: { monthlyPrice: 299 },
    });
    assert.equal(prodPlanRes.status, 200);

    const familyDiscountRes = await apiRequest('POST', '/api/admin/family-discount', {
      headers: { 'x-admin-token': sessionToken },
      body: { familyDiscountPercent: 25 },
    });
    assert.equal(familyDiscountRes.status, 200);

    const grantRes = await apiRequest('POST', '/api/admin/subscriptions/grant', {
      headers: { 'x-admin-token': sessionToken },
      body: { studentEmail: 'granted.student@oryqen.test', productId: 'upsc', durationDays: 30 },
    });
    assert.equal(grantRes.status, 200);

    const subsRes = await apiRequest('GET', '/api/admin/subscriptions', {
      headers: { 'x-admin-token': sessionToken },
    });
    assert.equal(subsRes.status, 200);

    const revokeRes = await apiRequest('POST', '/api/admin/subscriptions/revoke', {
      headers: { 'x-admin-token': sessionToken },
      body: { studentEmail: 'granted.student@oryqen.test', productId: 'upsc' },
    });
    assert.equal(revokeRes.status, 200);

    const configGetRes = await apiRequest('GET', '/api/admin/config', {
      headers: { 'x-admin-token': sessionToken },
    });
    assert.equal(configGetRes.status, 200);
    assert.ok(configGetRes.json.merchantConfig.merchantUpiId);

    const configPostRes = await apiRequest('POST', '/api/admin/config', {
      headers: { 'x-admin-token': sessionToken },
      body: { merchantName: 'ORYQEN Verified Merchant' },
    });
    assert.equal(configPostRes.status, 200);
    assert.equal(configPostRes.json.merchantConfig.merchantName, 'ORYQEN Verified Merchant');

    const auditLogsRes = await apiRequest('GET', '/api/admin/audit-logs', {
      headers: { 'x-admin-token': sessionToken },
    });
    assert.equal(auditLogsRes.status, 200);
    assert.ok(Array.isArray(auditLogsRes.json.logs) && auditLogsRes.json.logs.length > 0);

    // 6. Logout revokes session token immediately
    const logoutRes = await apiRequest('POST', '/api/admin/auth/logout', {
      headers: { 'x-admin-token': sessionToken },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogoutCheck = await apiRequest('GET', '/api/admin/auth/check', {
      headers: { 'x-admin-token': sessionToken },
    });
    assert.equal(afterLogoutCheck.json.isAuthenticated, false);

    const afterLogoutProtected = await apiRequest('GET', '/api/admin/analytics', {
      headers: { 'x-admin-token': sessionToken },
    });
    assert.equal(afterLogoutProtected.status, 401);
  });

  it('rejects expired admin sessions and expired or tampered Firebase tokens', async () => {
    const adminJwt = mintFirebaseJwt({
      uid: 'uid-admin-exp',
      email: 'admin2@oryqen.test',
      email_verified: true,
    });

    const verifyRes = await apiRequest('POST', '/api/admin/auth/verify-firebase', {
      headers: { Authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(verifyRes.status, 200);
    const sessionToken = verifyRes.json.token as string;

    // Session works right now
    const beforeExpire = await apiRequest('GET', '/api/admin/analytics', {
      headers: { 'x-admin-token': sessionToken },
    });
    assert.equal(beforeExpire.status, 200);

    // Fast-forward clock beyond 12 hours
    const futureNow = originalDateNow() + 12 * 3600 * 1000 + 5000;
    Date.now = () => futureNow;

    try {
      const checkExpired = await apiRequest('GET', '/api/admin/auth/check', {
        headers: { 'x-admin-token': sessionToken },
      });
      assert.equal(checkExpired.status, 200);
      assert.equal(checkExpired.json.isAuthenticated, false);

      const analyticsExpired = await apiRequest('GET', '/api/admin/analytics', {
        headers: { 'x-admin-token': sessionToken },
      });
      assert.equal(analyticsExpired.status, 401);
    } finally {
      Date.now = originalDateNow;
    }

    // Expired Firebase ID token rejected
    const expiredFirebaseJwt = mintFirebaseJwt({
      uid: 'uid-admin-expired-jwt',
      email: 'admin1@oryqen.test',
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) - 60,
    });
    const expJwtRes = await apiRequest('POST', '/api/admin/auth/verify-firebase', {
      headers: { Authorization: `Bearer ${expiredFirebaseJwt}` },
    });
    assert.equal(expJwtRes.status, 401);
    assert.equal(expJwtRes.json.code, 'AUTH_INVALID_TOKEN');

    // Tampered signature Firebase ID token rejected
    const tamperedJwt = mintFirebaseJwt({
      uid: 'uid-admin-tampered',
      email: 'admin1@oryqen.test',
      email_verified: true,
      tamperSignature: true,
    });
    const tamperedRes = await apiRequest('GET', '/api/admin/payments', {
      headers: { Authorization: `Bearer ${tamperedJwt}` },
    });
    assert.equal(tamperedRes.status, 401);
    assert.equal(tamperedRes.json.code, 'AUTH_INVALID_TOKEN');
  });

  it('fails closed when server admin allowlist or Firebase verification config is missing', async () => {
    const adminJwt = mintFirebaseJwt({
      uid: 'uid-admin-failclosed',
      email: 'admin1@oryqen.test',
      email_verified: true,
    });

    const loginRes = await apiRequest('POST', '/api/admin/auth/verify-firebase', {
      headers: { Authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(loginRes.status, 200);
    const activeToken = loginRes.json.token as string;

    const savedAdmins = process.env.ADMIN_EMAILS;
    const savedProjectId = process.env.FIREBASE_PROJECT_ID;

    try {
      // 1. Missing allowlist
      process.env.ADMIN_EMAILS = '';

      const noAllowlistVerify = await apiRequest('POST', '/api/admin/auth/verify-firebase', {
        headers: { Authorization: `Bearer ${adminJwt}` },
      });
      assert.equal(noAllowlistVerify.status, 403);
      assert.equal(noAllowlistVerify.json.code, 'ADMIN_ALLOWLIST_MISSING');

      const noAllowlistProtected = await apiRequest('GET', '/api/admin/payments', {
        headers: { 'x-admin-token': activeToken },
      });
      assert.equal(noAllowlistProtected.status, 403);
      assert.equal(noAllowlistProtected.json.code, 'ADMIN_CONFIG_MISSING');

      const noAllowlistCheck = await apiRequest('GET', '/api/admin/auth/check', {
        headers: { 'x-admin-token': activeToken },
      });
      assert.equal(noAllowlistCheck.json.isAuthenticated, false);

      // 2. Missing Firebase project configuration
      process.env.ADMIN_EMAILS = savedAdmins;
      process.env.FIREBASE_PROJECT_ID = '';

      const noFbBootstrap = await apiRequest('POST', '/api/admin/auth/bootstrap', {
        body: { passcode: 'ShouldFail123' },
      });
      assert.equal(noFbBootstrap.status, 503);
      assert.equal(noFbBootstrap.json.code, 'ADMIN_AUTH_MISCONFIGURED');

      const noFbProtected = await apiRequest('GET', '/api/admin/config', {
        headers: { 'x-admin-token': activeToken },
      });
      assert.equal(noFbProtected.status, 403);
      assert.equal(noFbProtected.json.code, 'ADMIN_CONFIG_MISSING');
    } finally {
      process.env.ADMIN_EMAILS = savedAdmins;
      process.env.FIREBASE_PROJECT_ID = savedProjectId;
    }
  });

  it('enforces rate limiting on admin authentication endpoints', async () => {
    const attackerIp = '203.0.113.99';
    let lastStatus = 200;
    let lastJson: any = null;

    // authRateLimit allows 12 requests per minute window per IP
    for (let i = 0; i < 14; i++) {
      const res = await apiRequest('POST', '/api/admin/auth/verify-firebase', {
        ip: attackerIp,
      });
      lastStatus = res.status;
      lastJson = res.json;
      if (lastStatus === 429) break;
    }

    assert.equal(lastStatus, 429);
    assert.equal(lastJson.code, 'RATE_LIMITED');
  });

  it('preserves public health/catalog routes and verified student billing workflows', async () => {
    const healthRes = await apiRequest('GET', '/api/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.json.status, 'ok');

    const catalogRes = await apiRequest('GET', '/api/billing/catalog');
    assert.equal(catalogRes.status, 200);
    assert.equal(catalogRes.json.success, true);
    assert.equal(catalogRes.json.merchantConfig.accountNumber, undefined);
    assert.equal(catalogRes.json.merchantConfig.ifscCode, undefined);

    const plansRes = await apiRequest('GET', '/api/subscription/plans');
    assert.equal(plansRes.status, 200);
    assert.equal(plansRes.json.success, true);

    const studentJwt = mintFirebaseJwt({
      uid: 'uid-regular-student',
      email: 'regular.student@oryqen.test',
      email_verified: true,
    });

    const entitlementsRes = await apiRequest('GET', '/api/billing/entitlements', {
      headers: { Authorization: `Bearer ${studentJwt}` },
    });
    assert.equal(entitlementsRes.status, 200);
    assert.equal(entitlementsRes.json.entitlements.isAdmin, false);
    assert.equal(entitlementsRes.json.verifiedIdentity, true);

    const orderRes = await apiRequest('POST', '/api/payments/orders', {
      headers: { Authorization: `Bearer ${studentJwt}` },
      body: {
        productIds: ['upsc'],
        billingDuration: 'monthly',
      },
    });
    assert.equal(orderRes.status, 200);
    assert.equal(orderRes.json.order.studentEmail, 'regular.student@oryqen.test');

    const myRequestsRes = await apiRequest('GET', '/api/payments/my-requests', {
      headers: { Authorization: `Bearer ${studentJwt}` },
    });
    assert.equal(myRequestsRes.status, 200);
    assert.ok(Array.isArray(myRequestsRes.json.orders) && myRequestsRes.json.orders.length >= 1);
  });
});
