export type SecurityCheckStatus = 'pass' | 'warn' | 'fail';

export type SecurityCheckCategory = 'encryption' | 'identity';

export type SecurityRating = 'Hardened' | 'Strong' | 'Moderate' | 'Action Needed';

export interface SecurityCheckItem {
  id: string;
  category: SecurityCheckCategory;
  title: string;
  status: SecurityCheckStatus;
  score: number;
  maxScore: number;
  summary: string;
  detail: string;
  actionType?: 'open_account' | 'send_verification' | 'refresh_session';
}

export interface SecurityAuditSignals {
  isHttps: boolean;
  isSecureContext: boolean;
  hasWebCrypto: boolean;
  isFirebaseInitialized: boolean;
  isAuthenticated: boolean;
  authProvider: 'google' | 'password' | 'guest';
  emailVerified: boolean;
  hasActiveIdToken: boolean;
  hasFirestoreIsolationRules: boolean;
  hasAppCheckConfigured: boolean;
  isOnline: boolean;
  checkedAt?: number;
}

export interface EncryptionPosture {
  shortLabel: string;
  transportLabel: string;
  atRestLabel: string;
  cryptoApiLabel: string;
  isEncryptedInTransit: boolean;
  isEncryptedAtRest: boolean;
}

export interface SecurityAuditReport {
  score: number;
  maxScore: number;
  rating: SecurityRating;
  encryption: EncryptionPosture;
  checks: SecurityCheckItem[];
  passedCount: number;
  warningCount: number;
  failedCount: number;
  checkedAt: number;
}

/**
 * Pure, deterministic security audit evaluator computed strictly from
 * real runtime signals and active Firebase configuration without exposing PII or secrets.
 */
