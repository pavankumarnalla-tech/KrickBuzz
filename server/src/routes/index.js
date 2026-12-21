import { Router } from 'express';
import healthRoutes from './health.routes.js';

const router = Router();

// Phase 1 active endpoints
router.use('/health', healthRoutes);

/**
 * Planned modular route mounts (to be implemented in subsequent phases):
 * - /api/auth
 * - /api/matches
 * - /api/matches/:id/predictions
 * - /api/matches/:id/leaderboard
 * - /api/matches/:id/chat
 * - /api/matches/:id/ask
 */

export default router;
