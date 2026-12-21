/**
 * Health check controller.
 * Returns HTTP 200 with { status: "ok" } without requiring a database connection.
 */
export const getHealth = (_req, res) => {
  res.status(200).json({ status: 'ok' });
};
