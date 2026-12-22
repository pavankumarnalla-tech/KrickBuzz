import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';

let server;
let baseUrl;
const createdEmails = [];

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

test('GET /api/health returns {"status":"ok"}', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { status: 'ok' });
});

test('Demo match with id "demo" exists in Supabase', async () => {
  const match = await prisma.match.findUnique({ where: { id: 'demo' } });
  assert.ok(match, 'Expected match with id "demo" to exist');
  assert.equal(match.id, 'demo');
});

test('POST /api/auth/signup validation, creation, duplicate 409, and password hashing', async () => {
  // Invalid input -> 400
  const invalidRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'A', email: 'not-an-email', password: 'short' }),
  });
  assert.equal(invalidRes.status, 400);

  // Valid signup (even if role: ADMIN is injected, must default to USER)
  const email = `phase2.test.${Date.now()}@example.com`;
  createdEmails.push(email);
  const password = 'StrongPassword123';

  const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Test User', email, password, role: 'ADMIN' }),
  });
  assert.equal(signupRes.status, 201);
  const signupBody = await signupRes.json();
  assert.equal(signupBody.user.email, email);
  assert.equal(signupBody.user.name, 'Test User');
  assert.equal(signupBody.user.role, 'USER');
  assert.equal(signupBody.user.passwordHash, undefined);

  // Verify password stored as bcrypt hash in Supabase
  const dbUser = await prisma.user.findUnique({ where: { email } });
  assert.ok(dbUser);
  assert.notEqual(dbUser.passwordHash, password);
  assert.ok(await bcrypt.compare(password, dbUser.passwordHash));

  // Duplicate signup -> 409
  const dupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Test User', email, password }),
  });
  assert.equal(dupRes.status, 409);
});

test('POST /api/auth/login, JWT middleware, and role-based authorization', async () => {
  const email = `phase2.auth.${Date.now()}@example.com`;
  createdEmails.push(email);
  const password = 'StrongPassword123';

  const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Auth User', email, password }),
  });
  assert.equal(signupRes.status, 201);

  // Wrong password -> 401
  const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'WrongPassword999' }),
  });
  assert.equal(badLogin.status, 401);

  // Correct login -> 200 + token + safe user
  const goodLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(goodLogin.status, 200);
  const loginBody = await goodLogin.json();
  assert.ok(loginBody.token);
  assert.equal(loginBody.user.email, email);
  assert.equal(loginBody.user.role, 'USER');
  assert.equal(loginBody.user.passwordHash, undefined);

  // Missing JWT -> 401
  const noAuth = await fetch(`${baseUrl}/api/auth/me`);
  assert.equal(noAuth.status, 401);

  // Invalid JWT -> 401
  const badAuth = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: 'Bearer invalid.jwt.token' },
  });
  assert.equal(badAuth.status, 401);

  // Valid JWT on /api/auth/me -> 200
  const meRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${loginBody.token}` },
  });
  assert.equal(meRes.status, 200);
  const meBody = await meRes.json();
  assert.equal(meBody.user.email, email);

  // Non-admin on admin-only route -> 403
  const nonAdminRes = await fetch(`${baseUrl}/api/auth/admin-check`, {
    headers: { Authorization: `Bearer ${loginBody.token}` },
  });
  assert.equal(nonAdminRes.status, 403);

  // Promote temporary test user to ADMIN in DB and verify 200
  await prisma.user.update({
    where: { email },
    data: { role: 'ADMIN' },
  });
  const adminRes = await fetch(`${baseUrl}/api/auth/admin-check`, {
    headers: { Authorization: `Bearer ${loginBody.token}` },
  });
  assert.equal(adminRes.status, 200);
  const adminBody = await adminRes.json();
  assert.equal(adminBody.role, 'ADMIN');
});
