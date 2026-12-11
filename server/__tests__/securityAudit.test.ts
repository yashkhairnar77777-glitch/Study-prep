import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSecurityAudit } from '../../src/lib/securityAudit.js';

test('evaluateSecurityAudit returns Strong + TLS + AES-256 for HTTPS Google-authenticated user', () => {
  const report = evaluateSecurityAudit({
    isHttps: true,
    isSecureContext: true,
    hasWebCrypto: true,
    isFirebaseInitialized: true,
    isAuthenticated: true,
    authProvider: 'google',
    emailVerified: true,
    hasActiveIdToken: true,
    hasFirestoreIsolationRules: true,
    hasAppCheckConfigured: false,
    isOnline: true,
    checkedAt: 1700000000000,
  });

  assert.equal(report.score, 90);
  assert.equal(report.rating, 'Strong');
  assert.equal(report.encryption.shortLabel, 'TLS + AES-256');
  assert.equal(report.encryption.isEncryptedInTransit, true);
  assert.equal(report.encryption.isEncryptedAtRest, true);
  assert.equal(report.passedCount, 6);
  assert.equal(report.warningCount, 1);
  assert.equal(report.failedCount, 0);
});

test('evaluateSecurityAudit reaches 100/100 Hardened when App Check is also configured', () => {
  const report = evaluateSecurityAudit({
    isHttps: true,
    isSecureContext: true,
    hasWebCrypto: true,
    isFirebaseInitialized: true,
    isAuthenticated: true,
    authProvider: 'google',
    emailVerified: true,
    hasActiveIdToken: true,
    hasFirestoreIsolationRules: true,
    hasAppCheckConfigured: true,
    isOnline: true,
  });

  assert.equal(report.score, 100);
  assert.equal(report.rating, 'Hardened');
  assert.equal(report.passedCount, 7);
  assert.equal(report.warningCount, 0);
  assert.equal(report.failedCount, 0);
});

test('evaluateSecurityAudit flags unverified email password session accurately', () => {
  const report = evaluateSecurityAudit({
    isHttps: true,
    isSecureContext: true,
    hasWebCrypto: true,
    isFirebaseInitialized: true,
    isAuthenticated: true,
    authProvider: 'password',
    emailVerified: false,
    hasActiveIdToken: true,
    hasFirestoreIsolationRules: true,
    hasAppCheckConfigured: false,
    isOnline: true,
  });

  assert.equal(report.score, 80);
  assert.equal(report.rating, 'Strong');
  const emailCheck = report.checks.find(c => c.id === 'email_verification');
  assert.ok(emailCheck);
  assert.equal(emailCheck.status, 'warn');
  assert.equal(emailCheck.actionType, 'send_verification');
});

test('evaluateSecurityAudit scores guest local session as Action Needed with Local Cache encryption posture', () => {
  const report = evaluateSecurityAudit({
    isHttps: false,
    isSecureContext: true,
    hasWebCrypto: true,
    isFirebaseInitialized: true,
    isAuthenticated: false,
    authProvider: 'guest',
    emailVerified: false,
    hasActiveIdToken: false,
    hasFirestoreIsolationRules: true,
    hasAppCheckConfigured: false,
    isOnline: true,
  });

  assert.equal(report.score, 34);
  assert.equal(report.rating, 'Action Needed');
  assert.equal(report.encryption.shortLabel, 'Dev TLS · Local Cache');
  assert.equal(report.encryption.isEncryptedInTransit, true);
  assert.equal(report.encryption.isEncryptedAtRest, false);
  const authCheck = report.checks.find(c => c.id === 'firebase_auth');
  assert.equal(authCheck?.actionType, 'open_account');
});

test('evaluateSecurityAudit flags insecure HTTP origin without WebCrypto', () => {
  const report = evaluateSecurityAudit({
    isHttps: false,
    isSecureContext: false,
    hasWebCrypto: false,
    isFirebaseInitialized: true,
    isAuthenticated: false,
    authProvider: 'guest',
    emailVerified: false,
    hasActiveIdToken: false,
    hasFirestoreIsolationRules: false,
    hasAppCheckConfigured: false,
    isOnline: false,
  });

  assert.equal(report.score, 8);
  assert.equal(report.rating, 'Action Needed');
  assert.equal(report.encryption.shortLabel, 'Unencrypted Origin');
  assert.equal(report.encryption.isEncryptedInTransit, false);
  assert.ok(report.failedCount >= 3);
});
