import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';

/**
 * Verifies a JWT access token and returns the active user record.
 * Throws an Error with `statusCode` when missing, invalid, expired, or misconfigured.
 */
export async function verifyAccessToken(token) {
  if (!token) {
    const err = new Error('Authentication token is missing.');
    err.statusCode = 401;
    throw err;
  }

  if (!env.jwtSecret) {
    const err = new Error('Authentication is not configured on the server.');
    err.statusCode = 500;
    throw err;
  }

  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret);
  } catch {
    const err = new Error('Invalid or expired authentication token.');
    err.statusCode = 401;
    throw err;
  }

  if (!payload?.sub) {
    const err = new Error('Invalid authentication token.');
    err.statusCode = 401;
    throw err;
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
    },
  });

  if (!user) {
    const err = new Error('Authenticated user no longer exists.');
    err.statusCode = 401;
    throw err;
  }

  return user;
}

/**
 * Verifies the Bearer JWT in the Authorization header and attaches
 * safe user details to req.user.
 */
export const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Authentication token is missing.',
      });
    }

    const token = authHeader.slice(7).trim();
    const user = await verifyAccessToken(token);
    req.user = user;
    return next();
  } catch (err) {
    const statusCode = err?.statusCode || 401;
    return res.status(statusCode).json({
      error: statusCode === 500 ? 'Internal Server Error' : 'Unauthorized',
      message: err?.message || 'Invalid or expired authentication token.',
    });
  }
};

/**
 * Role-based authorization middleware factory.
 */
export const requireRole = (...allowedRoles) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Authentication is required.',
    });
  }

  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'You do not have permission to access this resource.',
    });
  }

  return next();
};

export const requireAdmin = requireRole('ADMIN');
