export type GradeLevel =
  | 'Class 1-5 (Primary)'
  | 'Class 6-8 (Middle School)'
  | 'Class 9-10 (Secondary)'
  | 'Class 11-12 (Higher Secondary)'
  | 'College / Undergraduate'
  | 'Competitive Exams (JEE / NEET / SAT / AP / GRE)'
  | 'Independent Learner';

export type SubjectCategory =
  | 'Mathematics'
  | 'Physics'
  | 'Chemistry'
  | 'Biology'
  | 'Computer Science'
  | 'English & Languages'
  | 'History & Social Studies'
  | 'Economics & Commerce'
  | 'General Science'
  | 'Japanese'
  | 'Hindi'
  | 'Marathi'
  | 'Sanskrit'
  | 'Foundation & Olympiads'
  | 'UPSC General Studies';

export type ExplanationStyle = 'quick' | 'step_by_step' | 'exam_ready' | 'basics';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  providerUsed?: string;
  modelUsed?: string;
  fallbackOccurred?: boolean;
  fallbackDetails?: string;
  styleUsed?: ExplanationStyle;
  error?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  grade: GradeLevel;
  subject: SubjectCategory;
  language: string;
  style: ExplanationStyle;
  createdAt: number;
  updatedAt: number;
}

export interface ExamQuestion {
  id: string;
  type: 'mcq' | 'short' | 'long' | 'true_false' | 'fill_in_the_blank';
  question: string;
  marks: number;
  options?: string[];
  correctAnswer: string;
  correctOptionIndex?: number;
  rubricOrCriteria?: string;
  stepByStepSolution: string;
  topic?: string;
}

export interface ExamPaper {
  title: string;
  grade: string;
  subject: string;
  difficulty: string;
  durationMinutes: number;
  totalMarks: number;
  instructions: string[];
  sections: {
    sectionName: string;
    description: string;
    questions: ExamQuestion[];
  }[];
  isAiGeneratedPractice: true;
}

export interface MockTestAttempt {
  id: string;
  examTitle: string;
  grade: string;
  subject: string;
  totalMarks: number;
  obtainedMarks: number;
  accuracyPercentage: number;
  completedAt: number;
  timeSpentSeconds: number;
  questionResults: {
    questionId: string;
    question: string;
    userAnswer: string;
    correctAnswer: string;
    marksAwarded: number;
    maxMarks: number;
    isCorrect: boolean;
    explanation: string;
  }[];
}

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  subject: SubjectCategory;
  topic: string;
  box: number; // 1 to 5 (Leitner system)
  nextReviewDate: number; // Timestamp
  reviewCount: number;
  easeScore: 'easy' | 'medium' | 'hard' | 'unreviewed';
}

export interface SavedNote {
  id: string;
  title: string;
  content: string;
  subject: SubjectCategory;
  createdAt: number;
  tags: string[];
}

export type EducationCategory = 'school' | 'college' | 'university' | 'competitive' | 'other';

export type LearningGoal = 'exam_prep' | 'learn_anything' | 'both';

export type LearningPathType = 'school' | 'competitive';
export type CompetitiveExamType = 'UPSC' | 'JEE' | 'NEET';
export type PreparationLevel = 'beginner' | 'intermediate' | 'advanced';
export type ActiveGoalKind = 'school' | 'upsc' | 'jee' | 'neet';
export type TopicStatus = 'not_started' | 'in_progress' | 'completed' | 'needs_revision';

export interface GoalConfig {
  id: string;
  pathType: LearningPathType;
  kind: ActiveGoalKind;
  label: string;
  board: EducationBoard;
  selectedClass?: string;
  academicYear: string;
  medium: string;
  selectedSubjects: string[];
  primarySubject: SubjectCategory;
  competitiveExam?: CompetitiveExamType;
  targetExamYear?: string;
  preparationLevel?: PreparationLevel;
  upscOptionalSubject?: string;
  upscFocusStage?: 'Prelims + Mains' | 'Prelims Focus' | 'Mains & Essay';
  jeeStream?: 'JEE Main & Advanced' | 'JEE Main Only';
  neetNcertFocus?: boolean;
  dailyStudyTargetMinutes: number;
}

