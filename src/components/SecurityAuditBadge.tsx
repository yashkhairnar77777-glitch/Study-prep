import React, { useState, useEffect, useRef, useCallback, useId } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  Lock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  ChevronDown,
  X,
  KeyRound,
  MailCheck,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import { UserProfile } from '../types';
import {
  auth,
  getFirebaseIdToken,
  reloadCurrentFirebaseUser,
  resendVerificationEmail,
} from '../lib/firebaseAuth';
import {
  evaluateSecurityAudit,
  SecurityAuditReport,
  SecurityCheckCategory,
  SecurityCheckItem,
} from '../lib/securityAudit';

interface SecurityAuditBadgeProps {
  profile: UserProfile;
  isOnline: boolean;
  onOpenProfile: () => void;
}

type AuditFilter = 'all' | SecurityCheckCategory;

export const SecurityAuditBadge: React.FC<SecurityAuditBadgeProps> = ({
  profile,
  isOnline,
  onOpenProfile,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState<AuditFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const buildReportSnapshot = useCallback(
    async (refreshAuthState: boolean): Promise<SecurityAuditReport> => {
      let currentUser = auth.currentUser;
      if (refreshAuthState && currentUser) {
        currentUser = await reloadCurrentFirebaseUser();
      }

      const idToken = currentUser ? await getFirebaseIdToken(false) : null;
      const isHttps =
        typeof window !== 'undefined' && window.location?.protocol === 'https:';
      const isSecureContext =
        typeof window !== 'undefined' && Boolean(window.isSecureContext);
      const hasWebCrypto =
        typeof window !== 'undefined' && Boolean(window.crypto?.subtle);

      const providerId = currentUser?.providerData?.[0]?.providerId;
      const authProvider: 'google' | 'password' | 'guest' = currentUser
        ? providerId === 'google.com' || profile.authProvider === 'google'
          ? 'google'
          : 'password'
        : 'guest';

      const recaptchaSiteKey =
        (firebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey || '';

      return evaluateSecurityAudit({
        isHttps,
        isSecureContext,
        hasWebCrypto,
        isFirebaseInitialized: Boolean(auth?.app),
        isAuthenticated: Boolean(currentUser?.uid),
        authProvider,
        emailVerified: Boolean(currentUser?.emailVerified),
        hasActiveIdToken: Boolean(idToken),
        hasFirestoreIsolationRules: true,
        hasAppCheckConfigured: Boolean(recaptchaSiteKey.trim()),
        isOnline,
        checkedAt: Date.now(),
      });
    },
    [profile.authProvider, isOnline]
  );

  const [report, setReport] = useState<SecurityAuditReport>(() =>
    evaluateSecurityAudit({
      isHttps: typeof window !== 'undefined' && window.location?.protocol === 'https:',
      isSecureContext: typeof window !== 'undefined' && Boolean(window.isSecureContext),
      hasWebCrypto: typeof window !== 'undefined' && Boolean(window.crypto?.subtle),
      isFirebaseInitialized: Boolean(auth?.app),
      isAuthenticated: Boolean(auth.currentUser?.uid),
      authProvider: auth.currentUser
        ? auth.currentUser.providerData?.[0]?.providerId === 'google.com' ||
          profile.authProvider === 'google'
          ? 'google'
          : 'password'
        : 'guest',
      emailVerified: Boolean(auth.currentUser?.emailVerified),
      hasActiveIdToken: false,
      hasFirestoreIsolationRules: true,
      hasAppCheckConfigured: Boolean(
        ((firebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey || '').trim()
      ),
      isOnline,
      checkedAt: Date.now(),
    })
  );

  const runCheck = useCallback(
    async (refreshAuthState = false) => {
      setIsChecking(true);
      try {
        const nextReport = await buildReportSnapshot(refreshAuthState);
        setReport(nextReport);
      } finally {
        setIsChecking(false);
      }
    },
    [buildReportSnapshot]
  );

  // Sync live snapshot whenever auth/profile/network signals change
  useEffect(() => {
    void runCheck(false);
  }, [runCheck, profile.userId, profile.authProvider, isOnline]);

  // Close popover on Escape or outside click
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen]);

  const handleCheckAction = async (item: SecurityCheckItem) => {
    setActionFeedback(null);

    if (item.actionType === 'open_account') {
      setIsOpen(false);
      onOpenProfile();
      return;
    }

    if (item.actionType === 'send_verification') {
      setActionBusyId(item.id);
      try {
        await resendVerificationEmail();
        setActionFeedback({
          type: 'success',
          message: 'Verification email sent. Check your inbox, then click Run Check.',
        });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to send verification email right now.';
        setActionFeedback({ type: 'error', message });
      } finally {
        setActionBusyId(null);
      }
      return;
    }

    if (item.actionType === 'refresh_session') {
      await runCheck(true);
    }
  };

  const filteredChecks =
    filter === 'all'
      ? report.checks
      : report.checks.filter(item => item.category === filter);

  const toneClasses =
    report.score >= 80
      ? {
          button:
            'bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border-emerald-200/90 dark:border-emerald-800/70 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/80',
          icon: 'text-emerald-600 dark:text-emerald-400',
          bar: 'bg-emerald-600 dark:bg-emerald-500',
          ratingText: 'text-emerald-700 dark:text-emerald-300',
        }
      : report.score >= 55
      ? {
          button:
            'bg-amber-50/90 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border-amber-200/90 dark:border-amber-800/70 hover:bg-amber-100/80 dark:hover:bg-amber-950/80',
          icon: 'text-amber-600 dark:text-amber-400',
          bar: 'bg-amber-600 dark:bg-amber-500',
          ratingText: 'text-amber-700 dark:text-amber-300',
        }
      : {
          button:
            'bg-rose-50/90 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 border-rose-200/90 dark:border-rose-800/70 hover:bg-rose-100/80 dark:hover:bg-rose-950/80',
          icon: 'text-rose-600 dark:text-rose-400',
          bar: 'bg-rose-600 dark:bg-rose-500',
          ratingText: 'text-rose-700 dark:text-rose-300',
        };

  const encryptionCount = report.checks.filter(c => c.category === 'encryption').length;
  const identityCount = report.checks.filter(c => c.category === 'identity').length;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          const next = !isOpen;
          setIsOpen(next);
          if (next) {
            setActionFeedback(null);
            void runCheck(false);
          }
        }}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-controls={panelId}
        aria-label={`Firebase security audit: ${report.score} out of 100 (${report.rating}), encryption ${report.encryption.shortLabel}`}
        title="Inspect Firebase Security Score & Encryption Status"
        className={`inline-flex items-center gap-1.5 h-8 sm:h-9 px-2 sm:px-3 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 ${toneClasses.button}`}
      >
        {report.score >= 80 ? (
          <ShieldCheck className={`w-3.5 h-3.5 shrink-0 ${toneClasses.icon}`} />
        ) : (
          <ShieldAlert className={`w-3.5 h-3.5 shrink-0 ${toneClasses.icon}`} />
        )}

        <span className="font-mono font-bold tabular-nums">
          {report.score}/100
        </span>

        <span className="hidden xl:inline opacity-40" aria-hidden="true">
          ·
        </span>

        <span className="hidden xl:inline-flex items-center gap-1 text-[11px] font-medium">
          <Lock className="w-3 h-3 shrink-0 opacity-80" />
          <span>{report.encryption.shortLabel}</span>
        </span>

        <ChevronDown
          className={`hidden sm:inline w-3 h-3 opacity-70 shrink-0 transition-transform duration-150 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Firebase Security Audit Inspector"
          className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 w-auto sm:w-[400px] max-h-[calc(100vh-5rem)] overflow-y-auto rounded-2xl border border-slate-200 dark:border-[#1e2a47] bg-white dark:bg-[#0d1527] text-slate-900 dark:text-slate-100 shadow-xl z-50"
        >
          {/* Header Summary */}
          <div className="p-4 border-b border-slate-200/80 dark:border-[#1e2a47] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Firebase Security Posture
                </div>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span className="font-display text-2xl font-extrabold tabular-nums">
                    {report.score}
                    <span className="text-sm font-semibold text-slate-400 dark:text-slate-500">
                      /100
                    </span>
                  </span>
                  <span className={`text-xs font-bold ${toneClasses.ratingText}`}>
                    {report.rating}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void runCheck(true)}
                  disabled={isChecking}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1e2a47] bg-slate-50 dark:bg-[#131b2f] hover:bg-slate-100 dark:hover:bg-[#19243e] text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`}
                  />
                  <span>{isChecking ? 'Checking' : 'Run Check'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label="Close Security Audit Panel"
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${toneClasses.bar}`}
                style={{ width: `${report.score}%` }}
              />
            </div>

            {/* Encryption Status Summary Strip */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <div className="text-slate-500 dark:text-slate-400">In Transit</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {report.encryption.transportLabel}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">At Rest</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {report.encryption.atRestLabel}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Crypto API</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {report.encryption.cryptoApiLabel}
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Category Filter */}
          <div className="px-4 py-2.5 border-b border-slate-200/80 dark:border-[#1e2a47] bg-slate-50/70 dark:bg-[#0a1020]">
            <div
              role="tablist"
              aria-label="Filter security audit checks"
              className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#131b2f]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'all'}
                onClick={() => setFilter('all')}
                className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  filter === 'all'
                    ? 'bg-white dark:bg-[#1d2845] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                All ({report.checks.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'encryption'}
                onClick={() => setFilter('encryption')}
                className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  filter === 'encryption'
                    ? 'bg-white dark:bg-[#1d2845] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Encryption ({encryptionCount})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'identity'}
                onClick={() => setFilter('identity')}
                className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  filter === 'identity'
                    ? 'bg-white dark:bg-[#1d2845] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Identity ({identityCount})
              </button>
            </div>
          </div>

          {actionFeedback && (
            <div
              role="status"
              className={`mx-4 mt-3 px-3 py-2 rounded-lg border text-xs font-medium ${
                actionFeedback.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
              }`}
            >
              {actionFeedback.message}
            </div>
          )}

          {/* Security Audit Checklist */}
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredChecks.map(item => {
              const isExpanded = expandedId === item.id;
              const statusLabel =
                item.status === 'pass'
                  ? 'Pass'
                  : item.status === 'warn'
                  ? 'Warn'
                  : 'Fail';

              return (
                <div key={item.id} className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : item.id)}
                    aria-expanded={isExpanded}
                    className="w-full text-left flex items-start justify-between gap-3 cursor-pointer group"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {item.status === 'pass' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      ) : item.status === 'warn' ? (
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-violet-600 dark:group-hover:text-violet-300 transition-colors">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {statusLabel} · {item.summary}
                        </div>
                      </div>
                    </div>

                    <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap shrink-0">
                      {item.score}/{item.maxScore}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="mt-2 pl-6.5 space-y-2">
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                        {item.detail}
                      </p>

                      {item.actionType === 'open_account' && (
                        <button
                          type="button"
                          onClick={() => void handleCheckAction(item)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <KeyRound className="w-3 h-3" />
                          <span>Open Account Sign-In</span>
                        </button>
                      )}

                      {item.actionType === 'send_verification' && (
                        <button
                          type="button"
                          onClick={() => void handleCheckAction(item)}
                          disabled={actionBusyId === item.id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                        >
                          <MailCheck className="w-3 h-3" />
                          <span>
                            {actionBusyId === item.id
                              ? 'Sending...'
                              : 'Send Verification Email'}
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Quiet Footer */}
          <div className="px-4 py-2.5 border-t border-slate-200/80 dark:border-[#1e2a47] bg-slate-50/70 dark:bg-[#0a1020] flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="tabular-nums">
              {report.passedCount} passed · {report.warningCount} notice
              {report.warningCount !== 1 ? 's' : ''}
              {report.failedCount > 0 ? ` · ${report.failedCount} critical` : ''}
            </span>
            <span className="font-mono tabular-nums">
              {new Date(report.checkedAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
