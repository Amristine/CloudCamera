import type { Request, Response, NextFunction } from 'express';
import { createClient } from '@supabase/supabase-js';
import { config } from './config.js';

const authClient = createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false,
  },
});

export type AuthenticatedRequest = Request & {
  userId?: string;
};

export async function requireUser(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  const authorization = req.header('authorization');
  const match = authorization?.match(/^Bearer\\s+(.+)$/i);

  if (!match) {
    res.status(401).json({ error: 'Missing bearer access token.' });
    return;
  }

  try {
    const { data, error } = await authClient.auth.getUser(match[1]);

    if (error || !data.user) {
      res.status(401).json({ error: 'Invalid or expired access token.' });
      return;
    }

    req.userId = data.user.id;
    next();
  } catch {
    res.status(401).json({ error: 'Could not verify access token.' });
  }
}
