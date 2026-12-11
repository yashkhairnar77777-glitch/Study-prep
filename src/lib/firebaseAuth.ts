import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  reload,
  signOut as firebaseSignOut,
  updateProfile,
  onAuthStateChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  UserProfile,
  Conversation,
  Flashcard,
  SavedNote,
  MockTestAttempt,
  StudyTask,
  TopicStatus,
  GoalSnapshot,
} from '../types';

// Initialize Firebase App
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Initialize Firebase Auth
export const auth = getAuth(app);

// Initialize Firestore (with specific databaseId if provided in config)
const firestoreDbId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;
export const db = firestoreDbId ? getFirestore(app, firestoreDbId) : getFirestore(app);

// Configure Google Auth Provider
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

function mapFirebaseAuthError(error: unknown, fallbackMessage: string): Error {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code || '')
    : '';

  switch (code) {
    case 'auth/popup-blocked':
      return new Error('Sign-in popup was blocked by your browser. Please allow popups for this site or use Email/Password login.');
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return new Error('Google sign-in was cancelled.');
    case 'auth/email-already-in-use':
      return new Error('An account with this email already exists. Please sign in instead.');
    case 'auth/weak-password':
      return new Error('Password should be at least 6 characters long.');
    case 'auth/invalid-email':
      return new Error('Please enter a valid email address.');
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return new Error('Invalid email or password. Please verify and try again.');
    case 'auth/too-many-requests':
      return new Error('Too many failed attempts. Please reset your password or try again in a few minutes.');
    case 'auth/network-request-failed':
      return new Error('Network error while connecting to authentication service. Please check your internet connection.');
    case 'auth/user-disabled':
      return new Error('This account has been disabled. Please contact support.');
    default:
      return new Error(fallbackMessage);
  }
}

/**
 * Sign in with Google using authentic Google popup flow.
 */
export const signInWithGoogle = async (): Promise<FirebaseUser> => {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (error: unknown) {
    throw mapFirebaseAuthError(error, 'Google Sign-In could not be completed. Please try again.');
  }
};

/**
 * Sign up with real Email and Password.
 */
export const signUpWithEmail = async (
  email: string,
  password: string,
  displayName: string
): Promise<FirebaseUser> => {
  try {
    const userCredential = await createUserWithEmailAndPassword(
      auth,
      email.trim(),
      password
    );
    const user = userCredential.user;

    if (displayName.trim()) {
      await updateProfile(user, {
        displayName: displayName.trim(),
      });
    }

    return user;
  } catch (error: unknown) {
    throw mapFirebaseAuthError(error, 'Failed to create account. Please try again.');
  }
};

/**
 * Sign in with real Email and Password.
 */
export const signInWithEmail = async (
  email: string,
  password: string
): Promise<FirebaseUser> => {
  try {
    const userCredential = await signInWithEmailAndPassword(
      auth,
      email.trim(),
      password
    );
    return userCredential.user;
  } catch (error: unknown) {
    throw mapFirebaseAuthError(error, 'Failed to sign in. Please verify your credentials.');
  }
};

/**
 * Send password reset email.
 */
export const sendResetPasswordEmail = async (email: string): Promise<void> => {
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (error: unknown) {
    throw mapFirebaseAuthError(error, 'Failed to send password reset email. Please try again.');
  }
};

/**
 * Sign out from Firebase session.
 */
export const signOutUser = async (): Promise<void> => {
  try {
    await firebaseSignOut(auth);
  } catch {
    throw new Error('Failed to sign out cleanly.');
  }
};

/**
 * Subscribe to Firebase auth state changes.
 */
export const subscribeToAuth = (
  callback: (user: FirebaseUser | null) => void
) => {
  return onAuthStateChanged(auth, callback);
};

/**
 * Retrieve the current Firebase ID token for verified backend calls.
 */
export const getFirebaseIdToken = async (forceRefresh = false): Promise<string | null> => {
  try {
    const user = auth.currentUser;
    if (!user) return null;
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
};

/**
 * Send a Firebase verification email to the currently signed-in unverified user.
 */
export const resendVerificationEmail = async (): Promise<void> => {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in first to verify your email address.');
  }
  if (user.emailVerified) {
    return;
  }
  try {
    await sendEmailVerification(user);
  } catch (error: unknown) {
    throw mapFirebaseAuthError(error, 'Could not send verification email right now. Please try again later.');
  }
};

/**
 * Reload the active Firebase user record to refresh emailVerified and session claims.
 */
export const reloadCurrentFirebaseUser = async (): Promise<FirebaseUser | null> => {
  try {
    const user = auth.currentUser;
    if (!user) return null;
    await reload(user);
    return auth.currentUser;
  } catch {
    return auth.currentUser;
  }
};

// ==========================================
// REAL CLOUD DATA SYNCHRONIZATION WITH FIRESTORE
// ==========================================

export interface UserCloudData {
  profile?: Partial<UserProfile>;
  conversations?: Conversation[];
  flashcards?: Flashcard[];
  notes?: SavedNote[];
  mockTests?: MockTestAttempt[];
  tasks?: StudyTask[];
  topicProgress?: Record<string, TopicStatus>;
  goalSnapshots?: Record<string, GoalSnapshot>;
  updatedAt?: number;
}

/**
 * Save / sync student data to their real cloud Firestore document.
 */
export const syncToFirestore = async (
  userId: string,
  data: UserCloudData
): Promise<void> => {
  try {
    if (!userId) return;
    const userDocRef = doc(db, 'users', userId);
    await setDoc(
      userDocRef,
      {
        ...data,
        updatedAt: Date.now(),
        lastSync: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // Non-blocking cloud save failure suppressed from console
  }
};

/**
 * Load student cloud data from Firestore.
 */
export const loadFromFirestore = async (
  userId: string
): Promise<UserCloudData | null> => {
  try {
    if (!userId) return null;
    const userDocRef = doc(db, 'users', userId);
    const snap = await getDoc(userDocRef);
    if (snap.exists()) {
      return snap.data() as UserCloudData;
    }
    return null;
  } catch {
    return null;
  }
};

// Aliases for compatibility
export const googleSignIn = signInWithGoogle;
export const logout = signOutUser;
