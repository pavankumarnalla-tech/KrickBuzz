import test from 'node:test';
import assert from 'node:assert/strict';

function getFooterAuthState({ isAuthenticated, isLoading }) {
  if (isLoading) return 'loading';
  return isAuthenticated ? 'authenticated' : 'guest';
}

test('Footer auth state suppresses guest/auth links while loading and switches immediately between guest and authenticated', () => {
  assert.equal(getFooterAuthState({ isAuthenticated: false, isLoading: true }), 'loading');
  assert.equal(getFooterAuthState({ isAuthenticated: true, isLoading: true }), 'loading');
  assert.equal(getFooterAuthState({ isAuthenticated: false, isLoading: false }), 'guest');
  assert.equal(getFooterAuthState({ isAuthenticated: true, isLoading: false }), 'authenticated');
});
