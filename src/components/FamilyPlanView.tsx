import React, { useEffect, useState } from 'react';
import {
  Users,
  ShieldCheck,
  UserPlus,
  Mail,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  ArrowRightLeft,
  UserMinus,
  XCircle,
  Clock,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { FamilyInvitation, FamilyMembership, UserProfile } from '../types';
import { subscriptionService } from '../lib/subscriptionService';
import { copyToClipboard } from '../lib/clipboard';

interface FamilyPlanViewProps {
  userProfile: UserProfile;
  onNavigateToPricing: () => void;
  onRefreshEntitlements: () => void;
}

export const FamilyPlanView: React.FC<FamilyPlanViewProps> = ({
  userProfile,
  onNavigateToPricing,
  onRefreshEntitlements,
}) => {
  const [family, setFamily] = useState<FamilyMembership | null>(null);
  const [incomingInvite, setIncomingInvite] = useState<FamilyInvitation | null>(null);
  const [outgoingInvites, setOutgoingInvites] = useState<FamilyInvitation[]>([]);
  const [familyDiscountPercent, setFamilyDiscountPercent] = useState<number>(25);

  const [inviteEmail, setInviteEmail] = useState('');
  const [acceptToken, setAcceptToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [requiresAuth, setRequiresAuth] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const loadFamilyStatus = async () => {
    setLoading(true);
    setErrorMsg(null);
    setRequiresAuth(false);
    try {
      const res = await subscriptionService.getFamilyStatus();
      setFamily(res.family);
      setIncomingInvite(res.pendingIncomingInvite);
      setOutgoingInvites(res.pendingOutgoingInvites);
      setFamilyDiscountPercent(res.familyDiscountPercent);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to load Family Plan status';
      if (msg.toLowerCase().includes('sign in') || msg.toLowerCase().includes('auth')) {
        setRequiresAuth(true);
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFamilyStatus();
  }, [userProfile.userId, userProfile.email]);

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const inv = await subscriptionService.createFamilyInvitation(inviteEmail.trim());
      setInviteEmail('');
      setSuccessMsg(
        `Invitation created for ${inv.invitedEmail}. Share token ${inv.token} with them (valid 7 days).`
      );
      await loadFamilyStatus();
      onRefreshEntitlements();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create invitation');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcceptInvite = async (tokenToUse: string) => {
    if (!tokenToUse.trim()) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await subscriptionService.acceptFamilyInvitation(tokenToUse.trim());
      setAcceptToken('');
      setSuccessMsg(res.message);
      await loadFamilyStatus();
      onRefreshEntitlements();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to accept invitation');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await subscriptionService.revokeFamilyInvitation(inviteId);
      setSuccessMsg('Invitation revoked.');
      await loadFamilyStatus();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to revoke invitation');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveMember = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await subscriptionService.removeFamilyMember();
      setSuccessMsg(res.message);
      await loadFamilyStatus();
      onRefreshEntitlements();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to remove member');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransferOwnership = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await subscriptionService.transferFamilyOwnership();
      setSuccessMsg(res.message);
      await loadFamilyStatus();
      onRefreshEntitlements();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to transfer ownership');
    } finally {
      setSubmitting(false);
    }
  };

  const isOwner =
    family &&
    userProfile.email &&
    family.ownerEmail.toLowerCase() === userProfile.email.toLowerCase();

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6 pb-20">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 dark:text-indigo-400">
              <Users className="w-4 h-4" />
              <span>Two-Member Family Plan · Max 2 Accounts</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Family Plan &amp; Seat Management
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Share eligible ORYQEN subscriptions between 2 independent learners ({familyDiscountPercent}% Family Bundle discount).
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadFamilyStatus}
              disabled={loading}
              className="p-2.5 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-white dark:bg-[#0d1323] hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer"
              title="Refresh Family Status"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onNavigateToPricing}
              className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold cursor-pointer"
            >
              Build Family Bundle
            </button>
          </div>
        </div>

        {/* Strict Privacy Isolation Guarantee */}
        <div className="surface-card rounded-2xl p-4 sm:p-5 border-l-4 border-l-emerald-500 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <div className="font-bold text-slate-900 dark:text-white">
              Strict 2-Account Privacy &amp; Learning Isolation Guarantee
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Both seats require separate email addresses and separate Firebase accounts. Each learner keeps independent active goals (e.g., Member 1 on UPSC while Member 2 is on Class 10 CBSE), separate AI usage counters, and completely private chats, notes, flashcards, and scores.
            </p>
          </div>
        </div>

        {requiresAuth && (
          <div className="surface-card rounded-2xl p-6 text-center space-y-3">
            <Lock className="w-8 h-8 text-amber-500 mx-auto" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Firebase Sign-In Required for Family Management
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Family invitations, membership linking, and ownership transfers require verified Firebase authentication so no user can impersonate another seat.
            </p>
          </div>
        )}

        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        {!requiresAuth && (
          <>
            {/* Active Family Membership Card */}
            {family ? (
              <div className="surface-card rounded-2xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-[#1e2a47]">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">
                        Active Family Group ({family.memberEmail ? '2 / 2' : '1 / 2'} Seats Occupied)
                      </h2>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          family.status === 'active'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                        }`}
                      >
                        {family.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Covered Products:{' '}
                      <strong className="uppercase text-violet-600 dark:text-violet-400">
                        {family.productIds.join(', ')}
                      </strong>{' '}
                      · Valid until {new Date(family.expiresAt).toLocaleDateString()}
                    </p>
                  </div>
                </div>

                {/* 2 Seat Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#090e1a] border border-slate-200 dark:border-[#1e2a47] space-y-1">
                    <div className="text-[11px] font-bold text-violet-600 dark:text-violet-400 uppercase">
                      Seat 1 · Plan Owner
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {family.ownerName || 'Primary Owner'}
                    </div>
                    <div className="text-xs text-slate-500 truncate">{family.ownerEmail}</div>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#090e1a] border border-slate-200 dark:border-[#1e2a47] space-y-1">
                    <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 uppercase">
                      Seat 2 · Invited Member
                    </div>
                    {family.memberEmail ? (
                      <>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          {family.memberName || 'Family Learner'}
                        </div>
                        <div className="text-xs text-slate-500 truncate">{family.memberEmail}</div>
                      </>
                    ) : (
                      <div className="text-xs text-slate-400 py-1">
                        Open seat — invite 1 member below using their email address.
                      </div>
                    )}
                  </div>
                </div>

                {/* Owner Management Controls */}
                {isOwner && family.status === 'active' && (
                  <div className="pt-2 space-y-4">
                    {!family.memberEmail ? (
                      <form onSubmit={handleSendInvite} className="flex flex-col sm:flex-row gap-2.5">
                        <div className="relative flex-1">
                          <Mail className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                          <input
                            type="email"
                            required
                            value={inviteEmail}
                            onChange={e => setInviteEmail(e.target.value)}
                            placeholder="Enter 2nd member's Google / ORYQEN email..."
                            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-white dark:bg-[#090e1a] text-xs outline-none focus:ring-2 focus:ring-violet-500/30"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={submitting}
                          className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <UserPlus className="w-4 h-4" />
                          <span>Send Family Invite</span>
                        </button>
                      </form>
                    ) : (
                      <div className="flex flex-wrap gap-2.5">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={handleTransferOwnership}
                          className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] hover:bg-slate-50 dark:hover:bg-white/5 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <ArrowRightLeft className="w-3.5 h-3.5 text-violet-600" />
                          <span>Transfer Ownership to Member</span>
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={handleRemoveMember}
                          className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                          <span>Remove Member</span>
                        </button>
                      </div>
                    )}

                    {/* Pending Outgoing Invitations */}
                    {outgoingInvites.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-slate-200/70 dark:border-[#1e2a47]">
                        <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                          Pending Invitations
                        </div>
                        {outgoingInvites.map(inv => (
                          <div
                            key={inv.inviteId}
                            className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="space-y-0.5">
                              <div className="font-bold text-slate-900 dark:text-white">
                                Invited: {inv.invitedEmail}
                              </div>
                              <div className="text-[11px] text-slate-500 flex items-center gap-2 font-mono">
                                <span>Token: {inv.token}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void copyToClipboard(inv.token);
                                    setCopiedToken(inv.inviteId);
                                    setTimeout(() => setCopiedToken(null), 2000);
                                  }}
                                  className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400 cursor-pointer"
                                >
                                  {copiedToken === inv.inviteId ? (
                                    <Check className="w-3 h-3" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>{copiedToken === inv.inviteId ? 'Copied' : 'Copy'}</span>
                                </button>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => handleRevokeInvite(inv.inviteId)}
                              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 self-start sm:self-center cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Revoke</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="surface-card rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    No Active Family Plan Yet
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Purchase a 2-Member Family Bundle (with {familyDiscountPercent}% savings across 1 to 4 ORYQEN products) or accept an invitation below.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onNavigateToPricing}
                  className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shrink-0 cursor-pointer"
                >
                  Choose Family Bundle →
                </button>
              </div>
            )}

            {/* Incoming Invitation or Manual Token Redemption */}
            <div className="surface-card rounded-2xl p-6 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-violet-600" />
                <span>Accept a Family Plan Invitation</span>
              </h3>

              {incomingInvite && (
                <div className="p-4 rounded-xl bg-violet-50 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs space-y-1">
                    <div className="font-bold text-violet-900 dark:text-violet-200">
                      You have a pending invitation from {incomingInvite.ownerEmail}
                    </div>
                    <div className="text-slate-600 dark:text-slate-300">
                      Products covered: <strong className="uppercase">{incomingInvite.productIds.join(', ')}</strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleAcceptInvite(incomingInvite.token)}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0 cursor-pointer"
                  >
                    Accept Invite
                  </button>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={acceptToken}
                  onChange={e => setAcceptToken(e.target.value.toUpperCase())}
                  placeholder="Paste Family Invite Token (e.g. FAM-...)"
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-white dark:bg-[#090e1a] text-xs font-mono outline-none focus:ring-2 focus:ring-violet-500/30"
                />
                <button
                  type="button"
                  disabled={submitting || !acceptToken.trim()}
                  onClick={() => handleAcceptInvite(acceptToken)}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  Join Family Group
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
