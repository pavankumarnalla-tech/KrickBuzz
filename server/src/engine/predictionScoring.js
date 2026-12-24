export const VALID_BUCKETS = ['0-5', '6-10', '11+'];

export function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function calculatePredictionPoints(predictedBucket, actualRuns) {
  const predictedIdx = VALID_BUCKETS.indexOf(predictedBucket);
  if (predictedIdx === -1) return 0;

  const actualBucket = getBucketForRuns(actualRuns);
  const actualIdx = VALID_BUCKETS.indexOf(actualBucket);

  const diff = Math.abs(predictedIdx - actualIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

/**
 * Determines whether a target (innings, over) in the active cycle has already started or finished.
 */
export function hasOverStarted(balls, matchState, targetInnings, targetOver) {
  if (matchState.status === 'COMPLETED') {
    return true;
  }
  const activeCycle = matchState.cycleNumber ?? 1;

  if (targetInnings < matchState.innings) {
    return true;
  }
  if (targetInnings === matchState.innings) {
    const currentOver = Math.floor(
      matchState.legalBalls / (matchState.config?.ballsPerOver ?? 6)
    );
    if (targetOver < currentOver) {
      return true;
    }
    if (
      balls.some(
        (b) =>
          (b.cycleNumber ?? 1) === activeCycle &&
          b.innings === targetInnings &&
          b.over === targetOver
      )
    ) {
      return true;
    }
  }
  return false;
}
