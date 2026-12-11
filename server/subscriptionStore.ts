import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SubscriptionTier,
  BillingDuration,
  PlanConfig,
  StudentSubscription,
  PaymentRequest,
  Coupon,
  CouponRedemption,
  AdminAuditLog,
  MerchantPaymentConfig,
  ProductId,
  ProductTier,
  ProductPlanConfig,
  ProductSubscriptionRecord,
  ProductUsageLimits,
  PaymentOrder,
  FamilyMembership,
  FamilyInvitation,
  UserUsageRecord,
  UsageMetricKey,
  ProductEntitlementState,
  EntitlementSummary,
} from './payments/types.js';

const IS_SERVERLESS_LAMBDA = Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
const DB_FILE_PATH = IS_SERVERLESS_LAMBDA
  ? path.join(os.tmpdir(), 'oryqen-subscriptions.json')
  : path.resolve(process.cwd(), 'data', 'subscriptions.json');

export const ALL_PRODUCT_IDS: ProductId[] = ['upsc', 'neet', 'jee', 'school'];
const DEFAULT_FAMILY_DISCOUNT_PERCENT = 25; // 25% off two-account retail total

const DEFAULT_PLANS: PlanConfig[] = [
  {
    id: 'free',
    name: 'Free Learner',
    tagline: 'Essential everyday homework help and foundational study tools.',
    monthlyPrice: 0,
    yearlyPrice: 0,
    features: [
      'Basic AI Tutor with 10 conceptual questions/day',
      'Photo Question Solver (up to 5 questions/day)',
      'Basic NCERT chapter revision notes',
      'Up to 20 Leitner spaced-repetition flashcards',
      '3 Mock practice quizzes per month',
      'Study checklist & planner',
      'Full data backup & export',
    ],
    limits: {
      aiQuestionsPerDay: 10,
      mockTestsPerMonth: 3,
      flashcardsLimit: 20,
      pdfAnalysisPageLimit: 3,
      customStudyPacksPerWeek: 3,
      oralExamAccess: false,
      subjectiveGrading: false,
      highCapacityModels: false,
    },
  },
  {
    id: 'plus',
    name: 'Scholar Plus',
    tagline: 'Accelerated revision, visual NCERT sheets, and higher AI capacity.',
    monthlyPrice: 99,
    yearlyPrice: 999,
    badge: 'POPULAR',
    popular: true,
    features: [
      'Higher AI Tutor limit (50 questions/day)',
      'Photo Question Solver (up to 25 questions/day)',
      'Detailed NCERT Visual Graphic Study Sheets',
      'Advanced flashcard decks (up to 200 cards)',
      '20 Full practice tests & quizzes per month',
      'AI Oral Viva test mode with keyword scoring',
      'Formula reference sheet generation',
      'PDF Document analysis up to 25 pages',
    ],
    limits: {
      aiQuestionsPerDay: 50,
      mockTestsPerMonth: 20,
      flashcardsLimit: 200,
      pdfAnalysisPageLimit: 25,
      customStudyPacksPerWeek: 20,
      oralExamAccess: true,
      subjectiveGrading: true,
      highCapacityModels: false,
    },
  },
  {
    id: 'pro',
    name: 'Mastery Pro',
    tagline: 'High-capacity AI reasoning, unlimited PDF processing, and custom board exams.',
    monthlyPrice: 199,
    yearlyPrice: 1999,
    badge: 'MAX POWER',
    features: [
      'Highest fair usage AI limits (200 questions/day)',
      'High-capacity reasoning models (Gemini Pro, Llama 3.3 70B)',
      'Unlimited Photo Solver with step-by-step diagram analysis',
      'Full-length PDF textbook analysis & semantic search',
      'Unlimited practice exam papers with custom marking rubrics',
      'Deep subjective evaluation with mark breakdowns',
      'Unlimited AI Oral Viva examiner sessions',
    ],
    limits: {
      aiQuestionsPerDay: 200,
      mockTestsPerMonth: 999,
      flashcardsLimit: 9999,
      pdfAnalysisPageLimit: 200,
      customStudyPacksPerWeek: 999,
      oralExamAccess: true,
      subjectiveGrading: true,
      highCapacityModels: true,
    },
  },
];

const DEFAULT_PRODUCT_PLANS: ProductPlanConfig[] = [
  {
    id: 'upsc',
    name: 'ORYQEN Civil Services',
    shortLabel: 'UPSC CSE',
    tagline: 'Prelims GS & CSAT, Mains GS I–IV, Essay, Optional & Interview workspace.',
    monthlyPrice: 299,
    yearlyPrice: 2999,
    freeFeatures: [
      'Complete UPSC Syllabus Tracker (GS I–IV, CSAT, Optional)',
      '12 AI Tutor questions/day with GS structuring',
      '5 Study notes & 5 flashcard packs/day',
      '3 Prelims/Mains practice mock sets/month',
      '2 Mains answer evaluations/day',
    ],
    premiumFeatures: [
      '150 AI Tutor queries/day with high-capacity reasoning',
      'Unlimited Prelims/Mains PYQ Explorer & Current Affairs briefs',
      '30 Mains 150/250-word & Essay evaluations/day with rubric feedback',
      'Interview DAF & Personality Test simulation workspace',
      'Up to 60 full-length Prelims/Mains mock tests/month',
      'PDF report analysis up to 150 pages',
    ],
    freeLimits: {
      aiRequestsPerDay: 12,
      notesGenerationsPerDay: 5,
      flashcardsGenerationsPerDay: 5,
      testsGenerationsPerMonth: 3,
      answerEvaluationsPerDay: 2,
      fileUploadsPerDay: 3,
      storageLimitMb: 25,
      pdfAnalysisPageLimit: 5,
    },
    premiumLimits: {
      aiRequestsPerDay: 150,
      notesGenerationsPerDay: 60,
      flashcardsGenerationsPerDay: 60,
      testsGenerationsPerMonth: 60,
      answerEvaluationsPerDay: 30,
      fileUploadsPerDay: 40,
      storageLimitMb: 500,
      pdfAnalysisPageLimit: 150,
    },
    freeFlags: {
      advancedPyqExplorer: false,
      currentAffairsPack: false,
      mainsAnswerEvaluation: true,
      interviewPrepWorkspace: false,
      weakTopicAnalytics: false,
      oralVivaAccess: false,
      highCapacityModels: false,
    },
    premiumFlags: {
      advancedPyqExplorer: true,
      currentAffairsPack: true,
      mainsAnswerEvaluation: true,
      interviewPrepWorkspace: true,
      weakTopicAnalytics: true,
      oralVivaAccess: true,
      highCapacityModels: true,
    },
  },
  {
    id: 'neet',
    name: 'ORYQEN Medical',
    shortLabel: 'NEET-UG',
    tagline: 'NCERT-aligned Physics, Chemistry & Biology prep with weak-topic analytics.',
    monthlyPrice: 249,
    yearlyPrice: 2499,
    freeFeatures: [
      'Full NEET-UG Physics, Chemistry & Biology Syllabus Tracker',
      'NCERT Line-by-Line Revision Hub',
      '12 AI Tutor questions/day',
      '4 MCQ mock quizzes/month',
      '5 Flashcard & note generations/day',
    ],
    premiumFeatures: [
      '150 AI Tutor & Photo Doubt solutions/day',
      '50 Chapter-wise & full 720-mark NEET mock exams/month',
      'Weak-topic diagnostics & incorrect-question drills',
      'High-yield NCERT Biology visual summary sheets',
      'PDF textbook analysis up to 120 pages',
    ],
    freeLimits: {
      aiRequestsPerDay: 12,
      notesGenerationsPerDay: 5,
      flashcardsGenerationsPerDay: 5,
      testsGenerationsPerMonth: 4,
      answerEvaluationsPerDay: 3,
      fileUploadsPerDay: 3,
      storageLimitMb: 25,
      pdfAnalysisPageLimit: 5,
    },
    premiumLimits: {
      aiRequestsPerDay: 150,
      notesGenerationsPerDay: 60,
      flashcardsGenerationsPerDay: 60,
      testsGenerationsPerMonth: 50,
      answerEvaluationsPerDay: 25,
      fileUploadsPerDay: 40,
      storageLimitMb: 500,
      pdfAnalysisPageLimit: 120,
    },
    freeFlags: {
      weakTopicAnalytics: false,
      ncertVisualSheets: false,
      oralVivaAccess: false,
      highCapacityModels: false,
    },
    premiumFlags: {
      weakTopicAnalytics: true,
      ncertVisualSheets: true,
      oralVivaAccess: true,
      highCapacityModels: true,
    },
  },
  {
    id: 'jee',
    name: 'ORYQEN Engineering',
    shortLabel: 'IIT-JEE',
    tagline: 'JEE Main & Advanced PCM problem-solving, formula sheets & mock analytics.',
    monthlyPrice: 249,
    yearlyPrice: 2499,
    freeFeatures: [
      'JEE Main & Advanced PCM Syllabus Tracker',
      'Core Physics, Chemistry & Math formula reference',
      '12 AI Tutor & Photo problem breakdowns/day',
      '4 Chapter-wise practice tests/month',
    ],
    premiumFeatures: [
      '150 AI Tutor & multi-concept numerical solutions/day',
      'Advanced JEE numericals & derivation practice',
      '50 JEE Main/Advanced pattern mock exams/month',
      'Weak-topic & accuracy telemetry diagnostics',
      'PDF analysis up to 120 pages',
    ],
    freeLimits: {
      aiRequestsPerDay: 12,
      notesGenerationsPerDay: 5,
      flashcardsGenerationsPerDay: 5,
      testsGenerationsPerMonth: 4,
      answerEvaluationsPerDay: 3,
      fileUploadsPerDay: 3,
      storageLimitMb: 25,
      pdfAnalysisPageLimit: 5,
    },
    premiumLimits: {
      aiRequestsPerDay: 150,
      notesGenerationsPerDay: 60,
      flashcardsGenerationsPerDay: 60,
      testsGenerationsPerMonth: 50,
      answerEvaluationsPerDay: 25,
      fileUploadsPerDay: 40,
      storageLimitMb: 500,
      pdfAnalysisPageLimit: 120,
    },
    freeFlags: {
      advancedProblemPractice: false,
      weakTopicAnalytics: false,
      highCapacityModels: false,
    },
    premiumFlags: {
      advancedProblemPractice: true,
      weakTopicAnalytics: true,
      oralVivaAccess: true,
      highCapacityModels: true,
    },
  },
  {
    id: 'school',
    name: 'ORYQEN School',
    shortLabel: 'School (5–10)',
    tagline: 'Classes 5–10 NCERT/CBSE & supported boards: tutoring, notes, flashcards & tests.',
    monthlyPrice: 99,
    yearlyPrice: 999,
    freeFeatures: [
      'Full Classes 5–10 Curriculum & Syllabus Tracker',
      '10 AI Tutor & homework help questions/day',
      '5 Notes & 5 flashcard packs/day',
      '3 Chapter MCQ quizzes/month',
    ],
    premiumFeatures: [
      '100 AI Tutor & Photo Solver questions/day',
      'NCERT Visual Graphic Study Sheets & chapter mindmaps',
      '30 Chapter & sample board mock exams/month',
      'Subjective board answer grading & AI Oral Viva',
      'PDF textbook analysis up to 80 pages',
    ],
    freeLimits: {
      aiRequestsPerDay: 10,
      notesGenerationsPerDay: 5,
      flashcardsGenerationsPerDay: 5,
      testsGenerationsPerMonth: 3,
      answerEvaluationsPerDay: 3,
      fileUploadsPerDay: 3,
      storageLimitMb: 20,
      pdfAnalysisPageLimit: 3,
    },
    premiumLimits: {
      aiRequestsPerDay: 100,
      notesGenerationsPerDay: 50,
      flashcardsGenerationsPerDay: 50,
      testsGenerationsPerMonth: 30,
      answerEvaluationsPerDay: 25,
      fileUploadsPerDay: 30,
      storageLimitMb: 300,
      pdfAnalysisPageLimit: 80,
    },
    freeFlags: {
      ncertVisualSheets: false,
      oralVivaAccess: false,
      weakTopicAnalytics: false,
      highCapacityModels: false,
    },
    premiumFlags: {
      ncertVisualSheets: true,
      oralVivaAccess: true,
      weakTopicAnalytics: true,
      highCapacityModels: true,
    },
  },
];

