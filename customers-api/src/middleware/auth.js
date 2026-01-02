import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';

dotenv.config();

const JWT_SECRET = process.env.JWT_SECRET || 'secret';
const SERVICE_TOKEN = process.env.SERVICE_TOKEN || 'internal-secret';

/**
 * Middleware to authenticate requests using JWT. The token must be provided in
 * the Authorization header as `Bearer <token>`. If the token is invalid
 * or missing, a 401 Unauthorized error is returned. This middleware is
 * intended for endpoints that require user authentication.
 */
export function authenticate(req, res, next) {
  const authHeader = req.headers['authorization'];
  if (!authHeader) {
    return res.status(401).json({ error: 'Authorization header missing' });
  }
  const [type, token] = authHeader.split(' ');
  if (type !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Invalid authorization format' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/**
 * Middleware to authenticate internal requests using a static service token.
 * The token must be provided in the Authorization header as
 * `Bearer <SERVICE_TOKEN>`. If the token does not match, a 401 error is
 * returned. This middleware is used for internal communication between
 * services to avoid exposing customer information to external clients.
 */
export function authenticateInternal(req, res, next) {
  const authHeader = req.headers['authorization'];
  if (!authHeader) {
    return res.status(401).json({ error: 'Authorization header missing' });
  }
  const [type, token] = authHeader.split(' ');
  if (type !== 'Bearer' || token !== SERVICE_TOKEN) {
    return res.status(401).json({ error: 'Invalid service token' });
  }
  next();
}