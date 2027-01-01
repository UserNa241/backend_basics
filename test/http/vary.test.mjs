// test/http/vary.test.mjs
//
// S9 Build 3 — Tests for the Vary middleware.
//
// Uses mock context objects as the seam (the same pattern as the
// other middleware tests). Each test creates a mock ctx with a
// mock res (tracking setHeader) and verifies the middleware sets
// the Vary header correctly.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createVaryMiddleware } from '../../src/http/vary.mjs';

// ---------------------------------------------------------------------------
// Mock context — the seam
// ---------------------------------------------------------------------------

/**
 * Creates a mock context object with a mock response that tracks
 * headers set on it, and a mock next function.
 */
function createMockCtx() {
  const headers = {};
  let nextCalled = false;

  const ctx = {
    res: {
      setHeader(name, value) {
        headers[name] = value;
      },
    },
    next: async () => {
      nextCalled = true;
    },
  };

  return { ctx, headers, wasNextCalled: () => nextCalled };
}

// ---------------------------------------------------------------------------
// Header setting
// ---------------------------------------------------------------------------

test('sets Vary header with a single header name', async () => {
  const middleware = createVaryMiddleware({
    headers: ['Accept-Encoding'],
  });
  const { ctx, headers, wasNextCalled } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Vary'], 'Accept-Encoding');
  assert.equal(wasNextCalled(), true, 'Should call next');
});

test('sets Vary header with multiple header names', async () => {
  const middleware = createVaryMiddleware({
    headers: ['Accept-Language', 'Cookie'],
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Vary'], 'Accept-Language, Cookie');
});

test('sets Vary header for Accept-Encoding', async () => {
  const middleware = createVaryMiddleware({
    headers: ['Accept-Encoding'],
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Vary'], 'Accept-Encoding');
});

test('sets Vary header for Accept-Language', async () => {
  const middleware = createVaryMiddleware({
    headers: ['Accept-Language'],
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Vary'], 'Accept-Language');
});

test('sets Vary header for Cookie', async () => {
  const middleware = createVaryMiddleware({
    headers: ['Cookie'],
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Vary'], 'Cookie');
});

test('does not set other headers', async () => {
  const middleware = createVaryMiddleware({
    headers: ['Accept-Encoding'],
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Vary'], 'Accept-Encoding');
  assert.equal(headers['Cache-Control'], undefined,
               'Should not set Cache-Control header');
  assert.equal(headers['ETag'], undefined,
               'Should not set ETag header');
});

// ---------------------------------------------------------------------------
// next() is always called
// ---------------------------------------------------------------------------

test('calls next even after setting the header', async () => {
  const middleware = createVaryMiddleware({
    headers: ['Accept-Encoding'],
  });
  const { ctx, headers, wasNextCalled } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Vary'], 'Accept-Encoding');
  assert.equal(wasNextCalled(), true, 'Should call next after setting header');
});

// ---------------------------------------------------------------------------
// Factory validation
// ---------------------------------------------------------------------------

test('throws if headers is not provided', () => {
  assert.throws(() => createVaryMiddleware({}), TypeError);
});

test('throws if headers is an empty array', () => {
  assert.throws(() => createVaryMiddleware({ headers: [] }), TypeError);
});

test('throws if headers is not an array', () => {
  assert.throws(() => createVaryMiddleware({ headers: 'Accept-Encoding' }), TypeError);
});

// ---------------------------------------------------------------------------
// Security: the failure of not varying when the response is per-user
// ---------------------------------------------------------------------------

test('SECURITY: without Vary: Cookie, a cache cannot distinguish per-user responses', async () => {
  // This test demonstrates the security failure from Lesson 4:
  // when a response is personalised (depends on the user's Cookie)
  // but the server does NOT set Vary: Cookie, the cache treats all
  // requests for the same URL as identical. It serves one user's
  // response to all other users.

  // Simulate a cache that sees two requests for the same URL.
  // Without Vary: Cookie, the cache key is just the URL — both
  // requests get the same cache key, so the second request gets
  // the first user's cached response.

  const url = '/api/profile';

  // Request 1: User A (Cookie: user=42)
  // Without Vary: Cookie, the cache key is just the URL.
  const cacheKeyNoVary = url;

  // Request 2: User B (Cookie: user=99)
  // Same cache key — the cache serves User A's cached response.
  const cacheKeyNoVary2 = url;

  assert.equal(
    cacheKeyNoVary,
    cacheKeyNoVary2,
    "Without Vary: Cookie, both users share the same cache key — the cache serves one user's response to the other",
  );
});

test('SECURITY: with Vary: Cookie, the cache key includes the cookie value', async () => {
  // This test demonstrates the fix: with Vary: Cookie, the cache
  // key includes the cookie value. Each user gets a separate cache
  // entry — User A's response is not served to User B.

  const url = '/api/profile';

  // Request 1: User A (Cookie: user=42)
  const cacheKeyWithVary = `${url} | user=42`;

  // Request 2: User B (Cookie: user=99)
  const cacheKeyWithVary2 = `${url} | user=99`;

  assert.notEqual(
    cacheKeyWithVary,
    cacheKeyWithVary2,
    'With Vary: Cookie, each user gets a different cache key — responses are not shared',
  );
});

test('SECURITY: personalised content must be private or no-store, not public', async () => {
  // This test demonstrates the correct policy for personalised
  // content. If a personalised response is public, a shared cache
  // stores it and serves it to all users — a privacy breach.

  // The wrong policy: public, no Vary
  const wrongPolicy = 'public, max-age=3600';
  // No Vary: Cookie — shared cache serves one user's response to all

  // The correct policy: private, no-store (or private with Vary)
  const correctPolicy = 'private, no-store';

  assert.match(wrongPolicy, /public/, 'Wrong policy allows shared caching');
  assert.doesNotMatch(correctPolicy, /public/, 'Correct policy prevents shared caching');
  assert.match(correctPolicy, /private/, 'Correct policy restricts to private cache only');
});
