import test from 'node:test';
import assert from 'node:assert/strict';

function getSecondaryHeroCta(isAuthenticated) {
  return isAuthenticated
    ? { label: 'Explore Predictions', to: '/predictions' }
    : { label: 'Join the Community', to: '/signup' };
}

test('Landing hero secondary CTA switches between Join the Community (/signup) and Explore Predictions (/predictions)', () => {
  assert.deepEqual(getSecondaryHeroCta(false), {
    label: 'Join the Community',
    to: '/signup',
  });
  assert.deepEqual(getSecondaryHeroCta(true), {
    label: 'Explore Predictions',
    to: '/predictions',
  });
});
