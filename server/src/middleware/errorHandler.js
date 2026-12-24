/**
 * Handles requests to undefined routes.
 */
export const notFoundHandler = (req, res, _next) => {
  res.status(404).json({
    error: 'Not Found',
    message: `Route ${req.method} ${req.originalUrl} does not exist`,
  });
};

const DB_CONNECTION_ERROR_CODES = new Set(['P1001', 'P1002', 'P1017', 'P2024']);

/**
 * Centralized Express error-handling middleware.
 */
export const errorHandler = (err, _req, res, _next) => {
  if (process.env.NODE_ENV !== 'production') {
    console.error('[Server Error]', err);
  }

  if (
    DB_CONNECTION_ERROR_CODES.has(err?.code) ||
    err?.name === 'PrismaClientInitializationError'
  ) {
    return res.status(503).json({
      error: 'Service Unavailable',
      message: 'Database connection timed out. Please try again in a moment.',
    });
  }

  const statusCode = err.statusCode || 500;
  const message = err.message || 'Internal Server Error';

  res.status(statusCode).json({
    error: statusCode >= 500 ? 'Internal Server Error' : 'Request Error',
    message,
  });
};
