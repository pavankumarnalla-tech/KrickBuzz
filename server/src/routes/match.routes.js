import { Router } from 'express';
import {
  getMatchSnapshot,
  startSimulation,
  stopSimulation,
} from '../controllers/match.controller.js';
import {
  getLeaderboard,
  listMyPredictions,
  submitPrediction,
} from '../controllers/prediction.controller.js';
import { getMatchChat, postMatchChat } from '../controllers/chat.controller.js';
import {
  askMatch,
  askMatchStream,
  clearAskConversation,
  getAskConversation,
  getCommentaries,
} from '../controllers/ai.controller.js';
import { authenticate, requireAdmin } from '../middleware/auth.middleware.js';
import { chatRateLimit } from '../middleware/rateLimit.middleware.js';

const router = Router();

router.get('/:id', getMatchSnapshot);
router.post('/:id/simulate/start', authenticate, requireAdmin, startSimulation);
router.post('/:id/simulate/stop', authenticate, requireAdmin, stopSimulation);
router.post('/:id/predictions', authenticate, submitPrediction);
router.get('/:id/predictions', authenticate, listMyPredictions);
router.get('/:id/leaderboard', getLeaderboard);
router.get('/:id/chat', getMatchChat);
router.post('/:id/chat', authenticate, chatRateLimit, postMatchChat);
router.get('/:id/commentaries', getCommentaries);
router.post('/:id/ask', authenticate, askMatch);
router.post('/:id/ask/stream', authenticate, askMatchStream);
router.get('/:id/ask/history', authenticate, getAskConversation);
router.delete('/:id/ask/history', authenticate, clearAskConversation);

export default router;
