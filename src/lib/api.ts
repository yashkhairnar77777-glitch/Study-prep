import {
  GradeLevel,
  SubjectCategory,
  ExplanationStyle,
  ExamPaper,
  ProviderStatus,
  StudyGeneratorPayload,
  GeneratedStudyPack,
  OralTestEvaluation,
  AiStudySchedule,
  StudyScheduleRequestPayload,
  ProductId,
} from '../types';
import { getFirebaseIdToken } from './firebaseAuth';
import { getProductIdFromProfile } from './goalManager';

export interface ChatResponseData {
  content: string;
  providerUsed: 'groq' | 'openrouter' | 'gemini';
  modelUsed: string;
  fallbackOccurred?: boolean;
  fallbackDetails?: string;
}

function resolveLocalIdentity(explicitEmail?: string, explicitProductId?: ProductId): {
  email?: string;
  productId: ProductId;
} {
  try {
    const raw = localStorage.getItem('oryqen_profile_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        email: explicitEmail || parsed?.email,
        productId: explicitProductId || getProductIdFromProfile(parsed),
      };
    }
  } catch {}
  return { email: explicitEmail, productId: explicitProductId || 'school' };
}

async function buildApiHeaders(
  explicitEmail?: string,
  explicitProductId?: ProductId
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const identity = resolveLocalIdentity(explicitEmail, explicitProductId);
  headers['x-product-id'] = identity.productId;
  if (identity.email) {
    headers['x-student-email'] = identity.email;
  }
  const token = await getFirebaseIdToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

async function parseApiError(res: Response, json: any, fallbackMessage: string): Promise<Error> {
  if (res.status === 429 && json?.code === 'USAGE_LIMIT_REACHED') {
    const metricLabel = json?.metric || 'daily usage';
    return new Error(json?.error || `Daily ${metricLabel} limit reached. Upgrade this product plan to continue.`);
  }
  if (res.status === 403 && json?.code === 'FEATURE_LOCKED') {
    return new Error(json?.error || 'This feature requires an active product subscription.');
  }
  return new Error(json?.error || fallbackMessage);
}

export const api = {
  async getProviderStatus(): Promise<ProviderStatus | null> {
    try {
      const res = await fetch('/api/providers/status');
      if (!res.ok) return null;
      const json = await res.json();
      return json.status || null;
    } catch {
      return null;
    }
  },

  async sendChatMessage(params: {
    messages: { role: 'user' | 'assistant'; content: string }[];
    grade: GradeLevel;
    selectedClass?: string;
    collegeCourse?: string;
    competitiveExamCategory?: string;
    studentName?: string;
    primaryGoal?: string;
    subject: SubjectCategory;
    language: string;
    explanationDepth: ExplanationStyle;
    preferredProvider?: 'auto' | 'groq' | 'openrouter' | 'gemini';
    productId?: ProductId;
  }): Promise<ChatResponseData> {
    const headers = await buildApiHeaders(undefined, params.productId);
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...params, productId: headers['x-product-id'] }),
    });

    const json = await res.json();
    if (!res.ok || !json.success) {
      throw await parseApiError(res, json, `Server responded with status ${res.status}`);
    }

    return json.data;
  },

  async solvePhotoQuestion(params: {
    imageBase64: string;
    mimeType: string;
    questionPrompt?: string;
    grade: GradeLevel;
    subject: SubjectCategory;
    preferredProvider?: 'auto' | 'groq' | 'openrouter' | 'gemini';
    productId?: ProductId;
  }): Promise<ChatResponseData> {
    const headers = await buildApiHeaders(undefined, params.productId);
    const res = await fetch('/api/solve-photo', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...params, productId: headers['x-product-id'] }),
    });

    const json = await res.json();
    if (!res.ok || !json.success) {
      throw await parseApiError(res, json, `Photo solver failed with status ${res.status}`);
    }

    return json.data;
  },

  async generateExam(params: {
    grade: GradeLevel;
    subject: SubjectCategory;
    topics: string[];
    difficulty: 'Easy' | 'Medium' | 'Hard' | 'Competitive';
    numQuestions: number;
    questionTypes: ('mcq' | 'short' | 'long' | 'true_false' | 'fill_in_the_blank')[];
    totalMarks: number;
    durationMinutes: number;
    specialInstructions?: string;
    productId?: ProductId;
  }): Promise<ExamPaper> {
    const headers = await buildApiHeaders(undefined, params.productId);
    const res = await fetch('/api/generate-exam', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...params, productId: headers['x-product-id'] }),
    });

    const json = await res.json();
    if (!res.ok || !json.success) {
      throw await parseApiError(res, json, 'Exam paper generation failed.');
    }

    return json.data;
  },

  async evaluateSubjectiveAnswer(params: {
    question: string;
    studentAnswer: string;
    modelSolution: string;
    maxMarks: number;
    grade: GradeLevel;
    productId?: ProductId;
  }): Promise<{
    awardedMarks: number;
    maxMarks: number;
    feedback: string;
    keyPointsHit: string[];
    missingPoints: string[];
    improvementTip: string;
  }> {
    const headers = await buildApiHeaders(undefined, params.productId);
    const res = await fetch('/api/evaluate-answer', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...params, productId: headers['x-product-id'] }),
    });

    const json = await res.json();
    if (!res.ok || !json.success) {
      throw await parseApiError(res, json, 'Failed to evaluate answer.');
    }

    return json.data;
  },

  async analyzeDocument(params: {
    documentTitle: string;
    documentContent: string;
    question: string;
    grade: GradeLevel;
    subject: SubjectCategory;
    productId?: ProductId;
  }): Promise<ChatResponseData> {
    const headers = await buildApiHeaders(undefined, params.productId);
    const res = await fetch('/api/analyze-doc', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...params, productId: headers['x-product-id'] }),
    });

    const json = await res.json();
    if (!res.ok || !json.success) {
      throw await parseApiError(res, json, 'Document analysis failed.');
    }

    return json.data;
  },

  async generateStudyPack(params: StudyGeneratorPayload): Promise<GeneratedStudyPack> {
    const headers = await buildApiHeaders();
    const res = await fetch('/api/study-generator/generate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...params, productId: headers['x-product-id'] }),
    });

    const json = await res.json();
    if (!res.ok || !json.success) {
      throw await parseApiError(res, json, 'Failed to generate study pack.');
    }

    return json.data;
  },

  async evaluateOralAnswer(params: {
    question: string;
    studentSpeech: string;
    modelAnswer: string;
    expectedKeywords: string[];
    grade?: string;
    subject?: string;
    studentEmail?: string;
    productId?: ProductId;
  }): Promise<OralTestEvaluation> {
    const headers = await buildApiHeaders(params.studentEmail, params.productId);
    const res = await fetch('/api/evaluate-oral-answer', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...params,
        studentEmail: headers['x-student-email'],
        productId: headers['x-product-id'],
      }),
    });

    const json = await res.json();
    if (!res.ok || !json.success) {
      throw await parseApiError(res, json, 'Oral assessment failed.');
    }

    return json.data;
  },

  async ocrDocumentImage(params: {
    imageBase64: string;
    mimeType?: string;
    pageNumber?: number;
    productId?: ProductId;
  }): Promise<{ text: string; providerUsed: string }> {
    const headers = await buildApiHeaders(undefined, params.productId);
    const res = await fetch('/api/study-generator/ocr', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...params, productId: headers['x-product-id'] }),
    });

    const json = await res.json();
    if (!res.ok || !json.success) {
      throw await parseApiError(res, json, 'OCR image processing failed.');
    }

    return { text: json.text, providerUsed: json.providerUsed };
  },

  async generateStudySchedule(params: StudyScheduleRequestPayload): Promise<AiStudySchedule> {
    const headers = await buildApiHeaders();
    const res = await fetch('/api/generate-study-schedule', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...params, productId: headers['x-product-id'] }),
    });

    const json = await res.json();
    if (!res.ok || !json.success) {
      throw await parseApiError(res, json, 'Failed to generate AI study schedule.');
    }

    return json.data;
  },
};
