import { asyncHandler } from '../utils/asyncHandler.js';
import {
  getDelayedRealMatchView,
  getHighlightlyQuotaStatus,
  getRealFixtures,
  getRealMatchDetails,
  getRealMatchScorecard,
} from '../services/highlightly.service.js';
import { getHighlightlySchedulerStatus } from '../services/highlightlyScheduler.service.js';

export const listRealFixtures = asyncHandler(async (req, res) => {
  const { date, countryCode, limit } = req.query;
  const result = await getRealFixtures({ date, countryCode, limit });
  return res.status(200).json(result);
});

export const getRealMatch = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await getRealMatchDetails(id);
  return res.status(200).json(result);
});

export const getDelayedRealMatch = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await getDelayedRealMatchView(id);
  return res.status(200).json(result);
});

export const getRealScorecard = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await getRealMatchScorecard(id);
  return res.status(200).json(result);
});

export const getRealQuotaStatus = asyncHandler(async (_req, res) => {
  const keys = await getHighlightlyQuotaStatus();
  return res.status(200).json({ provider: 'Highlightly', keys });
});

export const getRealSchedulerStatus = asyncHandler(async (_req, res) => {
  const status = await getHighlightlySchedulerStatus();
  return res.status(200).json(status);
});
