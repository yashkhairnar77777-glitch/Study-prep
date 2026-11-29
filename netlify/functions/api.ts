import { studyService } from '../../server/studyService.js';
import { orchestrator } from '../../server/providers/orchestrator.js';
import { verifyFirebaseIdToken } from '../../server/auth/firebaseTokenVerifier.js';

interface HandlerEvent {
  path: string;
  httpMethod: string;
  headers: Record<string, string | undefined>;
  body: string | null;
}

const ALLOWED_LOCAL_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'https://oryqen.netlify.app',
]);

function resolveAllowedOrigin(rawOrigin?: string): string | null {
  if (!rawOrigin) return null;
  if (ALLOWED_LOCAL_ORIGINS.has(rawOrigin)) return rawOrigin;

  const envUrls = [process.env.URL, process.env.DEPLOY_PRIME_URL, process.env.ALLOWED_ORIGIN]
    .filter((u): u is string => Boolean(u))
    .map(u => u.replace(/\/$/, ''));
  if (envUrls.includes(rawOrigin)) return rawOrigin;

  try {
    const parsed = new URL(rawOrigin);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname.endsWith('.netlify.app') || parsed.hostname.endsWith('.run.app'))
    ) {
      return rawOrigin;
    }
  } catch {
    return null;
  }

  return null;
}

function buildCorsHeaders(event: HandlerEvent): Record<string, string> {
  const rawOrigin = event.headers.origin || event.headers.Origin;
  const allowedOrigin = resolveAllowedOrigin(rawOrigin);

  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-product-id, x-student-email',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json',
    Vary: 'Origin',
  };

  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }

  return headers;
}

function validateImagePayload(imageBase64?: string, mimeType?: string): string | null {
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return 'Valid base64 image data is required.';
  }
  if (imageBase64.length > 14_000_000) {
    return 'Image file exceeds the maximum allowed upload size (10 MB).';
  }
  if (mimeType && !/^image\/(png|jpeg|jpg|webp|gif)$/i.test(mimeType)) {
    return 'Unsupported image format. Please upload PNG, JPEG, or WebP.';
  }
  return null;
}

export const handler = async (event: HandlerEvent) => {
  const headers = buildCorsHeaders(event);

  if (event.httpMethod === 'OPTIONS') {
    const rawOrigin = event.headers.origin || event.headers.Origin;
    if (rawOrigin && !headers['Access-Control-Allow-Origin']) {
      return { statusCode: 403, headers, body: JSON.stringify({ success: false, error: 'Origin not allowed' }) };
    }
    return { statusCode: 204, headers, body: '' };
  }

  // Optional Firebase ID token verification (reject invalid/tampered Bearer tokens)
  const authHeader = event.headers.authorization || event.headers.Authorization;
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const token = match ? match[1].trim() : '';
    const verified = token ? await verifyFirebaseIdToken(token) : null;
    if (!verified) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({
          success: false,
          error: 'Invalid or expired Firebase authentication token.',
          code: 'AUTH_INVALID_TOKEN',
        }),
      };
    }
  }

  // Parse path (e.g. /api/chat or /.netlify/functions/api/chat)
  const cleanPath = event.path.replace(/^\/\.netlify\/functions\/api/, '').replace(/^\/api/, '');

  try {
    if (event.httpMethod === 'GET' && (cleanPath === '/providers/status' || cleanPath === 'providers/status')) {
      const status = orchestrator.getStatus();
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true, status }),
      };
    }

    if (event.httpMethod === 'GET' && (cleanPath === '/health' || cleanPath === 'health')) {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ status: 'ok', name: 'ORYQEN STUDY AI Netlify Function' }),
      };
    }

    const payload = event.body ? JSON.parse(event.body) : {};

    if (event.httpMethod === 'POST') {
      if (cleanPath === '/chat' || cleanPath === 'chat') {
        if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
          return { statusCode: 400, headers, body: JSON.stringify({ success: false, error: 'Valid messages array is required.' }) };
        }
        const response = await studyService.chat(payload);
        return { statusCode: 200, headers, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/solve-photo' || cleanPath === 'solve-photo') {
        const imgErr = validateImagePayload(payload.imageBase64, payload.mimeType);
        if (imgErr) {
          return { statusCode: 400, headers, body: JSON.stringify({ success: false, error: imgErr }) };
        }
        const response = await studyService.solvePhoto(payload);
        return { statusCode: 200, headers, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/generate-exam' || cleanPath === 'generate-exam') {
        const response = await studyService.generateExamPaper(payload);
        return { statusCode: 200, headers, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/evaluate-answer' || cleanPath === 'evaluate-answer') {
        const response = await studyService.evaluateSubjectiveAnswer(payload);
        return { statusCode: 200, headers, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/analyze-doc' || cleanPath === 'analyze-doc') {
        const response = await studyService.analyzeDocument(payload);
        return { statusCode: 200, headers, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/study-generator/generate' || cleanPath === 'study-generator/generate') {
        if (!payload?.sourceMode) {
          return { statusCode: 400, headers, body: JSON.stringify({ success: false, error: 'Valid study generator payload is required.' }) };
        }
        const response = await studyService.generateStudyPack(payload);
        return { statusCode: 200, headers, body: JSON.stringify({ success: true, data: response }) };
      }

      if (cleanPath === '/study-generator/ocr' || cleanPath === 'study-generator/ocr') {
        const imgErr = validateImagePayload(payload.imageBase64, payload.mimeType);
        if (imgErr) {
          return { statusCode: 400, headers, body: JSON.stringify({ success: false, error: imgErr }) };
        }
        const prompt = `You are ORYQEN STUDY AI's High-Precision Document OCR Engine.
Transcribe all readable text, formulas, headings, bullet points, and diagram labels from this study document or handwritten notes page.
${payload.pageNumber ? `Target: Page ${payload.pageNumber}` : ''}
Output clean Markdown with LaTeX for equations.`;
        const ocrResponse = await orchestrator.executeVision(
          prompt,
          payload.imageBase64,
          payload.mimeType || 'image/jpeg'
        );
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({ success: true, text: ocrResponse.content, providerUsed: ocrResponse.providerUsed }),
        };
      }

      if (cleanPath === '/generate-study-schedule' || cleanPath === 'generate-study-schedule') {
        const response = await studyService.generateStudySchedule(payload);
        return { statusCode: 200, headers, body: JSON.stringify({ success: true, data: response }) };
      }
    }

    return {
      statusCode: 404,
      headers,
      body: JSON.stringify({
        success: false,
        error: `Endpoint not found on Netlify Function: ${cleanPath}. Billing/Family endpoints require the full Node/Cloud Run backend.`,
      }),
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Netlify Function Error';
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ success: false, error: message }),
    };
  }
};
