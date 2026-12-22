import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';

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
    if (!token) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Authentication token is missing.',
      });
    }

    if (!env.jwtSecret) {
      return res.status(500).json({
        error: 'Internal Server Error',
        message: 'Authentication is not configured on the server.',
      });
    }

    const payload = jwt.verify(token, env.jwtSecret);
    if (!payload?.sub) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Invalid authentication token.',
      });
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
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Authenticated user no longer exists.',
      });
    }

    req.user = user;
    return next();
  } catch (_err) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Invalid or expired authentication token.',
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
