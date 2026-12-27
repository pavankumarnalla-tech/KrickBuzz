import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientSrcDir = path.resolve(__dirname, '../src');

test('Navbar and Footer link to Home, Live Match, and dedicated Predictions', () => {
  const navbar = fs.readFileSync(path.join(clientSrcDir, 'components/layout/Navbar.jsx'), 'utf8');
  const footer = fs.readFileSync(path.join(clientSrcDir, 'components/layout/Footer.jsx'), 'utf8');

  assert.doesNotMatch(navbar, /\/real-matches/);
  assert.doesNotMatch(footer, /\/real-matches/);
  assert.match(navbar, /\/match\/demo/);
  assert.match(navbar, /\/predictions/);
  assert.match(navbar, /Mobile quick navigation/);
  assert.match(footer, /\/match\/demo/);
  assert.match(footer, /\/predictions/);
});

test('AppRoutes mounts /predictions and PredictionsPage exists', () => {
  const routes = fs.readFileSync(path.join(clientSrcDir, 'routes/AppRoutes.jsx'), 'utf8');
  assert.match(routes, /PredictionsPage/);
  assert.match(routes, /path="\/predictions"/);
  assert.doesNotMatch(routes, /RealMatchesPage|\/real-matches/);
  assert.equal(fs.existsSync(path.join(clientSrcDir, 'pages/PredictionsPage.jsx')), true);
});

test('LandingPage authenticated secondary CTA points to /predictions and guest CTA points to /signup', () => {
  const landing = fs.readFileSync(path.join(clientSrcDir, 'pages/LandingPage.jsx'), 'utf8');
  assert.match(landing, /to:\s*'\/predictions'/);
  assert.match(landing, /to:\s*'\/signup'/);
});

test('PredictionsPage reuses PredictionsPanel and LeaderboardPanel while MatchDemoPage removes duplicate predictions UI', () => {
  const predPage = fs.readFileSync(path.join(clientSrcDir, 'pages/PredictionsPage.jsx'), 'utf8');
  const demoPage = fs.readFileSync(path.join(clientSrcDir, 'pages/MatchDemoPage.jsx'), 'utf8');

  assert.match(predPage, /<PredictionsPanel/);
  assert.match(predPage, /<LeaderboardPanel/);
  assert.match(predPage, /fetchMyPredictions\('demo'\)/);
  assert.match(predPage, /fetchLeaderboard\('demo'\)/);

  assert.doesNotMatch(demoPage, /<PredictionsPanel/);
  assert.doesNotMatch(demoPage, /<LeaderboardPanel/);
});
