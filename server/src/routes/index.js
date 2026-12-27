import { Router } from 'express';
import healthRoutes from './health.routes.js';
import authRoutes from './auth.routes.js';
import matchRoutes from './match.routes.js';
import realMatchRoutes from './realMatch.routes.js';

const router = Router();

// Active endpoints
router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/matches', matchRoutes);
router.use('/real-matches', realMatchRoutes);

/**
 * Planned modular route mounts (to be implemented in subsequent phases):
 * - /api/matches/:id/predictions
 * - /api/matches/:id/leaderboard
 * - /api/matches/:id/chat
 * - /api/matches/:id/ask
 */

export default router;
