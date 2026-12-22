import { Router } from 'express';
import { getMatchSnapshot } from '../controllers/match.controller.js';

const router = Router();

router.get('/:id', getMatchSnapshot);

export default router;