export function evaluateSecurityAudit(signals: SecurityAuditSignals): SecurityAuditReport {
  const checkedAt = signals.checkedAt ?? Date.now();

  const transportScore = signals.isHttps ? 15 : signals.isSecureContext ? 12 : 0;
  const transportStatus: SecurityCheckStatus = signals.isHttps
    ? 'pass'
    : signals.isSecureContext
    ? 'warn'
    : 'fail';

  const atRestEncrypted = signals.isAuthenticated && signals.isFirebaseInitialized;
  const atRestScore = atRestEncrypted ? 15 : 8;
  const atRestStatus: SecurityCheckStatus = atRestEncrypted ? 'pass' : 'warn';

  const cryptoScore =
    signals.hasWebCrypto && signals.hasActiveIdToken
      ? 10
      : signals.hasWebCrypto
      ? 6
      : 0;
  const cryptoStatus: SecurityCheckStatus =
    signals.hasWebCrypto && signals.hasActiveIdToken
      ? 'pass'
      : signals.hasWebCrypto
      ? 'warn'
      : 'fail';

  const authScore = signals.isAuthenticated ? 20 : 0;
  const authStatus: SecurityCheckStatus = signals.isAuthenticated ? 'pass' : 'warn';

  const emailScore = signals.isAuthenticated
    ? signals.emailVerified
      ? 15
      : 5
    : 0;
  const emailStatus: SecurityCheckStatus =
    signals.isAuthenticated && signals.emailVerified ? 'pass' : 'warn';

  const firestoreScore = signals.hasFirestoreIsolationRules
    ? signals.isAuthenticated
      ? 15
      : 8
    : 0;
  const firestoreStatus: SecurityCheckStatus = !signals.hasFirestoreIsolationRules
    ? 'fail'
    : signals.isAuthenticated
    ? 'pass'
    : 'warn';

  const appCheckScore = signals.hasAppCheckConfigured ? 10 : 0;
  const appCheckStatus: SecurityCheckStatus = signals.hasAppCheckConfigured ? 'pass' : 'warn';

  const checks: SecurityCheckItem[] = [
    {
      id: 'transport_tls',
      category: 'encryption',
      title: 'In-Transit Encryption',
      status: transportStatus,
      score: transportScore,
      maxScore: 15,
      summary: signals.isHttps
        ? 'HTTPS / TLS Active'
        : signals.isSecureContext
        ? 'Local Secure Context · Firebase TLS'
        : 'Unencrypted HTTP Origin',
      detail: signals.isHttps
        ? 'Browser session and Firebase API calls are encrypted end-to-end over HTTPS TLS.'
        : signals.isSecureContext
        ? 'Local preview runs over localhost HTTP; Firebase Auth & Firestore traffic uses HTTPS TLS.'
        : 'Current browser origin is not HTTPS. Serve production builds exclusively over HTTPS.',
    },
    {
      id: 'at_rest_aes',
      category: 'encryption',
      title: 'Cloud Storage Encryption',
      status: atRestStatus,
      score: atRestScore,
      maxScore: 15,
      summary: atRestEncrypted ? 'Firestore AES-256' : 'Browser Cache Only',
      detail: atRestEncrypted
        ? 'Synced workspace notes, flashcards, and progress are encrypted at rest in Cloud Firestore (AES-256).'
        : 'Signed-out workspace data is kept only in unencrypted browser storage. Sign in to enable encrypted cloud sync.',
      actionType: atRestEncrypted ? undefined : 'open_account',
    },
    {
      id: 'web_crypto_token',
      category: 'encryption',
      title: 'Token & Web Crypto Integrity',
      status: cryptoStatus,
      score: cryptoScore,
      maxScore: 10,
      summary:
        signals.hasWebCrypto && signals.hasActiveIdToken
          ? 'RS256 ID Token + WebCrypto'
          : signals.hasWebCrypto
          ? 'WebCrypto Ready · No Token'
          : 'WebCrypto Unavailable',
      detail:
        signals.hasWebCrypto && signals.hasActiveIdToken
          ? 'Browser SubtleCrypto is active and Firebase issued a signed RS256 ID token for API calls.'
          : signals.hasWebCrypto
          ? 'Browser SubtleCrypto is available. Sign in to obtain a signed Firebase ID token.'
          : 'Browser Web Crypto API is unavailable in this context.',
      actionType: !signals.isAuthenticated ? 'open_account' : undefined,
    },
    {
      id: 'firebase_auth',
      category: 'identity',
      title: 'Firebase Auth Session',
      status: authStatus,
      score: authScore,
      maxScore: 20,
      summary: signals.isAuthenticated
        ? signals.authProvider === 'google'
          ? 'Google OAuth Verified'
          : 'Email / Password Session'
        : 'Guest Session',
      detail: signals.isAuthenticated
        ? `Authenticated via ${
            signals.authProvider === 'google' ? 'Google Sign-In' : 'Firebase Email Auth'
          } with per-account session isolation.`
        : 'You are browsing in local guest mode without a Firebase authenticated session.',
      actionType: signals.isAuthenticated ? undefined : 'open_account',
    },
    {
      id: 'email_verification',
      category: 'identity',
      title: 'Verified Email Claim',
      status: emailStatus,
      score: emailScore,
      maxScore: 15,
      summary: !signals.isAuthenticated
        ? 'Not Signed In'
        : signals.emailVerified
        ? 'Verified Email'
        : 'Verification Pending',
      detail: !signals.isAuthenticated
        ? 'Sign in with Google or a verified email to verify account ownership.'
        : signals.emailVerified
        ? 'Firebase Authentication confirms your email ownership.'
        : 'Verify your email address to protect family invitations and account recovery.',
      actionType: !signals.isAuthenticated
        ? 'open_account'
        : !signals.emailVerified
        ? 'send_verification'
        : undefined,
    },
    {
      id: 'firestore_isolation',
      category: 'identity',
      title: 'Firestore Owner Isolation',
      status: firestoreStatus,
      score: firestoreScore,
      maxScore: 15,
      summary: !signals.hasFirestoreIsolationRules
        ? 'Rules Missing'
        : signals.isAuthenticated
        ? 'Strict UID Scoping'
        : 'Deny-by-Default Active',
      detail: signals.isAuthenticated
        ? 'Firestore Security Rules enforce request.auth.uid == userId across /users/{uid} documents.'
        : 'Firestore denies unauthenticated reads and writes by default; sign in to bind workspace sync to your UID.',
    },
    {
      id: 'firebase_app_check',
      category: 'identity',
      title: 'Firebase App Check',
      status: appCheckStatus,
      score: appCheckScore,
      maxScore: 10,
      summary: signals.hasAppCheckConfigured ? 'reCAPTCHA Enforced' : 'Not Configured',
      detail: signals.hasAppCheckConfigured
        ? 'Firebase App Check attestation is configured to mitigate automated abuse.'
        : 'No reCAPTCHA site key is configured in the client bundle; App Check enforcement is pending.',
    },
  ];

  const maxScore = checks.reduce((sum, item) => sum + item.maxScore, 0);
  const rawScore = checks.reduce((sum, item) => sum + item.score, 0);
  const score = maxScore > 0 ? Math.round((rawScore / maxScore) * 100) : 0;

  const rating: SecurityRating =
    score >= 95
      ? 'Hardened'
      : score >= 80
      ? 'Strong'
      : score >= 55
      ? 'Moderate'
      : 'Action Needed';

  const passedCount = checks.filter(c => c.status === 'pass').length;
  const warningCount = checks.filter(c => c.status === 'warn').length;
  const failedCount = checks.filter(c => c.status === 'fail').length;

  const encryption: EncryptionPosture = {
    shortLabel:
      signals.isHttps && atRestEncrypted
        ? 'TLS + AES-256'
        : signals.isSecureContext && atRestEncrypted
        ? 'Firebase TLS · AES-256'
        : signals.isHttps
        ? 'TLS · Local Cache'
        : signals.isSecureContext
        ? 'Dev TLS · Local Cache'
        : 'Unencrypted Origin',
    transportLabel: signals.isHttps
      ? 'HTTPS / TLS Active'
      : signals.isSecureContext
      ? 'Firebase HTTPS TLS'
      : 'HTTP (Unsecured)',
    atRestLabel: atRestEncrypted ? 'Firestore AES-256' : 'Browser Local Storage',
    cryptoApiLabel: signals.hasWebCrypto ? 'WebCrypto Subtle Active' : 'Unavailable',
    isEncryptedInTransit: signals.isHttps || signals.isSecureContext,
    isEncryptedAtRest: atRestEncrypted,
  };

  return {
    score,
    maxScore: 100,
    rating,
    encryption,
    checks,
    passedCount,
    warningCount,
    failedCount,
    checkedAt,
  };
}
