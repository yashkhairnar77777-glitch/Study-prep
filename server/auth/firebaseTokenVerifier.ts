import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: VerifiedFirebaseUser | null;
    }
  }
}

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

function readConfigProjectId(): string | null {
  try {
    const configPath = process.env.FIREBASE_APPLET_CONFIG_PATH
      ? path.resolve(process.env.FIREBASE_APPLET_CONFIG_PATH)
      : path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      if (
        typeof parsed?.projectId === 'string' &&
        parsed.projectId.trim() &&
        parsed.projectId.trim() !== 'remixed-project-id'
      ) {
        return parsed.projectId.trim();
      }
    }
  } catch (err) {
    console.warn('[FirebaseTokenVerifier] Could not read firebase-applet-config.json:', err);
  }
  return null;
}

export function getFirebaseProjectId(): string | null {
  const envProjectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  if (envProjectId) return envProjectId;
  return readConfigProjectId();
}

export function isFirebaseVerificationConfigured(): boolean {
  return Boolean(getFirebaseProjectId());
}

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CertCache | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && now < certCache.expiresAt) {
    return certCache.certs;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(FIREBASE_CERTS_URL, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Failed to fetch Firebase public keys: HTTP ${res.status}`);
    }
    const certs = (await res.json()) as Record<string, string>;
    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSeconds = maxAgeMatch ? Math.max(60, parseInt(maxAgeMatch[1], 10)) : 3600;
    certCache = {
      certs,
      expiresAt: now + maxAgeSeconds * 1000,
    };
    return certs;
  } finally {
    clearTimeout(timeout);
  }
}

function decodeBase64UrlJson<T = Record<string, any>>(segment: string): T | null {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4;
    const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
    const jsonStr = Buffer.from(padded, 'base64').toString('utf-8');
    return JSON.parse(jsonStr) as T;
  } catch {
    return null;
  }
}

/**
 * Cryptographically verifies a Firebase ID Token (RS256) against Google's official x509 certs.
 * Uses no IAM roles or service-account keys — safe for Starter Tier and production Cloud Run alike.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser | null> {
  if (!idToken || typeof idToken !== 'string') return null;
  const parts = idToken.trim().split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<Record<string, any>>(payloadB64);

  if (!header || !payload) return null;
  if (header.alg !== 'RS256' || !header.kid) return null;

  const projectId = getFirebaseProjectId();
  if (!projectId) return null;
  const nowSec = Math.floor(Date.now() / 1000);

  if (payload.aud !== projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) return null;

  const certs = await getGooglePublicCerts();
  const pem = certs[header.kid];
  if (!pem) {
    // Refresh certs once on unknown kid (key rotation)
    certCache = null;
    const refreshed = await getGooglePublicCerts();
    const refreshedPem = refreshed[header.kid];
    if (!refreshedPem) return null;
    return verifySignatureAndExtract(headerB64, payloadB64, signatureB64, refreshedPem, payload);
  }

  return verifySignatureAndExtract(headerB64, payloadB64, signatureB64, pem, payload);
}

function verifySignatureAndExtract(
  headerB64: string,
  payloadB64: string,
  signatureB64: string,
  pem: string,
  payload: Record<string, any>
): VerifiedFirebaseUser | null {
  try {
    const signingInput = `${headerB64}.${payloadB64}`;
    const sigNormalized = signatureB64.replace(/-/g, '+').replace(/_/g, '/');
    const pad = sigNormalized.length % 4;
    const sigPadded = pad ? sigNormalized + '='.repeat(4 - pad) : sigNormalized;
    const signatureBuf = Buffer.from(sigPadded, 'base64');

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(signingInput);
    verifier.end();

    const valid = verifier.verify(pem, signatureBuf);
    if (!valid) return null;

    const email = typeof payload.email === 'string' ? payload.email.toLowerCase().trim() : '';
    if (!email) return null;

    return {
      uid: payload.sub,
      email,
      emailVerified: Boolean(payload.email_verified),
      name: typeof payload.name === 'string' ? payload.name : undefined,
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/**
 * Attaches verified Firebase user when Authorization header is present.
 * Rejects explicitly malformed/invalid Bearer tokens with 401.
 */
export async function attachOptionalFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    req.authUser = null;
    next();
    return;
  }

  try {
    const user = await verifyFirebaseIdToken(token);
    if (!user) {
      res.status(401).json({
        success: false,
        error: 'Invalid or expired authentication session. Please sign in again.',
        code: 'AUTH_INVALID_TOKEN',
      });
      return;
    }
    req.authUser = user;
    next();
  } catch {
    res.status(401).json({
      success: false,
      error: 'Authentication verification unavailable. Please try again.',
      code: 'AUTH_VERIFICATION_FAILED',
    });
  }
}

/**
 * Enforces a verified Firebase ID token. Used for multi-account Family Plan and sensitive user mutations.
 */
export function requireVerifiedFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.authUser) {
    res.status(401).json({
      success: false,
      error: 'Google or Email sign-in verification is required for this operation.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }
  next();
}
