import jwt from 'jsonwebtoken';
const SECRET = process.env.JWT_SECRET || 'dev-only-secret';
export const sign = (id) => jwt.sign({ id }, SECRET, { expiresIn: '7d' });
export const verify = (t) => jwt.verify(t, SECRET).id;
export const requireAuth = (req, res, next) => {
  try { req.uid = verify((req.headers.authorization || '').replace('Bearer ', '')); next(); }
  catch { res.status(401).json({ message: 'Your session expired. Please sign in again.' }); }
};