export interface GoalSnapshot {
  config: GoalConfig;
  topicProgress: Record<string, TopicStatus>;
  notes: SavedNote[];
  flashcards: Flashcard[];
  mockTests: MockTestAttempt[];
  tasks: StudyTask[];
  conversations: Conversation[];
  createdAt: number;
  lastActiveAt: number;
}

export interface UserProfile {
  userId?: string;
  email?: string;
  name: string;
  educationCategory: EducationCategory;
  grade: GradeLevel;
  selectedClass?: string;
  board?: EducationBoard;
  academicYear?: string;
  collegeCourse?: string;
  competitiveExamCategory?: string;
  competitiveExam?: CompetitiveExamType;
  targetExam?: string;
  targetExamYear?: string;
  preparationLevel?: PreparationLevel;
  upscOptionalSubject?: string;
  upscFocusStage?: 'Prelims + Mains' | 'Prelims Focus' | 'Mains & Essay';
  jeeStream?: 'JEE Main & Advanced' | 'JEE Main Only';
  neetNcertFocus?: boolean;
  selectedSyllabusSubjects?: string[];
  activeGoalId?: string;
  primaryGoal: LearningGoal;
  favoriteSubjects: SubjectCategory[];
  primarySubject: SubjectCategory;
  preferredLanguage: string;
  defaultStyle: ExplanationStyle;
  dailyStudyTargetMinutes: number;
  theme: 'dark' | 'light';
  isOnboarded: boolean;
  avatarUrl?: string;
  authProvider: 'google' | 'supabase' | 'local';
  subscriptionTier?: SubscriptionTier;
}

export interface StudyTask {
  id: string;
  title: string;
  subject: SubjectCategory;
  dueDate: string;
  completed: boolean;
  priority: 'low' | 'medium' | 'high';
  createdAt: number;
  reminderEnabled?: boolean;
  reminderTime?: string; // e.g. "17:00" or ISO string
  notified?: boolean;
}

export interface NotificationPreferences {
  enabled: boolean;
  flashcardReminders: boolean;
  taskReminders: boolean;
  reminderTime: string; // e.g. "09:00"
  frequencyMinutes: number; // e.g. 60
  sound: boolean;
}

export interface AppNotification {
  id: string;
  type: 'flashcard_due' | 'task_reminder' | 'study_streak' | 'system';
  title: string;
  body: string;
  targetView: AppView;
  timestamp: number;
  read: boolean;
  actionLabel?: string;
  meta?: Record<string, any>;
}

export type AppView =
  | 'landing'
  | 'dashboard'
  | 'syllabus'
  | 'mindmap'
  | 'upsc_hub'
  | 'ncert_hub'
  | 'generator'
  | 'chat'
  | 'photo'
  | 'doc'
  | 'exam'
  | 'mock_test'
  | 'revision'
  | 'planner'
  | 'notes'
  | 'progress'
  | 'pricing'
  | 'family'
  | 'my_subscription'
  | 'admin_payments'
  | 'timer';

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
  name: string;
  shortLabel: string;
  tagline: string;
  monthlyPrice: number;
  yearlyPrice: number;
  freeFeatures: string[];
  premiumFeatures: string[];
  freeLimits: ProductUsageLimits;
  premiumLimits: ProductUsageLimits;
  freeFlags: ProductEntitlementFlags;
  premiumFlags: ProductEntitlementFlags;
}