const DEFAULT_COUPONS: Coupon[] = [
  {
    id: 'cpn-friend-1',
    code: 'ORYQENFRIEND',
    type: 'free_plus',
    category: 'FRIEND',
    discountValue: 100,
    durationDays: 30,
    targetPlan: 'plus',
    applicableProducts: ['school'],
    maxRedemptions: 1000,
    redemptionCount: 0,
    perStudentLimit: 1,
    startDate: Date.now() - 86400000,
    expiryDate: Date.now() + 365 * 86400000,
    isActive: true,
    description: '30 Days of Free Premium School access for friends & early scholars.',
    createdAt: Date.now(),
    createdBy: 'system',
  },
  {
    id: 'cpn-welcome-20',
    code: 'WELCOME20',
    type: 'percent_discount',
    category: 'PROMOTIONAL',
    discountValue: 20,
    durationDays: 30,
    maxRedemptions: 500,
    redemptionCount: 0,
    perStudentLimit: 1,
    startDate: Date.now() - 86400000,
    expiryDate: Date.now() + 180 * 86400000,
    isActive: true,
    description: '20% discount across all ORYQEN learning products and family bundles.',
    createdAt: Date.now(),
    createdBy: 'system',
  },
  {
    id: 'cpn-pro-7',
    code: 'ORYQENPRO',
    type: 'free_pro',
    category: 'PROMOTIONAL',
    discountValue: 100,
    durationDays: 7,
    targetPlan: 'pro',
    applicableProducts: ['upsc', 'neet', 'jee', 'school'],
    maxRedemptions: 1000,
    redemptionCount: 0,
    perStudentLimit: 1,
    startDate: Date.now() - 86400000,
    expiryDate: Date.now() + 180 * 86400000,
    isActive: true,
    description: '7 Days of Free Premium access.',
    createdAt: Date.now(),
    createdBy: 'system',
  },
];

const DEFAULT_MERCHANT_CONFIG: MerchantPaymentConfig = {
  merchantUpiId: '9922321046@mbk',
  merchantName: 'Archana Prakash Khairnar',
  merchantBank: 'MobiKwik Pocket UPI / MobiKwik Payments',
  accountNumber: '9922321046',
  ifscCode: 'PYTM0123456',
  accountType: 'UPI Wallet & Linked Bank VPA',
  branchName: 'Online / MobiKwik UPI Network',
  qrImageUrl: '/assets/aistudio/Screenshot_20261104_205858_MobiKwik_885c48cb.jpg',
  adminEmails: [],
  instructions: [
    'Open any UPI app on your phone (Google Pay, PhonePe, Paytm, BHIM, Cred, MobiKwik).',
    'Scan the verified MobiKwik Pocket QR code or pay to UPI ID: 9922321046@mbk.',
    'Verify receiver name displays as "Archana Prakash Khairnar".',
    'Enter the exact server-verified payable order amount.',
    'After successful payment, copy the 12-digit UTR / UPI Transaction Reference.',
    'Submit the UTR number referencing your Order ID for admin verification.',
  ],
};

interface AdminCredentialRecord {
  salt: string;
  hash: string;
  claimedAt: number;
  claimedByEmail?: string;
}

interface DatabaseSchema {
  subscriptions: Record<string, StudentSubscription>;
  productSubscriptions: Record<string, Record<string, ProductSubscriptionRecord>>;
  paymentOrders: PaymentOrder[];
  paymentRequests: PaymentRequest[];
  coupons: Coupon[];
  couponRedemptions: CouponRedemption[];
  adminAuditLogs: AdminAuditLog[];
  plans: PlanConfig[];
  productPlans: ProductPlanConfig[];
  familyDiscountPercent: number;
  familyMemberships: FamilyMembership[];
  familyInvitations: FamilyInvitation[];
  usageCounters: Record<string, UserUsageRecord>;
  merchantConfig: MerchantPaymentConfig;
  adminCredential?: AdminCredentialRecord;
}

function getCurrentDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getCurrentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

export class SubscriptionStore {
  private db: DatabaseSchema;
  private readonly dbFilePath: string;
  private adminSessions: Map<string, { email: string; expiresAt: number }> = new Map();

  constructor(dbFilePath?: string) {
    this.dbFilePath =
      dbFilePath ||
      (process.env.ORYQEN_DB_FILE_PATH || '').trim() ||
      DB_FILE_PATH;
    this.db = {
      subscriptions: {},
      productSubscriptions: {},
      paymentOrders: [],
      paymentRequests: [],
      coupons: DEFAULT_COUPONS,
      couponRedemptions: [],
      adminAuditLogs: [],
      plans: DEFAULT_PLANS,
      productPlans: DEFAULT_PRODUCT_PLANS,
      familyDiscountPercent: DEFAULT_FAMILY_DISCOUNT_PERCENT,
      familyMemberships: [],
      familyInvitations: [],
      usageCounters: {},
      merchantConfig: DEFAULT_MERCHANT_CONFIG,
    };
    this.initDatabase();
  }

