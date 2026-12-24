import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { stopDemoSimulator } from '../src/engine/matchSimulator.js';

let server;
let baseUrl;
const createdEmails = [];

async function signupAndLogin(name, email, role = 'USER') {
  createdEmails.push(email);
  const password = 'StrongPassword123';

  const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  assert.equal(signupRes.status, 201);

  if (role === 'ADMIN') {
    await prisma.user.update({
      where: { email },
      data: { role: 'ADMIN' },
    });
  }

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(loginRes.status, 200);
  return loginRes.json();
}

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  stopDemoSimulator();
  if (createdEmails.length > 0) {
    await prisma.user.deleteMany({
      where: { email: { in: createdEmails } },
    });
  }
  await prisma.$disconnect();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Admin-only simulator start/stop endpoints enforce 401/403/404, prevent duplicate instances, and control simulator state', async () => {
  // Unauthenticated -> 401
  const unauthStart = await fetch(`${baseUrl}/api/matches/demo/simulate/start`, {
    method: 'POST',
  });
  assert.equal(unauthStart.status, 401);

  const unauthStop = await fetch(`${baseUrl}/api/matches/demo/simulate/stop`, {
    method: 'POST',
  });
  assert.equal(unauthStop.status, 401);

  const ts = Date.now();
  const normalUser = await signupAndLogin('FanUser', `sim.user.${ts}@example.com`, 'USER');
  const adminUser = await signupAndLogin('AdminUser', `sim.admin.${ts}@example.com`, 'ADMIN');

  // Non-admin USER -> 403
  const userStart = await fetch(`${baseUrl}/api/matches/demo/simulate/start`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${normalUser.token}` },
  });
  assert.equal(userStart.status, 403);

  const userStop = await fetch(`${baseUrl}/api/matches/demo/simulate/stop`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${normalUser.token}` },
  });
  assert.equal(userStop.status, 403);

  // Invalid match ID -> 404
  const invalidStart = await fetch(`${baseUrl}/api/matches/nonexistent-999/simulate/start`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminUser.token}` },
  });
  assert.equal(invalidStart.status, 404);

  // Admin starts simulator -> 200
  const adminStart1 = await fetch(`${baseUrl}/api/matches/demo/simulate/start`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminUser.token}` },
  });
  assert.equal(adminStart1.status, 200);
  const startBody1 = await adminStart1.json();
  assert.equal(startBody1.status, 'running');
  assert.equal(startBody1.simulator.isRunning, true);

  // Duplicate start call -> 200, same singleton instance
  const adminStart2 = await fetch(`${baseUrl}/api/matches/demo/simulate/start`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminUser.token}` },
  });
  assert.equal(adminStart2.status, 200);
  const startBody2 = await adminStart2.json();
  assert.equal(startBody2.simulator.isRunning, true);

  // Admin stops simulator -> 200
  const adminStop = await fetch(`${baseUrl}/api/matches/demo/simulate/stop`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminUser.token}` },
  });
  assert.equal(adminStop.status, 200);
  const stopBody = await adminStop.json();
  assert.equal(stopBody.status, 'stopped');
  assert.equal(stopBody.simulator.isRunning, false);
});
