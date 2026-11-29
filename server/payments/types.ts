export type SubscriptionTier = 'free' | 'plus' | 'pro';
export type BillingDuration = 'monthly' | 'yearly';
export type SubscriptionStatus = 'active' | 'expired' | 'pending_verification' | 'cancelled';

export type ProductId = 'upsc' | 'neet' | 'jee' | 'school';
export type ProductTier = 'free' | 'premium';
export type UsageMetricKey =
  | 'aiRequests'
  | 'notesGenerations'
  | 'flashcardsGenerations'
  | 'testsGenerations'
  | 'answerEvaluations'
  | 'fileUploads';

export interface ProductUsageLimits {
  aiRequestsPerDay: number;
  notesGenerationsPerDay: number;
  flashcardsGenerationsPerDay: number;
  testsGenerationsPerMonth: number;
  answerEvaluationsPerDay: number;
  fileUploadsPerDay: number;
  storageLimitMb: number;
  pdfAnalysisPageLimit: number;
}

export interface ProductEntitlementFlags {
  advancedPyqExplorer?: boolean;
  currentAffairsPack?: boolean;
  mainsAnswerEvaluation?: boolean;
  interviewPrepWorkspace?: boolean;
  weakTopicAnalytics?: boolean;
  ncertVisualSheets?: boolean;
  advancedProblemPractice?: boolean;
  oralVivaAccess?: boolean;
  highCapacityModels?: boolean;
}

export interface ProductPlanConfig {
  id: ProductId;
  name: string; // e.g. 'ORYQEN Civil Services'
  shortLabel: string; // e.g. 'UPSC CSE'
  tagline: string;
  monthlyPrice: number; // INR
  yearlyPrice: number;  // INR
  freeFeatures: string[];
  premiumFeatures: string[];
  freeLimits: ProductUsageLimits;
  premiumLimits: ProductUsageLimits;
  freeFlags: ProductEntitlementFlags;
  premiumFlags: ProductEntitlementFlags;
}

export interface PlanConfig {
  id: SubscriptionTier;
  name: string;
  tagline: string;
  monthlyPrice: number; // in INR
  yearlyPrice: number;  // in INR
  badge?: string;
  popular?: boolean;
  features: string[];
  limits: {
    aiQuestionsPerDay: number;
    mockTestsPerMonth: number;
    flashcardsLimit: number;
    pdfAnalysisPageLimit: number;
    customStudyPacksPerWeek: number;
    oralExamAccess: boolean;
    subjectiveGrading: boolean;
    highCapacityModels: boolean;
  };
}

export interface StudentSubscription {
  studentEmail: string;
  studentName?: string;
  plan: SubscriptionTier;
  status: SubscriptionStatus;
  billingDuration: BillingDuration;
  activatedAt: number; // timestamp
  expiresAt: number;   // timestamp (0 for lifetime free)
  source: 'free_tier' | 'upi_payment' | 'coupon' | 'admin_grant';
  referenceId?: string; // payment request ID or coupon code
  autoRenew?: boolean;
}

export interface ProductSubscriptionRecord {
  id: string;
  userKey: string; // normalized email
  userUid?: string;
  studentName?: string;
  productId: ProductId;
  tier: ProductTier;
  billingDuration: BillingDuration;
  status: SubscriptionStatus;
  activatedAt: number;
  expiresAt: number;
  source: 'free_tier' | 'upi_payment' | 'coupon' | 'admin_grant' | 'family_plan';
  orderId?: string;
  referenceId?: string;
  familyId?: string;
}

export type PaymentOrderStatus =
  | 'created'
  | 'payment_submitted'
  | 'approved'
  | 'rejected'
  | 'expired';

export interface PaymentOrder {
  orderId: string; // ORD-YYYYMMDD-XXXX
  userUid?: string;
  studentEmail: string;
  studentName: string;
  productIds: ProductId[];
  isFamilyBundle: boolean;
  billingDuration: BillingDuration;
  baseAmount: number;
  familyDiscountAmount: number;
  couponCodeApplied?: string;
  couponDiscountAmount: number;
  finalAmount: number;
  currency: 'INR';
  status: PaymentOrderStatus;
  createdAt: number;
  expiresAt: number;
  paymentRequestId?: string;
}

export type PaymentRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface PaymentRequest {
  id: string; // e.g. REQ-20261101-ABCD
  orderId?: string;
  userUid?: string;
  studentEmail: string;
  studentName: string;
  payerUpiId: string;
  utrNumber: string; // 12-digit UPI reference number
  plan: SubscriptionTier; // legacy compatibility
  productIds?: ProductId[];
  isFamilyBundle?: boolean;
  duration: BillingDuration;
  amount: number; // verified server amount in INR
  couponCodeApplied?: string;
  discountAmount?: number;
  screenshotBase64?: string;
  status: PaymentRequestStatus;
  submittedAt: number;
  reviewedAt?: number;
  reviewedBy?: string;
  approvedPlan?: SubscriptionTier;
  approvedDuration?: BillingDuration;
  approvedProductIds?: ProductId[];
  adminNotes?: string;
  rejectionReason?: string;
}

