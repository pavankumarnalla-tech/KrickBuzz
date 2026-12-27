import { Router } from 'express';
import {
  getPushStatus,
  getVapidPublicKey,
  subscribePush,
  unsubscribePush,
} from '../controllers/push.controller.js';
import { authenticate } from '../middleware/auth.middleware.js';

const router = Router();

router.get('/vapid-public-key', getVapidPublicKey);
router.get('/status', authenticate, getPushStatus);
router.post('/subscribe', authenticate, subscribePush);
router.post('/unsubscribe', authenticate, unsubscribePush);

export default router;
