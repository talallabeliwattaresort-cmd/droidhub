import type { Request, Response, NextFunction } from 'express';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const BOOTSTRAPPED_ADMIN_EMAILS = new Set<string>(['talallabeliwattaresort@gmail.com']);

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

export const adminAuth = getAuth(adminApp);

export interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
  driveAccessToken?: string;
}

export async function requireVerifiedAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Missing bearer token.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'Verified email required for administrator access.' });
      return;
    }

    const email = (decoded.email || '').toLowerCase();
    if (!BOOTSTRAPPED_ADMIN_EMAILS.has(email)) {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }

    req.user = decoded;
    const driveHeader = req.headers['x-drive-token'];
    if (typeof driveHeader === 'string' && driveHeader.trim().length > 0) {
      req.driveAccessToken = driveHeader.trim();
    }
    next();
  } catch (err) {
    console.error('Firebase ID token verification failed:', err);
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}
