import { Router } from 'express';
import { getCurrentUser, login, signup } from '../controllers/auth.controller.js';
import { authenticate, requireAdmin } from '../middleware/auth.middleware.js';

const router = Router();

router.post('/signup', signup);
router.post('/login', login);
router.get('/me', authenticate, getCurrentUser);
router.get('/admin-check', authenticate, requireAdmin, (req, res) => {
  res.status(200).json({
    status: 'ok',
    role: req.user.role,
  });
});

export default router;