  private initDatabase(): void {
    try {
      const dataDir = path.dirname(this.dbFilePath);
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }

      if (fs.existsSync(this.dbFilePath)) {
        const raw = fs.readFileSync(this.dbFilePath, 'utf-8');
        const parsed = JSON.parse(raw);

        // Preserve every existing record without overwriting or deleting
        const mergedProductPlans: ProductPlanConfig[] = DEFAULT_PRODUCT_PLANS.map(def => {
          const existing = Array.isArray(parsed.productPlans)
            ? parsed.productPlans.find((p: ProductPlanConfig) => p.id === def.id)
            : undefined;
          return existing
            ? {
                ...def,
                ...existing,
                freeLimits: { ...def.freeLimits, ...(existing.freeLimits || {}) },
                premiumLimits: { ...def.premiumLimits, ...(existing.premiumLimits || {}) },
                freeFlags: { ...def.freeFlags, ...(existing.freeFlags || {}) },
                premiumFlags: { ...def.premiumFlags, ...(existing.premiumFlags || {}) },
              }
            : def;
        });

        this.db = {
          subscriptions: parsed.subscriptions || {},
          productSubscriptions: parsed.productSubscriptions || {},
          paymentOrders: parsed.paymentOrders || [],
          paymentRequests: parsed.paymentRequests || [],
          coupons:
            Array.isArray(parsed.coupons) && parsed.coupons.length > 0
              ? parsed.coupons
              : DEFAULT_COUPONS,
          couponRedemptions: parsed.couponRedemptions || [],
          adminAuditLogs: parsed.adminAuditLogs || [],
          plans:
            Array.isArray(parsed.plans) && parsed.plans.length > 0 ? parsed.plans : DEFAULT_PLANS,
          productPlans: mergedProductPlans,
          familyDiscountPercent:
            typeof parsed.familyDiscountPercent === 'number'
              ? parsed.familyDiscountPercent
              : DEFAULT_FAMILY_DISCOUNT_PERCENT,
          familyMemberships: parsed.familyMemberships || [],
          familyInvitations: parsed.familyInvitations || [],
          usageCounters: parsed.usageCounters || {},
          merchantConfig: parsed.merchantConfig || DEFAULT_MERCHANT_CONFIG,
          adminCredential: parsed.adminCredential,
        };
      } else {
        this.saveDatabase();
      }
    } catch (err) {
      console.warn('[SubscriptionStore] Could not load DB file, using in-memory state:', err);
    }
  }

  private saveDatabase(): void {
    try {
      const dataDir = path.dirname(this.dbFilePath);
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      const tmpPath = `${this.dbFilePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.db, null, 2), 'utf-8');
      fs.renameSync(tmpPath, this.dbFilePath);
    } catch (err) {
      console.warn('[SubscriptionStore] Failed to write database file:', err);
    }
  }

  public normalizeEmail(email?: string): string {
    return (email || 'student@oryqen.ai').toLowerCase().trim();
  }

  public normalizeProductId(productId?: string): ProductId {
    if (productId === 'upsc' || productId === 'neet' || productId === 'jee' || productId === 'school') {
      return productId;
    }
    return 'school';
  }

  private hashSessionToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  public getAdminAllowlist(): string[] {
    const envRaw = (process.env.ADMIN_EMAILS || process.env.ORYQEN_ADMIN_EMAILS || '').trim();
    if (!envRaw) return [];
    return envRaw
      .split(',')
      .map(e => e.toLowerCase().trim())
      .filter(e => e.length > 3 && e.includes('@'));
  }

  public isAdminAllowlistConfigured(): boolean {
    return this.getAdminAllowlist().length > 0;
  }

  // --- ADMIN AUTHENTICATION (NO HARDCODED SECRETS OR ADMIN EMAILS) ---
  public getAdminAuthStatus(): {
    usesEnvPasscode: boolean;
    hasConfiguredPasscode: boolean;
    requiresBootstrap: boolean;
    allowlistConfigured: boolean;
  } {
    const envPass = (process.env.ADMIN_PASSCODE || '').trim();
    const hasEnv = envPass.length > 0;
    const hasClaimedHash = Boolean(this.db.adminCredential?.hash && this.db.adminCredential?.salt);
    return {
      usesEnvPasscode: hasEnv,
      hasConfiguredPasscode: hasEnv || hasClaimedHash,
      requiresBootstrap: !hasEnv && !hasClaimedHash,
      allowlistConfigured: this.isAdminAllowlistConfigured(),
    };
  }

  public bootstrapAdminPasscode(
    passcode: string,
    adminEmail: string
  ): { success: boolean; error?: string } {
    if (!this.isAdminAllowlistConfigured()) {
      return {
        success: false,
        error: 'Server administrator allowlist is not configured.',
      };
    }

    const cleanActor = (adminEmail || '').toLowerCase().trim();
    if (!cleanActor || !this.isAuthorizedAdmin(cleanActor)) {
      return {
        success: false,
        error: 'Unauthorized administrator account.',
      };
    }

    const status = this.getAdminAuthStatus();
    if (!status.requiresBootstrap) {
      return {
        success: false,
        error: 'Administrator passcode is already configured and locked.',
      };
    }

    const clean = (passcode || '').trim();
    if (clean.length < 8) {
      return {
        success: false,
        error: 'Administrator passcode must be at least 8 characters long.',
      };
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(clean, salt, 64).toString('hex');
    this.db.adminCredential = {
      salt,
      hash,
      claimedAt: Date.now(),
      claimedByEmail: cleanActor,
    };
    this.logAdminAction(
      'admin_bootstrap',
      cleanActor,
      'First-run administrator passcode configured using scrypt hash'
    );
    this.saveDatabase();
    return { success: true };
  }

  public verifyAdminPassword(password?: string): boolean {
    const clean = (password || '').trim();
    if (!clean) return false;

    const envPass = (process.env.ADMIN_PASSCODE || '').trim();
    if (envPass.length > 0) {
      const a = Buffer.from(clean);
      const b = Buffer.from(envPass);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    }

    if (this.db.adminCredential?.salt && this.db.adminCredential?.hash) {
      const derived = crypto.scryptSync(clean, this.db.adminCredential.salt, 64);
      const expected = Buffer.from(this.db.adminCredential.hash, 'hex');
      return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
    }

    return false;
  }

  public createAdminSession(email: string): { token: string; expiresAt: number } {
    const cleanEmail = (email || '').toLowerCase().trim();
    if (!cleanEmail || !this.isAuthorizedAdmin(cleanEmail)) {
      throw new Error('Cannot create admin session for unauthorized account.');
    }

    // Prune expired sessions opportunistically
    const now = Date.now();
    for (const [k, s] of this.adminSessions.entries()) {
      if (now >= s.expiresAt) this.adminSessions.delete(k);
    }

    const token = `adm_${crypto.randomBytes(32).toString('hex')}`;
    const tokenHash = this.hashSessionToken(token);
    const expiresAt = now + 12 * 3600 * 1000;
    this.adminSessions.set(tokenHash, { email: cleanEmail, expiresAt });
    this.logAdminAction('admin_password_login', cleanEmail, 'Administrator session issued');
    this.saveDatabase();
    return { token, expiresAt };
  }

  public getAdminSessionEmail(token?: string): string | null {
    if (!token || typeof token !== 'string') return null;
    const trimmed = token.trim();
    if (!trimmed.startsWith('adm_')) return null;

    const tokenHash = this.hashSessionToken(trimmed);
    const session = this.adminSessions.get(tokenHash);
    if (!session) return null;

    if (Date.now() >= session.expiresAt) {
      this.adminSessions.delete(tokenHash);
      return null;
    }

    // Fail closed if allowlist is missing or admin was removed
    if (!this.isAuthorizedAdmin(session.email)) {
      this.adminSessions.delete(tokenHash);
      return null;
    }

    return session.email;
  }

  public isValidAdminSession(token?: string): boolean {
    return this.getAdminSessionEmail(token) !== null;
  }

  public revokeAdminSession(token?: string): boolean {
    if (!token || typeof token !== 'string') return false;
    const trimmed = token.trim();
    if (!trimmed.startsWith('adm_')) return false;
    return this.adminSessions.delete(this.hashSessionToken(trimmed));
  }

  public isAuthorizedAdmin(email?: string): boolean {
    if (!email || typeof email !== 'string') return false;
    const clean = email.toLowerCase().trim();
    if (!clean || !clean.includes('@')) return false;
    const allowlist = this.getAdminAllowlist();
    if (allowlist.length === 0) return false;
    return allowlist.includes(clean);
  }

  // --- PLANS & PRODUCT CATALOG ---
  public getPlans(): PlanConfig[] {
    return this.db.plans;
  }

  public getPlan(planId: SubscriptionTier): PlanConfig {
    return this.db.plans.find(p => p.id === planId) || this.db.plans[0];
  }

  public getProductPlans(): ProductPlanConfig[] {
    return this.db.productPlans;
  }

  public getProductPlan(productId: ProductId): ProductPlanConfig {
    return this.db.productPlans.find(p => p.id === productId) || this.db.productPlans[3];
  }

  public getFamilyDiscountPercent(): number {
    return this.db.familyDiscountPercent;
  }

  public updateFamilyDiscountPercent(percent: number, adminEmail: string): number {
    const clamped = Math.min(60, Math.max(0, Math.round(percent)));
    const prev = this.db.familyDiscountPercent;
    this.db.familyDiscountPercent = clamped;
    this.logAdminAction(
      'update_product_plan',
      adminEmail,
      `Updated Family Plan discount from ${prev}% to ${clamped}%`
    );
    this.saveDatabase();
    return clamped;
  }

  public updatePlanPrice(
    planId: SubscriptionTier,
    monthlyPrice: number,
    yearlyPrice: number,
    adminEmail: string
  ): boolean {
    const plan = this.db.plans.find(p => p.id === planId);
    if (!plan) return false;

    const oldM = plan.monthlyPrice;
    const oldY = plan.yearlyPrice;
    const clampedM = Number.isFinite(monthlyPrice) ? Math.min(1_000_000, Math.max(0, Math.round(monthlyPrice))) : oldM;
    const clampedY = Number.isFinite(yearlyPrice) ? Math.min(1_000_000, Math.max(0, Math.round(yearlyPrice))) : oldY;
    plan.monthlyPrice = clampedM;
    plan.yearlyPrice = clampedY;

    this.logAdminAction(
      'update_plan_price',
      adminEmail,
      `Updated ${plan.name} pricing from ₹${oldM}/mo (₹${oldY}/yr) to ₹${plan.monthlyPrice}/mo (₹${plan.yearlyPrice}/yr)`
    );

    this.saveDatabase();
    return true;
  }

  public updateProductPlan(
    productId: ProductId,
    updates: {
      monthlyPrice?: number;
      yearlyPrice?: number;
      freeLimits?: Partial<ProductUsageLimits>;
      premiumLimits?: Partial<ProductUsageLimits>;
    },
    adminEmail: string
  ): ProductPlanConfig | null {
    const product = this.db.productPlans.find(p => p.id === productId);
    if (!product) return null;

    if (typeof updates.monthlyPrice === 'number' && Number.isFinite(updates.monthlyPrice)) {
      product.monthlyPrice = Math.min(1_000_000, Math.max(0, Math.round(updates.monthlyPrice)));
    }
    if (typeof updates.yearlyPrice === 'number' && Number.isFinite(updates.yearlyPrice)) {
      product.yearlyPrice = Math.min(1_000_000, Math.max(0, Math.round(updates.yearlyPrice)));
    }
    if (updates.freeLimits) {
      product.freeLimits = sanitizeLimits({ ...product.freeLimits, ...updates.freeLimits });
    }
    if (updates.premiumLimits) {
      product.premiumLimits = sanitizeLimits({
        ...product.premiumLimits,
        ...updates.premiumLimits,
      });
    }

    this.logAdminAction(
      'update_usage_limits',
      adminEmail,
      `Updated ${product.name} pricing (₹${product.monthlyPrice}/mo, ₹${product.yearlyPrice}/yr) and usage limits`,
      { productId }
    );
    this.saveDatabase();
    return product;
  }

  // --- LEGACY & PRODUCT SUBSCRIPTIONS ---
  public getSubscription(studentEmail?: string): StudentSubscription {
    const email = this.normalizeEmail(studentEmail);
    const sub = this.db.subscriptions[email];
    const now = Date.now();

    if (sub) {
      if (sub.expiresAt > 0 && now > sub.expiresAt) {
        return {
          studentEmail: email,
          studentName: sub.studentName,
          plan: 'free',
          status: 'expired',
          billingDuration: sub.billingDuration,
          activatedAt: sub.activatedAt,
          expiresAt: sub.expiresAt,
          source: sub.source,
          referenceId: sub.referenceId,
        };
      }
      return sub;
    }

    return {
      studentEmail: email,
      plan: 'free',
      status: 'active',
      billingDuration: 'monthly',
      activatedAt: now,
      expiresAt: 0,
      source: 'free_tier',
    };
  }

  public setSubscription(sub: StudentSubscription, adminEmail?: string): void {
    const email = this.normalizeEmail(sub.studentEmail);
    this.db.subscriptions[email] = {
      ...sub,
      studentEmail: email,
    };

    if (adminEmail) {
      this.logAdminAction(
        'manual_subscription_grant',
        adminEmail,
        `Set subscription for ${email} to ${sub.plan.toUpperCase()} (${sub.billingDuration}), expires: ${
          sub.expiresAt > 0 ? new Date(sub.expiresAt).toISOString() : 'Never (Free)'
        }`,
        { email, plan: sub.plan }
      );
    }

    this.saveDatabase();
  }

  public grantProductSubscription(params: {
    studentEmail: string;
    studentName?: string;
    userUid?: string;
    productId: ProductId;
    tier: ProductTier;
    billingDuration: BillingDuration;
    durationDays: number;
    source: ProductSubscriptionRecord['source'];
    orderId?: string;
    referenceId?: string;
    familyId?: string;
    adminEmail?: string;
  }): ProductSubscriptionRecord {
    const userKey = this.normalizeEmail(params.studentEmail);
    const now = Date.now();
    const expiresAt = params.tier === 'free' ? 0 : now + params.durationDays * 86400000;

    if (!this.db.productSubscriptions[userKey]) {
      this.db.productSubscriptions[userKey] = {};
    }

    const record: ProductSubscriptionRecord = {
      id: `psub_${params.productId}_${now}_${crypto.randomBytes(3).toString('hex')}`,
      userKey,
      userUid: params.userUid,
      studentName: params.studentName,
      productId: params.productId,
      tier: params.tier,
      billingDuration: params.billingDuration,
      status: 'active',
      activatedAt: now,
      expiresAt,
      source: params.source,
      orderId: params.orderId,
      referenceId: params.referenceId,
      familyId: params.familyId,
    };

    this.db.productSubscriptions[userKey][params.productId] = record;

    // Keep legacy subscription tier mirrored if granting premium on school or any product so legacy gates don't regress
    if (params.tier === 'premium') {
      const legacy = this.getSubscription(userKey);
      if (legacy.plan === 'free' || legacy.status !== 'active' || expiresAt > (legacy.expiresAt || 0)) {
        this.db.subscriptions[userKey] = {
          studentEmail: userKey,
          studentName: params.studentName,
          plan: 'pro',
          status: 'active',
          billingDuration: params.billingDuration,
          activatedAt: now,
          expiresAt,
          source:
            params.source === 'upi_payment'
              ? 'upi_payment'
              : params.source === 'coupon'
              ? 'coupon'
              : 'admin_grant',
          referenceId: params.referenceId || params.orderId,
        };
      }
    }

    if (params.adminEmail) {
      this.logAdminAction(
        'manual_subscription_grant',
        params.adminEmail,
        `Granted ${params.productId.toUpperCase()} ${params.tier.toUpperCase()} (${params.durationDays}d) to ${userKey}`,
        { email: userKey, productId: params.productId, tier: params.tier }
      );
    }

    this.saveDatabase();
    return record;
  }

  public revokeProductSubscription(
    studentEmail: string,
    productId: ProductId,
    adminEmail: string
  ): boolean {
    const userKey = this.normalizeEmail(studentEmail);
    const existing = this.db.productSubscriptions[userKey]?.[productId];
    if (!existing) return false;

    existing.status = 'cancelled';
    existing.tier = 'free';
    existing.expiresAt = Date.now();

    this.logAdminAction(
      'manual_subscription_grant',
      adminEmail,
      `Revoked ${productId.toUpperCase()} subscription for ${userKey}`,
      { email: userKey, productId }
    );
    this.saveDatabase();
    return true;
  }

  // Check if a student has access to a specific required legacy tier
  public hasPlanAccess(studentEmail: string | undefined, requiredTier: SubscriptionTier): boolean {
    if (requiredTier === 'free') return true;
    const email = this.normalizeEmail(studentEmail);
    const current = this.getSubscription(email);
    if (current.status === 'active') {
      if (requiredTier === 'plus' && (current.plan === 'plus' || current.plan === 'pro')) return true;
      if (requiredTier === 'pro' && current.plan === 'pro') return true;
    }

    // Also grant if any product entitlement is active premium
    const summary = this.getEntitlementSummary(email, 'school');
    return ALL_PRODUCT_IDS.some(pid => summary.products[pid].tier === 'premium');
  }

  // --- CENTRAL ENTITLEMENT ENGINE (DIRECT + FAMILY + LEGACY COMPAT) ---
  public getEntitlementSummary(
    userEmail?: string,
    activeProductId: ProductId = 'school',
    userUid?: string
  ): EntitlementSummary {
    const cleanEmail = this.normalizeEmail(userEmail);
    const now = Date.now();
    const legacy = this.getSubscription(cleanEmail);
    const usage = this.getOrResetUserUsage(cleanEmail);
    const family = this.getActiveFamilyForUser(cleanEmail, userUid);

    const products = {} as Record<ProductId, ProductEntitlementState>;

    for (const plan of this.db.productPlans) {
      const pid = plan.id;
      const directRec = this.db.productSubscriptions[cleanEmail]?.[pid];
      const directActive =
        directRec &&
        directRec.status === 'active' &&
        directRec.tier === 'premium' &&
        (directRec.expiresAt === 0 || directRec.expiresAt > now);

      const familyCoversProduct =
        family &&
        family.status === 'active' &&
        family.expiresAt > now &&
        family.productIds.includes(pid);

      const hasProductOrFamilyScope =
        Object.keys(this.db.productSubscriptions[cleanEmail] || {}).length > 0 ||
        Boolean(family);

      const legacyCoversProduct =
        !hasProductOrFamilyScope &&
        legacy.status === 'active' &&
        (legacy.plan === 'plus' || legacy.plan === 'pro') &&
        (legacy.expiresAt === 0 || legacy.expiresAt > now);

      let tier: ProductTier = 'free';
      let source: ProductEntitlementState['source'] = 'free_tier';
      let status: ProductEntitlementState['status'] = 'active';
      let expiresAt = 0;

      if (directActive && directRec) {
        tier = 'premium';
        source = 'direct_subscription';
        expiresAt = directRec.expiresAt;
      } else if (familyCoversProduct && family) {
        tier = 'premium';
        source = 'family_plan';
        expiresAt = family.expiresAt;
      } else if (legacyCoversProduct) {
        tier = 'premium';
        source = 'legacy_tier';
        expiresAt = legacy.expiresAt;
      } else if (directRec && directRec.expiresAt > 0 && directRec.expiresAt <= now) {
        status = 'expired';
        expiresAt = directRec.expiresAt;
      }

      const limits = tier === 'premium' ? plan.premiumLimits : plan.freeLimits;
      const flags = tier === 'premium' ? plan.premiumFlags : plan.freeFlags;
      const daily = usage.dailyByProduct[pid] || {
        aiRequests: 0,
        notesGenerations: 0,
        flashcardsGenerations: 0,
        answerEvaluations: 0,
        fileUploads: 0,
      };
      const monthly = usage.monthlyByProduct[pid] || { testsGenerations: 0 };

      products[pid] = {
        productId: pid,
        productName: plan.name,
        tier,
        source,
        status,
        expiresAt,
        limits,
        flags,
        usage: {
          aiRequestsToday: daily.aiRequests,
          notesToday: daily.notesGenerations,
          flashcardsToday: daily.flashcardsGenerations,
          testsThisMonth: monthly.testsGenerations,
          answerEvaluationsToday: daily.answerEvaluations,
          fileUploadsToday: daily.fileUploads,
          storageUsedMb: Math.round((usage.storageUsedBytes / (1024 * 1024)) * 100) / 100,
        },
      };
    }

    const pendingIncomingInvite =
      this.db.familyInvitations.find(inv => {
        this.refreshInviteExpiry(inv);
        return inv.status === 'pending' && this.normalizeEmail(inv.invitedEmail) === cleanEmail;
      }) || null;

    const pendingOutgoingInvites = this.db.familyInvitations.filter(inv => {
      this.refreshInviteExpiry(inv);
      return (
        inv.status === 'pending' &&
        (this.normalizeEmail(inv.ownerEmail) === cleanEmail ||
          (userUid && inv.ownerUid === userUid))
      );
    });

    const anyPremium = ALL_PRODUCT_IDS.some(pid => products[pid].tier === 'premium');
    const resolvedLegacyTier: SubscriptionTier =
      legacy.status === 'active' && legacy.plan !== 'free'
        ? legacy.plan
        : anyPremium
        ? 'pro'
        : 'free';

    return {
      userEmail: cleanEmail,
      userUid,
      activeProductId,
      legacyTier: resolvedLegacyTier,
      isAdmin: this.isAuthorizedAdmin(cleanEmail),
      products,
      family,
      pendingIncomingInvite,
      pendingOutgoingInvites,
    };
  }

  // --- SERVER-SIDE USAGE ENFORCEMENT ---
  private getOrResetUserUsage(userKey: string): UserUsageRecord {
    const clean = this.normalizeEmail(userKey);
    const today = getCurrentDayKey();
    const month = getCurrentMonthKey();

    let rec = this.db.usageCounters[clean];
    if (!rec) {
      rec = {
        userKey: clean,
        dayKey: today,
        monthKey: month,
        dailyByProduct: {},
        monthlyByProduct: {},
        storageUsedBytes: 0,
        updatedAt: Date.now(),
      };
      this.db.usageCounters[clean] = rec;
    }

    if (rec.dayKey !== today) {
      rec.dayKey = today;
      rec.dailyByProduct = {};
    }
    if (rec.monthKey !== month) {
      rec.monthKey = month;
      rec.monthlyByProduct = {};
    }
    return rec;
  }

  public checkAndConsumeUsage(params: {
    userEmail?: string;
    userUid?: string;
    productId: ProductId;
    metric: UsageMetricKey;
    incrementBy?: number;
    addedStorageBytes?: number;
  }): {
    allowed: boolean;
    used: number;
    limit: number;
    remaining: number;
    tier: ProductTier;
    productId: ProductId;
    error?: string;
  } {
    const cleanEmail = this.normalizeEmail(params.userEmail);
    const pid = this.normalizeProductId(params.productId);
    const inc = Math.max(1, params.incrementBy || 1);

    const summary = this.getEntitlementSummary(cleanEmail, pid, params.userUid);
    const ent = summary.products[pid];
    const rec = this.getOrResetUserUsage(cleanEmail);

    if (!rec.dailyByProduct[pid]) {
      rec.dailyByProduct[pid] = {
        aiRequests: 0,
        notesGenerations: 0,
        flashcardsGenerations: 0,
        answerEvaluations: 0,
        fileUploads: 0,
      };
    }
    if (!rec.monthlyByProduct[pid]) {
      rec.monthlyByProduct[pid] = { testsGenerations: 0 };
    }

    const daily = rec.dailyByProduct[pid];
    const monthly = rec.monthlyByProduct[pid];

    let used = 0;
    let limit = 0;
    let label = '';

    switch (params.metric) {
      case 'aiRequests':
        used = daily.aiRequests;
        limit = ent.limits.aiRequestsPerDay;
        label = 'daily AI requests';
        break;
      case 'notesGenerations':
        used = daily.notesGenerations;
        limit = ent.limits.notesGenerationsPerDay;
        label = 'daily study pack / notes generations';
        break;
      case 'flashcardsGenerations':
        used = daily.flashcardsGenerations;
        limit = ent.limits.flashcardsGenerationsPerDay;
        label = 'daily flashcard generations';
        break;
      case 'testsGenerations':
        used = monthly.testsGenerations;
        limit = ent.limits.testsGenerationsPerMonth;
        label = 'monthly practice tests';
        break;
      case 'answerEvaluations':
        used = daily.answerEvaluations;
        limit = ent.limits.answerEvaluationsPerDay;
        label = 'daily answer evaluations';
        break;
      case 'fileUploads':
        used = daily.fileUploads;
        limit = ent.limits.fileUploadsPerDay;
        label = 'daily file & image uploads';
        break;
    }

    if (params.addedStorageBytes) {
      const nextMb = (rec.storageUsedBytes + params.addedStorageBytes) / (1024 * 1024);
      if (nextMb > ent.limits.storageLimitMb) {
        return {
          allowed: false,
          used: Math.round(nextMb),
          limit: ent.limits.storageLimitMb,
          remaining: 0,
          tier: ent.tier,
          productId: pid,
          error: `${ent.productName} storage quota (${ent.limits.storageLimitMb} MB) exceeded for ${ent.tier.toUpperCase()} tier.`,
        };
      }
    }

    if (used + inc > limit) {
      this.logAdminAction(
        'usage_limit_blocked',
        'system',
        `Blocked ${cleanEmail} on ${ent.productName} (${params.metric}: ${used}/${limit})`,
        { email: cleanEmail, productId: pid, metric: params.metric, tier: ent.tier }
      );
      this.saveDatabase();
      return {
        allowed: false,
        used,
        limit,
        remaining: 0,
        tier: ent.tier,
        productId: pid,
        error: `You have reached your ${ent.tier.toUpperCase()} limit of ${limit} ${label} for ${ent.productName}. Upgrade to Premium for higher capacity.`,
      };
    }

    if (params.metric === 'testsGenerations') {
      monthly.testsGenerations += inc;
    } else if (params.metric === 'notesGenerations') {
      daily.notesGenerations += inc;
    } else if (params.metric === 'flashcardsGenerations') {
      daily.flashcardsGenerations += inc;
    } else if (params.metric === 'answerEvaluations') {
      daily.answerEvaluations += inc;
    } else if (params.metric === 'fileUploads') {
      daily.fileUploads += inc;
    } else {
      daily.aiRequests += inc;
    }

    if (params.addedStorageBytes) {
      rec.storageUsedBytes += params.addedStorageBytes;
    }
    rec.updatedAt = Date.now();
    this.saveDatabase();

    const updatedUsed = used + inc;
    return {
      allowed: true,
      used: updatedUsed,
      limit,
      remaining: Math.max(0, limit - updatedUsed),
      tier: ent.tier,
      productId: pid,
    };
  }

  // --- SERVER-GENERATED PAYMENT ORDERS ---
  public calculateOrderQuote(params: {
    productIds: ProductId[];
    isFamilyBundle: boolean;
    billingDuration: BillingDuration;
    couponCode?: string;
    studentEmail?: string;
  }): {
    valid: boolean;
    productIds: ProductId[];
    baseAmount: number;
    familyDiscountAmount: number;
    couponDiscountAmount: number;
    finalAmount: number;
    couponApplied?: Coupon;
    error?: string;
  } {
    const uniqueProducts = Array.from(
      new Set((params.productIds || []).map(p => this.normalizeProductId(p)))
    );
    if (uniqueProducts.length === 0) {
      return {
        valid: false,
        productIds: [],
        baseAmount: 0,
        familyDiscountAmount: 0,
        couponDiscountAmount: 0,
        finalAmount: 0,
        error: 'At least one ORYQEN product must be selected.',
      };
    }

    const singleSeatSum = uniqueProducts.reduce((sum, pid) => {
      const cfg = this.getProductPlan(pid);
      const unit = params.billingDuration === 'yearly' ? cfg.yearlyPrice : cfg.monthlyPrice;
      return sum + unit;
    }, 0);

    // For a 2-account Family bundle, base retail for 2 seats is 2x; apply configured family discount %
    const baseAmount = params.isFamilyBundle ? singleSeatSum * 2 : singleSeatSum;
    const familyDiscountAmount = params.isFamilyBundle
      ? Math.round((baseAmount * this.db.familyDiscountPercent) / 100)
      : 0;
    const afterFamily = Math.max(0, baseAmount - familyDiscountAmount);

    let couponDiscountAmount = 0;
    let couponApplied: Coupon | undefined;
    if (params.couponCode && params.couponCode.trim()) {
      const val = this.validateCoupon(params.couponCode, params.studentEmail);
      if (!val.isValid || !val.coupon) {
        return {
          valid: false,
          productIds: uniqueProducts,
          baseAmount,
          familyDiscountAmount,
          couponDiscountAmount: 0,
          finalAmount: afterFamily,
          error: val.error || 'Coupon code is not valid.',
        };
      }
      couponApplied = val.coupon;
      if (val.isFreeAccess) {
        couponDiscountAmount = afterFamily;
      } else if (val.discountPercent) {
        couponDiscountAmount = Math.round((afterFamily * val.discountPercent) / 100);
      } else if (val.discountAmount) {
        couponDiscountAmount = Math.min(afterFamily, val.discountAmount);
      }
    }

    const finalAmount = Math.max(0, afterFamily - couponDiscountAmount);
    return {
      valid: true,
      productIds: uniqueProducts,
      baseAmount,
      familyDiscountAmount,
      couponDiscountAmount,
      finalAmount,
      couponApplied,
    };
  }

  public createPaymentOrder(params: {
    userUid?: string;
    studentEmail: string;
    studentName?: string;
    productIds: ProductId[];
    isFamilyBundle: boolean;
    billingDuration: BillingDuration;
    couponCode?: string;
  }): { success: boolean; order?: PaymentOrder; error?: string } {
    const cleanEmail = this.normalizeEmail(params.studentEmail);
    const quote = this.calculateOrderQuote({
      productIds: params.productIds,
      isFamilyBundle: params.isFamilyBundle,
      billingDuration: params.billingDuration,
      couponCode: params.couponCode,
      studentEmail: cleanEmail,
    });

    if (!quote.valid) {
      return { success: false, error: quote.error };
    }

    const now = Date.now();
    const dateStr = new Date(now).toISOString().slice(0, 10).replace(/-/g, '');
    const orderId = `ORD-${dateStr}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const order: PaymentOrder = {
      orderId,
      userUid: params.userUid,
      studentEmail: cleanEmail,
      studentName: (params.studentName || 'Student Scholar').trim().slice(0, 80),
      productIds: quote.productIds,
      isFamilyBundle: Boolean(params.isFamilyBundle),
      billingDuration: params.billingDuration,
      baseAmount: quote.baseAmount,
      familyDiscountAmount: quote.familyDiscountAmount,
      couponCodeApplied: quote.couponApplied?.code,
      couponDiscountAmount: quote.couponDiscountAmount,
      finalAmount: quote.finalAmount,
      currency: 'INR',
      status: 'created',
      createdAt: now,
      expiresAt: now + 24 * 3600 * 1000,
    };

    this.db.paymentOrders.unshift(order);
    if (this.db.paymentOrders.length > 2000) {
      this.db.paymentOrders = this.db.paymentOrders.slice(0, 2000);
    }
    this.logAdminAction(
      'create_payment_order',
      cleanEmail,
      `Generated server order ${orderId} for [${order.productIds.join(', ')}]${
        order.isFamilyBundle ? ' (Family 2-Account)' : ''
      } — ₹${order.finalAmount}`,
      { orderId, productIds: order.productIds, finalAmount: order.finalAmount }
    );
    this.saveDatabase();
    return { success: true, order };
  }

  public getPaymentOrders(filter?: { studentEmail?: string }): PaymentOrder[] {
    let list = [...this.db.paymentOrders];
    if (filter?.studentEmail) {
      const clean = this.normalizeEmail(filter.studentEmail);
      list = list.filter(o => this.normalizeEmail(o.studentEmail) === clean);
    }
    return list.sort((a, b) => b.createdAt - a.createdAt);
  }

  // --- PAYMENT REQUESTS (SERVER-VERIFIED AMOUNT & ORDER LOCKING) ---
  public getPaymentRequests(filter?: {
    status?: string;
    studentEmail?: string;
    search?: string;
  }): PaymentRequest[] {
    let list = [...this.db.paymentRequests];

    if (filter?.status && filter.status !== 'all') {
      list = list.filter(r => r.status === filter.status);
    }

    if (filter?.studentEmail) {
      const email = this.normalizeEmail(filter.studentEmail);
      list = list.filter(r => this.normalizeEmail(r.studentEmail) === email);
    }

    if (filter?.search) {
      const q = filter.search.toLowerCase().trim();
      list = list.filter(
        r =>
          r.studentName.toLowerCase().includes(q) ||
          r.studentEmail.toLowerCase().includes(q) ||
          r.utrNumber.toLowerCase().includes(q) ||
          r.payerUpiId.toLowerCase().includes(q) ||
          r.id.toLowerCase().includes(q) ||
          (r.orderId || '').toLowerCase().includes(q)
      );
    }

    return list.sort((a, b) => b.submittedAt - a.submittedAt);
  }

  public getPaymentRequestById(id: string): PaymentRequest | undefined {
    return this.db.paymentRequests.find(r => r.id === id);
  }

  public createPaymentRequest(data: {
    orderId?: string;
    userUid?: string;
    studentEmail: string;
    studentName: string;
    payerUpiId: string;
    utrNumber: string;
    plan?: SubscriptionTier;
    productIds?: ProductId[];
    isFamilyBundle?: boolean;
    duration: BillingDuration;
    amount?: number;
    couponCodeApplied?: string;
    screenshotBase64?: string;
  }): { success: boolean; request?: PaymentRequest; error?: string } {
    const cleanUtr = (data.utrNumber || '').trim();
    const cleanEmail = this.normalizeEmail(data.studentEmail);

    if (!cleanUtr || cleanUtr.length < 6 || cleanUtr.length > 40) {
      return {
        success: false,
        error: 'A valid UPI Transaction Reference / UTR number (6–40 characters) is required.',
      };
    }

    if (!data.payerUpiId || !data.payerUpiId.includes('@')) {
      return {
        success: false,
        error: 'Please enter a valid Payer UPI ID (e.g. username@okicici).',
      };
    }

    // Validate optional screenshot payload strictly with magic bytes
    if (data.screenshotBase64) {
      const isValidImg = /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(data.screenshotBase64);
      if (!isValidImg) {
        return {
          success: false,
          error: 'Screenshot must be a valid PNG, JPEG, or WebP image.',
        };
      }
      if (data.screenshotBase64.length > 7 * 1024 * 1024) {
        return {
          success: false,
          error: 'Payment screenshot exceeds the maximum 5 MB file limit.',
        };
      }
      const imgCheckError = validateBase64ImageMagicBytes(data.screenshotBase64);
      if (imgCheckError) {
        return {
          success: false,
          error: imgCheckError,
        };
      }
    }

    // Check duplicate UTR across active/approved/pending requests
    const existingUtr = this.db.paymentRequests.find(
      r =>
        r.utrNumber.toLowerCase() === cleanUtr.toLowerCase() &&
        r.status !== 'rejected' &&
        r.status !== 'cancelled'
    );
    if (existingUtr) {
      return {
        success: false,
        error: `This UTR transaction reference (${cleanUtr}) has already been submitted under reference ${existingUtr.id}. Duplicate submissions are prevented.`,
      };
    }

    // Check existing pending request for this student
    const existingPending = this.db.paymentRequests.find(
      r => this.normalizeEmail(r.studentEmail) === cleanEmail && r.status === 'pending'
    );
    if (existingPending) {
      return {
        success: false,
        error: `You already have a pending verification request (${existingPending.id}). Please wait for admin verification.`,
      };
    }

    // Resolve authoritative order & server-computed amount
    let resolvedOrder: PaymentOrder | undefined;
    if (data.orderId) {
      resolvedOrder = this.db.paymentOrders.find(o => o.orderId === data.orderId);
      if (!resolvedOrder) {
        return { success: false, error: 'Payment order not found or invalid order reference.' };
      }
      if (this.normalizeEmail(resolvedOrder.studentEmail) !== cleanEmail) {
        return { success: false, error: 'Order ownership verification failed.' };
      }
      if (resolvedOrder.status === 'approved' || resolvedOrder.status === 'payment_submitted') {
        return { success: false, error: 'This payment order already has a submission.' };
      }
      if (Date.now() > resolvedOrder.expiresAt) {
        resolvedOrder.status = 'expired';
        this.saveDatabase();
        return { success: false, error: 'Payment order has expired. Please create a new order.' };
      }
    } else {
      // Legacy fallback: compute authoritative order on server instead of trusting client amount
      const fallbackProducts: ProductId[] =
        data.productIds && data.productIds.length > 0 ? data.productIds : ['school'];
      const orderRes = this.createPaymentOrder({
        userUid: data.userUid,
        studentEmail: cleanEmail,
        studentName: data.studentName,
        productIds: fallbackProducts,
        isFamilyBundle: Boolean(data.isFamilyBundle),
        billingDuration: data.duration || 'monthly',
        couponCode: data.couponCodeApplied,
      });
      if (!orderRes.success || !orderRes.order) {
        return { success: false, error: orderRes.error || 'Could not compute server order.' };
      }
      resolvedOrder = orderRes.order;
    }

    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomHex = crypto.randomBytes(2).toString('hex').toUpperCase();
    const id = `REQ-${dateStr}-${randomHex}`;

    const newReq: PaymentRequest = {
      id,
      orderId: resolvedOrder.orderId,
      userUid: data.userUid || resolvedOrder.userUid,
      studentEmail: cleanEmail,
      studentName: (data.studentName || 'Student Scholar').trim().slice(0, 80),
      payerUpiId: data.payerUpiId.trim().slice(0, 100),
      utrNumber: cleanUtr,
      plan: data.plan || 'pro',
      productIds: resolvedOrder.productIds,
      isFamilyBundle: resolvedOrder.isFamilyBundle,
      duration: resolvedOrder.billingDuration,
      amount: resolvedOrder.finalAmount, // Strictly server-computed amount
      couponCodeApplied: resolvedOrder.couponCodeApplied,
      discountAmount:
        resolvedOrder.familyDiscountAmount + resolvedOrder.couponDiscountAmount,
      screenshotBase64: data.screenshotBase64,
      status: 'pending',
      submittedAt: Date.now(),
    };

    resolvedOrder.status = 'payment_submitted';
    resolvedOrder.paymentRequestId = newReq.id;

    this.db.paymentRequests.unshift(newReq);
    this.saveDatabase();

    return { success: true, request: newReq };
  }

  public reviewPaymentRequest(
    id: string,
    action: 'approve' | 'reject',
    adminEmail: string,
    options?: {
      approvedPlan?: SubscriptionTier;
      approvedProductIds?: ProductId[];
      approvedDuration?: BillingDuration;
      customDurationDays?: number;
      adminNotes?: string;
      rejectionReason?: string;
    }
  ): { success: boolean; request?: PaymentRequest; error?: string } {
    const req = this.db.paymentRequests.find(r => r.id === id);
    if (!req) {
      return { success: false, error: 'Payment request not found.' };
    }

    // Strict duplicate-approval guard
    if (req.status !== 'pending') {
      return { success: false, error: `This payment request has already been ${req.status}.` };
    }

    const now = Date.now();
    req.reviewedAt = now;
    req.reviewedBy = this.normalizeEmail(adminEmail);
    req.adminNotes = options?.adminNotes;

    const linkedOrder = req.orderId
      ? this.db.paymentOrders.find(o => o.orderId === req.orderId)
      : undefined;

    if (action === 'reject') {
      req.status = 'rejected';
      req.rejectionReason =
        options?.rejectionReason || 'Payment could not be verified in merchant records.';
      if (linkedOrder) {
        linkedOrder.status = 'rejected';
      }

      this.logAdminAction(
        'reject_payment',
        adminEmail,
        `Rejected payment request ${id} (Order: ${req.orderId || 'legacy'}) for ${req.studentEmail}. Reason: ${req.rejectionReason}`,
        { requestId: id, studentEmail: req.studentEmail }
      );

      this.saveDatabase();
      return { success: true, request: req };
    }

    // APPROVAL PATH
    req.status = 'approved';
    const planToGrant: SubscriptionTier = options?.approvedPlan || req.plan || 'pro';
    const durationToGrant: BillingDuration = options?.approvedDuration || req.duration;
    const productsToGrant: ProductId[] =
      options?.approvedProductIds && options.approvedProductIds.length > 0
        ? options.approvedProductIds
        : req.productIds && req.productIds.length > 0
        ? req.productIds
        : ['school'];

    req.approvedPlan = planToGrant;
    req.approvedDuration = durationToGrant;
    req.approvedProductIds = productsToGrant;

    if (linkedOrder) {
      linkedOrder.status = 'approved';
    }

    const days = options?.customDurationDays
      ? options.customDurationDays
      : durationToGrant === 'yearly'
      ? 365
      : 30;
    const expiresAt = now + days * 86400000;

    // 1. If Family Bundle, activate/renew 2-account Family Membership for Owner
    //    Otherwise grant per-product subscriptions directly
    if (req.isFamilyBundle) {
      this.activateFamilyMembership({
        ownerUid: req.userUid,
        ownerEmail: req.studentEmail,
        ownerName: req.studentName,
        productIds: productsToGrant,
        billingDuration: durationToGrant,
        expiresAt,
        orderId: req.orderId,
      });
    } else {
      for (const pid of productsToGrant) {
        this.grantProductSubscription({
          studentEmail: req.studentEmail,
          studentName: req.studentName,
          userUid: req.userUid,
          productId: pid,
          tier: 'premium',
          billingDuration: durationToGrant,
          durationDays: days,
          source: 'upi_payment',
          orderId: req.orderId,
          referenceId: req.id,
        });
      }
    }

    // 3. Also maintain legacy subscription record for backward-compatible UI tier checks
    if (!req.isFamilyBundle) {
      this.setSubscription(
        {
          studentEmail: req.studentEmail,
          studentName: req.studentName,
          plan: planToGrant,
          status: 'active',
          billingDuration: durationToGrant,
          activatedAt: now,
          expiresAt,
          source: 'upi_payment',
          referenceId: req.id,
        },
        adminEmail
      );
    }

    this.logAdminAction(
      'approve_payment',
      adminEmail,
      `Approved payment request ${id} (UTR: ${req.utrNumber}, Order: ${req.orderId || 'N/A'}) for ${req.studentEmail}. Activated [${productsToGrant.join(', ')}]${
        req.isFamilyBundle ? ' + Family Plan (2 seats)' : ''
      } for ${days} days.`,
      { requestId: id, orderId: req.orderId, studentEmail: req.studentEmail, productsToGrant, expiresAt }
    );

    this.saveDatabase();
    return { success: true, request: req };
  }

  // --- FAMILY PLAN (STRICT MAX 2 MEMBERS & PRIVACY ISOLATED) ---
  private refreshInviteExpiry(inv: FamilyInvitation): void {
    if (inv.status === 'pending' && Date.now() > inv.expiresAt) {
      inv.status = 'expired';
    }
  }

  public getActiveFamilyForUser(
    email?: string,
    uid?: string
  ): FamilyMembership | null {
    const clean = this.normalizeEmail(email);
    const now = Date.now();
    const fam = this.db.familyMemberships.find(
      f =>
        f.status !== 'cancelled' &&
        (this.normalizeEmail(f.ownerEmail) === clean ||
          (f.memberEmail && this.normalizeEmail(f.memberEmail) === clean) ||
          (uid && (f.ownerUid === uid || f.memberUid === uid)))
    );

    if (!fam) return null;
    if (fam.expiresAt > 0 && now > fam.expiresAt && fam.status === 'active') {
      fam.status = 'expired';
      fam.updatedAt = now;
      this.saveDatabase();
    }
    return fam;
  }

  public activateFamilyMembership(params: {
    ownerUid?: string;
    ownerEmail: string;
    ownerName?: string;
    productIds: ProductId[];
    billingDuration: BillingDuration;
    expiresAt: number;
    orderId?: string;
  }): FamilyMembership {
    const cleanOwner = this.normalizeEmail(params.ownerEmail);
    const now = Date.now();
    const existing = this.db.familyMemberships.find(
      f => this.normalizeEmail(f.ownerEmail) === cleanOwner && f.status !== 'cancelled'
    );

    if (existing) {
      existing.ownerUid = params.ownerUid || existing.ownerUid;
      existing.ownerName = params.ownerName || existing.ownerName;
      existing.productIds = Array.from(new Set([...existing.productIds, ...params.productIds]));
      existing.billingDuration = params.billingDuration;
      existing.status = 'active';
      existing.expiresAt = params.expiresAt;
      existing.orderId = params.orderId || existing.orderId;
      existing.updatedAt = now;
      this.saveDatabase();
      return existing;
    }

    const fam: FamilyMembership = {
      familyId: `fam_${now}_${crypto.randomBytes(4).toString('hex')}`,
      ownerUid: params.ownerUid,
      ownerEmail: cleanOwner,
      ownerName: params.ownerName,
      productIds: params.productIds,
      billingDuration: params.billingDuration,
      status: 'active',
      maxMembers: 2,
      activatedAt: now,
      expiresAt: params.expiresAt,
      orderId: params.orderId,
      updatedAt: now,
    };
    this.db.familyMemberships.unshift(fam);
    this.saveDatabase();
    return fam;
  }

  public createFamilyInvitation(params: {
    ownerUid: string;
    ownerEmail: string;
    ownerName?: string;
    invitedEmail: string;
  }): { success: boolean; invitation?: FamilyInvitation; error?: string } {
    const cleanOwner = this.normalizeEmail(params.ownerEmail);
    const cleanTarget = this.normalizeEmail(params.invitedEmail);

    if (!cleanTarget || !cleanTarget.includes('@')) {
      return { success: false, error: 'Please enter a valid email address for your family member.' };
    }
    if (cleanTarget === cleanOwner) {
      return {
        success: false,
        error: 'The invited member must use a different email address and separate account.',
      };
    }

    const family = this.getActiveFamilyForUser(cleanOwner, params.ownerUid);
    if (!family || family.status !== 'active') {
      return {
        success: false,
        error: 'An active Family Plan subscription is required to invite a family member.',
      };
    }
    if (this.normalizeEmail(family.ownerEmail) !== cleanOwner && family.ownerUid !== params.ownerUid) {
      return { success: false, error: 'Only the Family Plan owner can send invitations.' };
    }
    if (family.memberEmail) {
      return {
        success: false,
        error: `Family Plan capacity reached (maximum 2 accounts). Remove ${family.memberEmail} before inviting someone else.`,
      };
    }

    // Expire any older pending invitations for this family
    for (const inv of this.db.familyInvitations) {
      if (inv.familyId === family.familyId && inv.status === 'pending') {
        inv.status = 'revoked';
      }
    }

    const now = Date.now();
    const invitation: FamilyInvitation = {
      inviteId: `finv_${now}_${crypto.randomBytes(3).toString('hex')}`,
      token: `fam_tok_${crypto.randomBytes(16).toString('hex')}`,
      familyId: family.familyId,
      ownerUid: params.ownerUid,
      ownerEmail: cleanOwner,
      ownerName: params.ownerName || family.ownerName,
      invitedEmail: cleanTarget,
      productIds: family.productIds,
      status: 'pending',
      createdAt: now,
      expiresAt: now + 7 * 86400000, // 7-day invite expiry
    };

    this.db.familyInvitations.unshift(invitation);
    this.logAdminAction(
      'family_invite_created',
      cleanOwner,
      `Invited ${cleanTarget} to Family Plan ${family.familyId} (expires in 7 days)`,
      { familyId: family.familyId, invitedEmail: cleanTarget }
    );
    this.saveDatabase();
    return { success: true, invitation };
  }

  public acceptFamilyInvitation(params: {
    token: string;
    memberUid: string;
    memberEmail: string;
    memberName?: string;
  }): { success: boolean; family?: FamilyMembership; error?: string } {
    const cleanMember = this.normalizeEmail(params.memberEmail);
    const inv = this.db.familyInvitations.find(i => i.token === params.token.trim());
    if (!inv) {
      return { success: false, error: 'Invitation token not found.' };
    }
    this.refreshInviteExpiry(inv);
    if (inv.status !== 'pending') {
      return { success: false, error: `Invitation is ${inv.status} and cannot be accepted.` };
    }
    if (this.normalizeEmail(inv.invitedEmail) !== cleanMember) {
      return {
        success: false,
        error: `This invitation was sent to ${inv.invitedEmail}. Please sign in with that exact Google/Email account.`,
      };
    }
    if (cleanMember === this.normalizeEmail(inv.ownerEmail) || params.memberUid === inv.ownerUid) {
      return {
        success: false,
        error: 'The Family owner cannot join as the second member. Separate Firebase accounts are required.',
      };
    }

    const family = this.db.familyMemberships.find(f => f.familyId === inv.familyId);
    if (!family || family.status !== 'active' || Date.now() > family.expiresAt) {
      return { success: false, error: 'The associated Family Plan subscription is no longer active.' };
    }
    if (family.memberEmail) {
      return { success: false, error: 'This Family Plan already has 2 active accounts.' };
    }

    const existingMemberFamily = this.getActiveFamilyForUser(cleanMember, params.memberUid);
    if (existingMemberFamily && existingMemberFamily.familyId !== family.familyId) {
      return {
        success: false,
        error: 'Your account already belongs to another active Family Plan.',
      };
    }

    const now = Date.now();
    inv.status = 'accepted';
    inv.acceptedAt = now;
    inv.acceptedByUid = params.memberUid;

    family.memberUid = params.memberUid;
    family.memberEmail = cleanMember;
    family.memberName = params.memberName || 'Family Scholar';
    family.updatedAt = now;

    this.logAdminAction(
      'family_invite_accepted',
      cleanMember,
      `${cleanMember} (UID: ${params.memberUid}) joined Family Plan ${family.familyId}`,
      { familyId: family.familyId, ownerEmail: family.ownerEmail }
    );
    this.saveDatabase();
    return { success: true, family };
  }

  public revokeFamilyInvitation(
    inviteId: string,
    ownerEmail: string,
    ownerUid: string
  ): { success: boolean; error?: string } {
    const cleanOwner = this.normalizeEmail(ownerEmail);
    const inv = this.db.familyInvitations.find(i => i.inviteId === inviteId);
    if (!inv) return { success: false, error: 'Invitation not found.' };
    if (this.normalizeEmail(inv.ownerEmail) !== cleanOwner && inv.ownerUid !== ownerUid) {
      return { success: false, error: 'Only the Family Plan owner can revoke invitations.' };
    }
    if (inv.status !== 'pending') {
      return { success: false, error: `Invitation is already ${inv.status}.` };
    }
    inv.status = 'revoked';
    this.saveDatabase();
    return { success: true };
  }

  public removeFamilyMember(params: {
    actorEmail: string;
    actorUid: string;
  }): { success: boolean; family?: FamilyMembership; error?: string } {
    const cleanActor = this.normalizeEmail(params.actorEmail);
    const family = this.getActiveFamilyForUser(cleanActor, params.actorUid);
    if (!family) return { success: false, error: 'No Family Plan membership found.' };

    const isOwner =
      this.normalizeEmail(family.ownerEmail) === cleanActor || family.ownerUid === params.actorUid;
    const isMember =
      family.memberEmail &&
      (this.normalizeEmail(family.memberEmail) === cleanActor || family.memberUid === params.actorUid);

    if (!isOwner && !isMember) {
      return { success: false, error: 'Unauthorized family membership operation.' };
    }
    if (!family.memberEmail) {
      return { success: false, error: 'There is no invited member currently attached.' };
    }

    const removedEmail = this.normalizeEmail(family.memberEmail);
    family.memberEmail = undefined;
    family.memberUid = undefined;
    family.memberName = undefined;
    family.updatedAt = Date.now();

    // Ensure no stale family-linked direct records remain for removed member
    const removedSubs = this.db.productSubscriptions[removedEmail];
    if (removedSubs) {
      for (const pid of Object.keys(removedSubs) as ProductId[]) {
        const rec = removedSubs[pid];
        if (rec && rec.familyId === family.familyId) {
          rec.status = 'cancelled';
        }
      }
    }

    this.logAdminAction(
      'family_member_removed',
      cleanActor,
      `Removed ${removedEmail} from Family Plan ${family.familyId}. Member study data remains private to their account.`,
      { familyId: family.familyId, removedEmail }
    );
    this.saveDatabase();
    return { success: true, family };
  }

  public transferFamilyOwnership(params: {
    currentOwnerEmail: string;
    currentOwnerUid: string;
  }): { success: boolean; family?: FamilyMembership; error?: string } {
    const cleanOwner = this.normalizeEmail(params.currentOwnerEmail);
    const family = this.getActiveFamilyForUser(cleanOwner, params.currentOwnerUid);
    if (!family || family.status !== 'active') {
      return { success: false, error: 'Active Family Plan membership not found.' };
    }
    if (
      this.normalizeEmail(family.ownerEmail) !== cleanOwner &&
      family.ownerUid !== params.currentOwnerUid
    ) {
      return { success: false, error: 'Only the current Family Plan owner can transfer ownership.' };
    }
    if (!family.memberEmail || !family.memberUid) {
      return {
        success: false,
        error: 'Cannot transfer ownership until the invited member has accepted with their verified account.',
      };
    }

    const prevOwnerEmail = family.ownerEmail;
    const prevOwnerUid = family.ownerUid;
    const prevOwnerName = family.ownerName;

    family.ownerEmail = family.memberEmail;
    family.ownerUid = family.memberUid;
    family.ownerName = family.memberName;

    family.memberEmail = prevOwnerEmail;
    family.memberUid = prevOwnerUid;
    family.memberName = prevOwnerName;
    family.updatedAt = Date.now();

    this.logAdminAction(
      'family_ownership_transferred',
      cleanOwner,
      `Transferred Family Plan ${family.familyId} ownership from ${prevOwnerEmail} to ${family.ownerEmail}`,
      { familyId: family.familyId, newOwnerEmail: family.ownerEmail }
    );
    this.saveDatabase();
    return { success: true, family };
  }

  public getAllFamiliesSummary(): FamilyMembership[] {
    return [...this.db.familyMemberships].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  // --- ADMIN ANALYTICS ---
  public getAdminAnalytics() {
    const now = Date.now();
    const requests = this.db.paymentRequests;
    const todayKey = getCurrentDayKey();
    const activeFamiliesList = this.db.familyMemberships.filter(
      f => f.status === 'active' && f.expiresAt > now
    );

    const perProduct = {} as Record<
      ProductId,
      {
        name: string;
        activeSubscribers: number;
        familyCoveredSeats: number;
        revenueInr: number;
        aiRequestsToday: number;
      }
    >;

    let activeDirectSubscriptions = 0;
    const activeUsers = new Set<string>();

    for (const pid of ALL_PRODUCT_IDS) {
      const plan = this.db.productPlans.find(p => p.id === pid);
      let activeSubscribers = 0;

      for (const [userKey, userSubs] of Object.entries(this.db.productSubscriptions)) {
        const rec = userSubs[pid];
        if (rec && rec.status === 'active' && rec.tier === 'premium' && (rec.expiresAt === 0 || rec.expiresAt > now)) {
          activeSubscribers += 1;
          activeDirectSubscriptions += 1;
          activeUsers.add(userKey);
        }
      }

      let familyCoveredSeats = 0;
      for (const fam of activeFamiliesList) {
        if (fam.productIds.includes(pid)) {
          familyCoveredSeats += fam.memberEmail ? 2 : 1;
        }
      }

      const revenueInr = requests
        .filter(r => {
          if (r.status !== 'approved') return false;
          const prods =
            r.approvedProductIds && r.approvedProductIds.length > 0
              ? r.approvedProductIds
              : r.productIds && r.productIds.length > 0
              ? r.productIds
              : (['school'] as ProductId[]);
          return prods.includes(pid);
        })
        .reduce((sum, r) => {
          const prods =
            r.approvedProductIds && r.approvedProductIds.length > 0
              ? r.approvedProductIds
              : r.productIds && r.productIds.length > 0
              ? r.productIds
              : (['school'] as ProductId[]);
          return sum + (Number(r.amount) || 0) / Math.max(1, prods.length);
        }, 0);

      let aiRequestsToday = 0;
      for (const u of Object.values(this.db.usageCounters)) {
        if (u.dayKey === todayKey) {
          aiRequestsToday += u.dailyByProduct?.[pid]?.aiRequests || 0;
        }
      }

      perProduct[pid] = {
        name: plan?.name || pid.toUpperCase(),
        activeSubscribers,
        familyCoveredSeats,
        revenueInr: Math.round(revenueInr),
        aiRequestsToday,
      };
    }

    const totalRevenueInr = Math.round(
      requests
        .filter(r => r.status === 'approved')
        .reduce((sum, r) => sum + (Number(r.amount) || 0), 0)
    );

    return {
      totalUsersWithSubscriptions: activeUsers.size,
      activeDirectSubscriptions,
      activeFamilies: activeFamiliesList.length,
      pendingPayments: requests.filter(r => r.status === 'pending').length,
      approvedPayments: requests.filter(r => r.status === 'approved').length,
      rejectedPayments: requests.filter(r => r.status === 'rejected').length,
      totalRevenueInr,
      perProduct,
    };
  }

  public getAllProductSubscriptions(): ProductSubscriptionRecord[] {
    const list: ProductSubscriptionRecord[] = [];
    for (const userMap of Object.values(this.db.productSubscriptions)) {
      for (const rec of Object.values(userMap)) {
        list.push(rec);
      }
    }
    return list.sort((a, b) => b.activatedAt - a.activatedAt);
  }

  // --- COUPON SYSTEM ---
  public getCoupons(): Coupon[] {
    return this.db.coupons;
  }

  public getCouponByCode(code: string): Coupon | undefined {
    const clean = code.trim().toUpperCase();
    return this.db.coupons.find(c => c.code.toUpperCase() === clean);
  }

  public createCoupon(data: {
    code: string;
    type: Coupon['type'];
    category: Coupon['category'];
    discountValue: number;
    durationDays: number;
    targetPlan?: SubscriptionTier;
    applicableProducts?: ProductId[];
    maxRedemptions?: number;
    perStudentLimit?: number;
    startDate?: number;
    expiryDate?: number;
    description?: string;
    adminEmail: string;
  }): { success: boolean; coupon?: Coupon; error?: string } {
    const cleanCode = data.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!cleanCode || cleanCode.length < 3) {
      return { success: false, error: 'Coupon code must be at least 3 characters alphanumeric.' };
    }

    if (this.getCouponByCode(cleanCode)) {
      return { success: false, error: `Coupon code '${cleanCode}' already exists.` };
    }

    const allowedTypes: Coupon['type'][] = [
      'free_plus',
      'free_pro',
      'percent_discount',
      'fixed_discount',
      'custom_duration',
    ];
    if (!allowedTypes.includes(data.type)) {
      return { success: false, error: 'Unsupported coupon type.' };
    }
    const allowedCategories: Coupon['category'][] = ['FRIEND', 'PROMOTIONAL', 'PARTNER', 'STUDENT'];
    const cleanCategory = allowedCategories.includes(data.category) ? data.category : 'PROMOTIONAL';
    const rawDiscount = Number(data.discountValue);
    const safeDiscount = Number.isFinite(rawDiscount)
      ? data.type === 'percent_discount'
        ? Math.min(100, Math.max(0, Math.round(rawDiscount)))
        : Math.min(100_000, Math.max(0, Math.round(rawDiscount)))
      : 0;
    const rawDuration = Number(data.durationDays);
    const safeDuration = Number.isFinite(rawDuration)
      ? Math.min(3650, Math.max(1, Math.round(rawDuration)))
      : 30;
    const rawMaxRedemptions = Number(data.maxRedemptions);
    const safeMaxRedemptions = Number.isFinite(rawMaxRedemptions)
      ? Math.min(1_000_000, Math.max(1, Math.round(rawMaxRedemptions)))
      : 1000;
    const rawPerStudentLimit = Number(data.perStudentLimit);
    const safePerStudentLimit = Number.isFinite(rawPerStudentLimit)
      ? Math.min(100, Math.max(1, Math.round(rawPerStudentLimit)))
      : 1;

    const now = Date.now();
    const newCoupon: Coupon = {
      id: `cpn-${now}-${crypto.randomBytes(2).toString('hex')}`,
      code: cleanCode,
      type: data.type,
      category: cleanCategory,
      discountValue: safeDiscount,
      durationDays: safeDuration,
      targetPlan: data.targetPlan === 'plus' || data.targetPlan === 'pro' ? data.targetPlan : undefined,
      applicableProducts: Array.isArray(data.applicableProducts)
        ? data.applicableProducts.filter((p): p is ProductId =>
            p === 'upsc' || p === 'neet' || p === 'jee' || p === 'school'
          )
        : undefined,
      maxRedemptions: safeMaxRedemptions,
      redemptionCount: 0,
      perStudentLimit: safePerStudentLimit,
      startDate: typeof data.startDate === 'number' && Number.isFinite(data.startDate) ? data.startDate : now,
      expiryDate:
        typeof data.expiryDate === 'number' && Number.isFinite(data.expiryDate)
          ? data.expiryDate
          : now + 180 * 86400000,
      isActive: true,
      description:
        (typeof data.description === 'string' ? data.description.trim().slice(0, 240) : '') ||
        `${data.type.replace('_', ' ')} coupon`,
      createdAt: now,
      createdBy: data.adminEmail,
    };

    this.db.coupons.push(newCoupon);
    this.logAdminAction(
      'create_coupon',
      data.adminEmail,
      `Created coupon ${cleanCode} (${newCoupon.type}, category: ${newCoupon.category}, discount/duration: ${newCoupon.discountValue})`
    );

    this.saveDatabase();
    return { success: true, coupon: newCoupon };
  }

  public toggleCouponStatus(
    id: string,
    adminEmail: string
  ): { success: boolean; coupon?: Coupon; error?: string } {
    const coupon = this.db.coupons.find(c => c.id === id);
    if (!coupon) return { success: false, error: 'Coupon not found.' };

    coupon.isActive = !coupon.isActive;
    this.logAdminAction(
      'toggle_coupon',
      adminEmail,
      `${coupon.isActive ? 'Reactivated' : 'Deactivated'} coupon ${coupon.code}`
    );

    this.saveDatabase();
    return { success: true, coupon };
  }

  public validateCoupon(
    code: string,
    studentEmail?: string,
    targetPlan?: SubscriptionTier
  ): {
    isValid: boolean;
    coupon?: Coupon;
    discountPercent?: number;
    discountAmount?: number;
    isFreeAccess?: boolean;
    freePlanGranted?: SubscriptionTier;
    freePlan?: SubscriptionTier;
    durationDays?: number;
    error?: string;
  } {
    const cleanCode = code.trim().toUpperCase();
    const coupon = this.getCouponByCode(cleanCode);

    if (!coupon) {
      return { isValid: false, error: 'Invalid coupon code. Please verify the code and try again.' };
    }

    if (!coupon.isActive) {
      return { isValid: false, error: 'This coupon is currently deactivated.' };
    }

    const now = Date.now();
    if (coupon.startDate && now < coupon.startDate) {
      return { isValid: false, error: 'This coupon promotion has not started yet.' };
    }

    if (coupon.expiryDate && now > coupon.expiryDate) {
      return { isValid: false, error: 'This coupon has expired.' };
    }

    if (coupon.maxRedemptions > 0 && coupon.redemptionCount >= coupon.maxRedemptions) {
      return { isValid: false, error: 'This coupon has reached its maximum total redemptions.' };
    }

    if (studentEmail) {
      const email = this.normalizeEmail(studentEmail);
      const studentRedemptions = this.db.couponRedemptions.filter(
        r => r.couponCode === cleanCode && this.normalizeEmail(r.studentEmail) === email
      );
      if (studentRedemptions.length >= coupon.perStudentLimit) {
        return {
          isValid: false,
          error: `You have already redeemed this coupon the maximum allowed number of times (${coupon.perStudentLimit}).`,
        };
      }
    }

    if (coupon.targetPlan && targetPlan && coupon.targetPlan !== targetPlan) {
      return {
        isValid: false,
        error: `This coupon is exclusively valid for ${coupon.targetPlan.toUpperCase()} plans.`,
      };
    }

    if (coupon.type === 'free_plus') {
      return {
        isValid: true,
        coupon,
        isFreeAccess: true,
        freePlanGranted: 'plus',
        freePlan: 'plus',
        durationDays: coupon.durationDays,
      };
    }

    if (coupon.type === 'free_pro') {
      return {
        isValid: true,
        coupon,
        isFreeAccess: true,
        freePlanGranted: 'pro',
        freePlan: 'pro',
        durationDays: coupon.durationDays,
      };
    }

    if (coupon.type === 'percent_discount') {
      return {
        isValid: true,
        coupon,
        discountPercent: coupon.discountValue,
      };
    }

    if (coupon.type === 'fixed_discount') {
      return {
        isValid: true,
        coupon,
        discountAmount: coupon.discountValue,
      };
    }

    return {
      isValid: true,
      coupon,
      durationDays: coupon.durationDays,
    };
  }

  public redeemCoupon(
    code: string,
    studentEmail: string,
    studentName?: string,
    targetPlan?: SubscriptionTier,
    productId?: ProductId
  ): {
    success: boolean;
    coupon?: Coupon;
    planGranted?: SubscriptionTier;
    productIdsGranted?: ProductId[];
    expiresAt?: number;
    discountApplied?: number;
    subscription?: StudentSubscription;
    error?: string;
  } {
    const email = this.normalizeEmail(studentEmail);
    const validation = this.validateCoupon(code, email, targetPlan);

    if (!validation.isValid || !validation.coupon) {
      return { success: false, error: validation.error || 'Coupon validation failed.' };
    }

    const coupon = validation.coupon;
    const currentSub = this.getSubscription(email);
    if (currentSub.status === 'active' && currentSub.plan === 'pro' && coupon.type === 'free_plus') {
      return {
        success: false,
        error: 'You currently have an active PRO subscription. A PLUS coupon cannot downgrade your active Pro tier.',
      };
    }

    const targetProducts: ProductId[] =
      coupon.applicableProducts && coupon.applicableProducts.length > 0
        ? coupon.applicableProducts
        : [this.normalizeProductId(productId)];

    const redemption: CouponRedemption = {
      id: `red-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      couponCode: coupon.code,
      studentEmail: email,
      studentName: studentName || 'Student Scholar',
      planGranted: validation.freePlanGranted,
      productIdsGranted: validation.isFreeAccess ? targetProducts : undefined,
      discountGranted: validation.discountPercent || validation.discountAmount,
      durationDaysGranted: coupon.durationDays,
      redeemedAt: Date.now(),
    };

    coupon.redemptionCount += 1;
    this.db.couponRedemptions.push(redemption);

    if (validation.isFreeAccess && validation.freePlanGranted) {
      const now = Date.now();
      const expiresAt = now + coupon.durationDays * 86400000;

      for (const pid of targetProducts) {
        this.grantProductSubscription({
          studentEmail: email,
          studentName,
          productId: pid,
          tier: 'premium',
          billingDuration: coupon.durationDays > 30 ? 'yearly' : 'monthly',
          durationDays: coupon.durationDays,
          source: 'coupon',
          referenceId: coupon.code,
        });
      }

      const newSub: StudentSubscription = {
        studentEmail: email,
        studentName,
        plan: validation.freePlanGranted,
        status: 'active',
        billingDuration: coupon.durationDays > 30 ? 'yearly' : 'monthly',
        activatedAt: now,
        expiresAt,
        source: 'coupon',
        referenceId: coupon.code,
      };

      this.setSubscription(newSub);
      this.saveDatabase();

      return {
        success: true,
        coupon,
        planGranted: validation.freePlanGranted,
        productIdsGranted: targetProducts,
        expiresAt,
        subscription: newSub,
      };
    }

    this.saveDatabase();
    return {
      success: true,
      coupon,
      discountApplied: validation.discountPercent || validation.discountAmount,
    };
  }

  public getRedemptions(filter?: { couponCode?: string; studentEmail?: string }): CouponRedemption[] {
    let list = [...this.db.couponRedemptions];
    if (filter?.couponCode) {
      const code = filter.couponCode.toUpperCase().trim();
      list = list.filter(r => r.couponCode.toUpperCase() === code);
    }
    if (filter?.studentEmail) {
      const email = this.normalizeEmail(filter.studentEmail);
      list = list.filter(r => this.normalizeEmail(r.studentEmail) === email);
    }
    return list.sort((a, b) => b.redeemedAt - a.redeemedAt);
  }

  // --- MERCHANT CONFIG & AUDIT ---
  public getMerchantConfig(): MerchantPaymentConfig {
    return this.db.merchantConfig;
  }

  public updateMerchantConfig(
    config: Partial<MerchantPaymentConfig>,
    adminEmail: string
  ): MerchantPaymentConfig {
    const cleanText = (val: unknown, fallback: string, maxLen = 200): string =>
      typeof val === 'string' && val.trim() ? val.trim().slice(0, maxLen) : fallback;
    const cleanOptText = (val: unknown, fallback?: string, maxLen = 200): string | undefined =>
      typeof val === 'string' && val.trim() ? val.trim().slice(0, maxLen) : fallback;

    const current = this.db.merchantConfig;
    let nextQrImage = current.qrImageUrl;
    if (typeof config.qrImageUrl === 'string' && config.qrImageUrl.trim()) {
      const candidateQr = config.qrImageUrl.trim();
      if (
        candidateQr.startsWith('/') ||
        /^https:\/\//i.test(candidateQr) ||
        /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(candidateQr)
      ) {
        nextQrImage = candidateQr.slice(0, 7 * 1024 * 1024);
      }
    }

    const cleanInstructions = Array.isArray(config.instructions)
      ? config.instructions
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 12)
          .map(item => item.trim().slice(0, 300))
      : current.instructions;

    this.db.merchantConfig = {
      ...current,
      merchantUpiId: cleanText(config.merchantUpiId, current.merchantUpiId, 120),
      merchantName: cleanText(config.merchantName, current.merchantName, 120),
      merchantBank: cleanOptText(config.merchantBank, current.merchantBank, 120),
      accountNumber: cleanOptText(config.accountNumber, current.accountNumber, 64),
      ifscCode: cleanOptText(config.ifscCode, current.ifscCode, 32),
      accountType: cleanOptText(config.accountType, current.accountType, 120),
      branchName: cleanOptText(config.branchName, current.branchName, 120),
      qrImageUrl: nextQrImage,
      instructions: cleanInstructions,
    };

    this.logAdminAction(
      'update_merchant_config',
      adminEmail,
      `Updated merchant payment configuration (UPI ID: ${this.db.merchantConfig.merchantUpiId})`
    );

    this.saveDatabase();
    return this.db.merchantConfig;
  }

  public getAdminAuditLogs(): AdminAuditLog[] {
    return [...this.db.adminAuditLogs].sort((a, b) => b.timestamp - a.timestamp);
  }

  public logAdminAction(
    action: AdminAuditLog['action'],
    adminEmail: string,
    details: string,
    metadata?: Record<string, any>
  ): void {
    const log: AdminAuditLog = {
      id: `log-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      timestamp: Date.now(),
      adminEmail: this.normalizeEmail(adminEmail),
      action,
      details,
      metadata,
    };
    this.db.adminAuditLogs.unshift(log);
    if (this.db.adminAuditLogs.length > 500) {
      this.db.adminAuditLogs = this.db.adminAuditLogs.slice(0, 500);
    }
  }
}

