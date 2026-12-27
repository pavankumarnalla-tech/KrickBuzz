import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientSrcDir = path.resolve(__dirname, '../src');

test('Navbar and Footer do not link to /predictions', () => {
  const navbar = fs.readFileSync(path.join(clientSrcDir, 'components/layout/Navbar.jsx'), 'utf8');
  const footer = fs.readFileSync(path.join(clientSrcDir, 'components/layout/Footer.jsx'), 'utf8');

  assert.doesNotMatch(navbar, /\/predictions/);
  assert.doesNotMatch(footer, /\/predictions/);
  assert.match(navbar, /\/match\/demo/);
  assert.match(navbar, /\/real-matches/);
});

test('AppRoutes removes /predictions and PredictionsPage file is removed', () => {
  const routes = fs.readFileSync(path.join(clientSrcDir, 'routes/AppRoutes.jsx'), 'utf8');
  assert.doesNotMatch(routes, /PredictionsPage/);
  assert.doesNotMatch(routes, /path="\/predictions"/);
  assert.equal(fs.existsSync(path.join(clientSrcDir, 'pages/PredictionsPage.jsx')), false);
});

test('LandingPage authenticated secondary CTA points to /real-matches instead of /predictions', () => {
  const landing = fs.readFileSync(path.join(clientSrcDir, 'pages/LandingPage.jsx'), 'utf8');
  assert.doesNotMatch(landing, /\/predictions/);
  assert.match(landing, /to:\s*'\/real-matches'/);
});

test('MatchDemoPage integrates PredictionsPanel and LeaderboardPanel for demo match', () => {
  const demoPage = fs.readFileSync(path.join(clientSrcDir, 'pages/MatchDemoPage.jsx'), 'utf8');
  assert.match(demoPage, /<PredictionsPanel/);
  assert.match(demoPage, /<LeaderboardPanel/);
  assert.match(demoPage, /fetchMyPredictions\('demo'\)/);
  assert.match(demoPage, /fetchLeaderboard\('demo'\)/);
});