export interface FamilyMembership {
  familyId: string;
  ownerUid?: string;
  ownerEmail: string;
  ownerName?: string;
  memberUid?: string;
  memberEmail?: string;
  memberName?: string;
  productIds: ProductId[];
  billingDuration: BillingDuration;
  status: 'active' | 'expired' | 'cancelled';
  maxMembers: 2;
  activatedAt: number;
  expiresAt: number;
  orderId?: string;
  updatedAt: number;
}

export type FamilyInvitationStatus = 'pending' | 'accepted' | 'expired' | 'revoked' | 'declined';

export interface FamilyInvitation {
  inviteId: string;
  token: string;
  familyId: string;
  ownerUid?: string;
  ownerEmail: string;
  ownerName?: string;
  invitedEmail: string;
  productIds: ProductId[];
  status: FamilyInvitationStatus;
  createdAt: number;
  expiresAt: number;
  acceptedAt?: number;
  acceptedByUid?: string;
}

export interface UserUsageRecord {
  userKey: string;
  dayKey: string;   // YYYY-MM-DD (UTC/IST bucket)
  monthKey: string; // YYYY-MM
  dailyByProduct: Record<
    string,
    {
      aiRequests: number;
      notesGenerations: number;
      flashcardsGenerations: number;
      answerEvaluations: number;
      fileUploads: number;
    }
  >;
  monthlyByProduct: Record<
    string,
    {
      testsGenerations: number;
    }
  >;
  storageUsedBytes: number;
  updatedAt: number;
}

export interface ProductEntitlementState {
  productId: ProductId;
  productName: string;
  tier: ProductTier;
  source: 'free_tier' | 'direct_subscription' | 'family_plan' | 'legacy_tier';
  status: 'active' | 'expired';
  expiresAt: number;
  limits: ProductUsageLimits;
  flags: ProductEntitlementFlags;
  usage: {
    aiRequestsToday: number;
    notesToday: number;
    flashcardsToday: number;
    testsThisMonth: number;
    answerEvaluationsToday: number;
    fileUploadsToday: number;
    storageUsedMb: number;
  };
}

export interface EntitlementSummary {
  userEmail: string;
  userUid?: string;
  activeProductId: ProductId;
  legacyTier: SubscriptionTier;
  isAdmin: boolean;
  products: Record<ProductId, ProductEntitlementState>;
  family: FamilyMembership | null;
  pendingIncomingInvite: FamilyInvitation | null;
  pendingOutgoingInvites: FamilyInvitation[];
}

export type CouponType = 'free_plus' | 'free_pro' | 'percent_discount' | 'fixed_discount' | 'custom_duration';
export type CouponCategory = 'FRIEND' | 'PROMOTIONAL' | 'PARTNER' | 'STUDENT';

export interface Coupon {
  id: string;
  code: string; // uppercase, e.g. 'ORYQENFRIEND'
  type: CouponType;
  category: CouponCategory;
  discountValue: number; // percentage (e.g. 20 for 20%) or fixed INR (e.g. 50)
  durationDays: number; // e.g. 30, 7, 365
  targetPlan?: SubscriptionTier; // 'plus' | 'pro'
  applicableProducts?: ProductId[];
  maxRedemptions: number; // e.g. 100
  redemptionCount: number;
  perStudentLimit: number; // default 1
  startDate: number;
  expiryDate: number;
  isActive: boolean;
  description: string;
  createdAt: number;
  createdBy?: string;
}

export interface CouponRedemption {
  id: string;
  couponCode: string;
  studentEmail: string;
  studentName?: string;
  planGranted?: SubscriptionTier;
  productIdsGranted?: ProductId[];
  discountGranted?: number;
  durationDaysGranted?: number;
  redeemedAt: number;
}

export interface AdminAuditLog {
  id: string;
  timestamp: number;
  adminEmail: string;
  action:
    | 'approve_payment'
    | 'reject_payment'
    | 'create_coupon'
    | 'toggle_coupon'
    | 'update_plan_price'
    | 'update_product_plan'
    | 'update_usage_limits'
    | 'manual_subscription_grant'
    | 'create_payment_order'
    | 'family_invite_created'
    | 'family_invite_accepted'
    | 'family_member_removed'
    | 'family_ownership_transferred'
    | 'usage_limit_blocked'
    | 'update_merchant_config'
    | 'admin_password_login'
    | 'admin_bootstrap';
  targetUserEmail?: string;
  details: string;
  metadata?: Record<string, any>;
}

export interface MerchantPaymentConfig {
  merchantUpiId: string;     // e.g. '9922321046@mbk'
  merchantName: string;      // e.g. 'Archana Prakash Khairnar'
  merchantBank?: string;     // e.g. 'MobiKwik Pocket UPI / MobiKwik Payments'
  accountNumber?: string;    // e.g. '9922321046'
  ifscCode?: string;         // e.g. 'PYTM0123456'
  accountType?: string;      // e.g. 'UPI Wallet & Linked Bank VPA'
  branchName?: string;
  qrImageUrl?: string;       // path to verified QR code image asset
  adminEmails: string[];     // authorized admin emails
  instructions: string[];
}