function sanitizeLimits(input: ProductUsageLimits): ProductUsageLimits {
  const clamp = (val: unknown, fallback: number, max: number) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return fallback;
    return Math.min(max, Math.round(n));
  };
  return {
    aiRequestsPerDay: clamp(input.aiRequestsPerDay, 10, 5000),
    notesGenerationsPerDay: clamp(input.notesGenerationsPerDay, 5, 1000),
    flashcardsGenerationsPerDay: clamp(input.flashcardsGenerationsPerDay, 5, 1000),
    testsGenerationsPerMonth: clamp(input.testsGenerationsPerMonth, 3, 1000),
    answerEvaluationsPerDay: clamp(input.answerEvaluationsPerDay, 2, 1000),
    fileUploadsPerDay: clamp(input.fileUploadsPerDay, 3, 500),
    storageLimitMb: clamp(input.storageLimitMb, 25, 10000),
    pdfAnalysisPageLimit: clamp(input.pdfAnalysisPageLimit, 5, 1000),
  };
}

export function validateBase64ImageMagicBytes(
  rawInput: string,
  declaredMime?: string
): string | null {
  if (!rawInput || typeof rawInput !== 'string') {
    return 'Valid image data is required.';
  }

  let base64Payload = rawInput.trim();
  const dataUriMatch = base64Payload.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUriMatch) {
    const uriMime = dataUriMatch[1].toLowerCase();
    if (!/^image\/(png|jpeg|jpg|webp|gif)$/.test(uriMime)) {
      return 'Unsupported image format. Please upload PNG, JPEG, or WebP.';
    }
    base64Payload = dataUriMatch[2].trim();
  } else if (declaredMime && !/^image\/(png|jpeg|jpg|webp|gif)$/i.test(declaredMime)) {
    return 'Unsupported image format. Please upload PNG, JPEG, or WebP.';
  }

  // Strip whitespace and inspect leading decoded bytes
  const cleanB64 = base64Payload.replace(/\s+/g, '');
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

  const isPng =
    headerBuf[0] === 0x89 &&
    headerBuf[1] === 0x50 &&
    headerBuf[2] === 0x4e &&
    headerBuf[3] === 0x47;
  const isJpeg =
    headerBuf[0] === 0xff &&
    headerBuf[1] === 0xd8 &&
    headerBuf[2] === 0xff;
  const isGif =
    headerBuf[0] === 0x47 &&
    headerBuf[1] === 0x49 &&
    headerBuf[2] === 0x46 &&
    headerBuf[3] === 0x38;
  const isWebp =
    headerBuf.length >= 12 &&
    headerBuf.slice(0, 4).toString('ascii') === 'RIFF' &&
    headerBuf.slice(8, 12).toString('ascii') === 'WEBP';

  if (!isPng && !isJpeg && !isGif && !isWebp) {
    return 'Invalid image signature. Only real PNG, JPEG, GIF, and WebP images are accepted.';
  }

  return null;
}

export const subscriptionStore = new SubscriptionStore();
