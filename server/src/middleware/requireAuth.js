// Express auth middleware: verifies the Bearer token with Supabase Auth on every
// protected route. Never trusts decoded-only JWTs or client-supplied user IDs.
export function createRequireAuth({ verifyToken } = {}) {
  return async function requireAuth(req, res, next) {
    if (typeof verifyToken !== 'function') {
      return res.status(503).json({ error: 'Authentication is not configured on the server.' });
    }
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Sign in required.' });
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      return res.status(401).json({ error: 'Sign in required.' });
    }
    try {
      const user = await verifyToken(token);
      if (!user?.id) {
        return res.status(401).json({ error: 'Invalid or expired session token.' });
      }
      req.user = { id: user.id };
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired session token.' });
    }
  };
}
