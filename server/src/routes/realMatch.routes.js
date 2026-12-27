import { Router } from 'express';
import {
  getDelayedRealMatch,
  getRealMatch,
  getRealQuotaStatus,
  getRealSchedulerStatus,
  getRealScorecard,
  listRealFixtures,
} from '../controllers/realMatch.controller.js';

const router = Router();

router.get('/fixtures', listRealFixtures);
router.get('/quota/status', getRealQuotaStatus);
router.get('/scheduler/status', getRealSchedulerStatus);
router.get('/:id/delayed', getDelayedRealMatch);
router.get('/:id', getRealMatch);
router.get('/:id/scorecard', getRealScorecard);

export default router;