export interface ProductSubscriptionRecord {
  id: string;
  userKey: string;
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
  orderId: string;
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

export interface PlanConfig {
  id: SubscriptionTier;
  name: string;
  tagline: string;
  monthlyPrice: number;
  yearlyPrice: number;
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
  activatedAt: number;
  expiresAt: number;
  source: 'free_tier' | 'upi_payment' | 'coupon' | 'admin_grant';
  referenceId?: string;
  autoRenew?: boolean;
}

export type PaymentRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface PaymentRequest {
  id: string;
  orderId?: string;
  userUid?: string;
  studentEmail: string;
  studentName: string;
  payerUpiId: string;
  utrNumber: string;
  plan: SubscriptionTier;
  productIds?: ProductId[];
  isFamilyBundle?: boolean;
  duration: BillingDuration;
  amount: number;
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

export type CouponType = 'free_plus' | 'free_pro' | 'percent_discount' | 'fixed_discount' | 'custom_duration';
export type CouponCategory = 'FRIEND' | 'PROMOTIONAL' | 'PARTNER' | 'STUDENT';

export interface Coupon {
  id: string;
  code: string;
  type: CouponType;
  category: CouponCategory;
  discountValue: number;
  durationDays: number;
  targetPlan?: SubscriptionTier;
  maxRedemptions: number;
  redemptionCount: number;
  perStudentLimit: number;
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
  merchantUpiId: string;
  merchantName: string;
  merchantBank?: string;
  accountNumber?: string;
  ifscCode?: string;
  accountType?: string;
  branchName?: string;
  qrImageUrl?: string;
  adminEmails: string[];
  instructions: string[];
}

export interface ProviderStatus {
  gemini: {
    configured: boolean;
    model: string;
    hasVision: boolean;
  };
  groq: {
    configured: boolean;
    model: string;
    visionModel: string;
    hasVision: boolean;
  };
  openrouter: {
    configured: boolean;
    model: string;
    hasVision: boolean;
  };
  primary: 'gemini' | 'groq' | 'openrouter' | 'none';
  secondary: 'groq' | 'openrouter' | 'gemini' | 'none';
  tertiary?: 'openrouter' | 'groq' | 'gemini' | 'none';
}

export type PomodoroMode = 'focus' | 'short_break' | 'long_break';

export type AmbientSoundType = 'none' | 'rain' | 'white_noise' | 'alpha_waves' | 'forest';

export type ScheduleEnergyLevel = 'high' | 'moderate' | 'low';
export type ScheduleGoalType = 'deep_learning' | 'problem_solving' | 'rapid_revision' | 'memorization';

export interface AiScheduleInterval {
  id: string;
  type: 'focus' | 'short_break' | 'long_break';
  title: string;
  durationMinutes: number;
  objective: string;
  breakActivity?: string;
  tips?: string;
  completed?: boolean;
}

export interface AiStudySchedule {
  id: string;
  title: string;
  subject: SubjectCategory;
  topic: string;
  totalDurationMinutes: number;
  energyLevel: ScheduleEnergyLevel;
  goalType: ScheduleGoalType;
  summary: string;
  rationale: string;
  intervals: AiScheduleInterval[];
  createdAt: number;
}

export interface StudyScheduleRequestPayload {
  subject: SubjectCategory;
  topic: string;
  totalDurationMinutes: number;
  energyLevel: ScheduleEnergyLevel;
  goalType: ScheduleGoalType;
  customContext?: string;
  grade?: string;
}

export interface PomodoroSession {
  id: string;
  durationMinutes: number;
  mode: PomodoroMode;
  subject: SubjectCategory;
  topic?: string;
  completedAt: number;
  completed: boolean;
  scheduleId?: string;
  intervalTitle?: string;
}

export interface StudyActivity {
  id: string;
  type: 'focus_session' | 'chat_question' | 'mock_test' | 'flashcard_review' | 'task_completed';
  title: string;
  subject?: SubjectCategory;
  durationMinutes?: number;
  timestamp: number;
  meta?: Record<string, any>;
}

export interface StudyStreak {
  currentStreak: number;
  longestStreak: number;
  lastActiveDate: string; // YYYY-MM-DD
  todayMinutes: number;
  todayGoalMinutes: number;
  history: Record<string, number>; // dateStr -> minutes
}

export type EducationBoard =
  | 'CBSE'
  | 'ICSE'
  | 'MSBSHSE'
  | 'Cambridge'
  | 'IB'
  | 'Custom'
  | 'JEE'
  | 'NEET'
  | 'UPSC';

export type StudyGeneratorOutputType =
  | 'flashcards'
  | 'notes'
  | 'mcq_quiz'
  | 'short_test'
  | 'practice_exam'
  | 'oral_test'
  | 'formula_sheet'
  | 'important_questions';

export interface GeneratedFlashcardItem {
  front: string;
  back: string;
  topic: string;
}

export interface GeneratedChapterNotes {
  title: string;
  summary: string;
  markdownContent: string;
  keyFormulas?: string[];
  keyTakeaways?: string[];
}

export interface GeneratedMCQItem {
  id: string;
  question: string;
  options: string[];
  correctOptionIndex: number;
  explanation: string;
  topic?: string;
}

export interface GeneratedShortTestItem {
  id: string;
  question: string;
  maxMarks: number;
  modelAnswer: string;
  keyPoints: string[];
}

export interface OralTestItem {
  id: string;
  question: string;
  expectedKeywords: string[];
  modelAnswer: string;
  rubricHint: string;
  difficulty: 'Basic' | 'Moderate' | 'Advanced';
}

export interface OralTestEvaluation {
  scoreOutOf5: number;
  accuracyScore: number; // 0-100%
  terminologyUsed: string[];
  missedKeywords: string[];
  verbalFeedback: string;
  exemplarPhrasing: string;
}

export interface FormulaSheetItem {
  formula: string;
  name: string;
  variables: string;
  examTip: string;
}

export interface GeneratedFormulaSheet {
  title: string;
  summary: string;
  formulas: FormulaSheetItem[];
}

export interface GeneratedImportantItem {
  type: 'definition' | 'high_yield_question';
  termOrQuestion: string;
  explanationOrAnswer: string;
  importance: 'Essential' | 'Frequent Exam Topic' | 'Advanced';
}

export interface GeneratedStudyPack {
  id: string;
  title: string;
  sourceMode: 'syllabus' | 'upload';
  sourceMetadata: {
    board?: string;
    curriculum?: string;
    grade?: string;
    subject?: string;
    chapter?: string;
    chaptersSelected?: string[];
    academicYear?: string;
    documentTitle?: string;
    pageCount?: number;
    groundingSummary: string;
    isNcertVerified?: boolean;
  };
  createdAt: number;
  outputs: {
    flashcards?: GeneratedFlashcardItem[];
    notes?: GeneratedChapterNotes;
    mcqQuiz?: GeneratedMCQItem[];
    shortTest?: GeneratedShortTestItem[];
    practiceExam?: ExamPaper;
    oralTest?: OralTestItem[];
    formulaSheet?: GeneratedFormulaSheet;
    importantQuestions?: GeneratedImportantItem[];
  };
  providerUsed?: string;
  modelUsed?: string;
}

export interface StudyGeneratorPayload {
  sourceMode: 'syllabus' | 'upload';
  board?: string;
  curriculum?: string;
  grade?: string;
  subject?: string;
  academicYear?: string;
  chapter?: string;
  chaptersSelected?: string[];
  syllabusTopics?: string[];
  customTopicsOrNotes?: string;
  documentTitle?: string;
  documentContent?: string;
  pageContextSummary?: string;
  selectedOutputs: StudyGeneratorOutputType[];
  examConfig?: {
    durationMinutes: number;
    difficulty: 'Easy' | 'Medium' | 'Hard' | 'Competitive';
    totalMarks?: number;
  };
  studentProfile?: {
    name?: string;
    grade?: string;
    language?: string;
    style?: string;
  };
  preferredProvider?: 'auto' | 'groq' | 'openrouter' | 'gemini';
}



