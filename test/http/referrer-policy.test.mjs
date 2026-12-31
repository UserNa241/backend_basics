// test/http/referrer-policy.test.mjs
//
// S8 Build 4 — Tests for the Referrer-Policy middleware.
//
// Uses mock context objects as the seam (the same pattern as the
// CORS and CSP middleware tests). Each test creates a mock ctx
// with a mock res (tracking setHeader) and verifies the middleware
// sets the Referrer-Policy header correctly.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createReferrerPolicyMiddleware } from '../../src/http/referrer-policy.mjs';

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

test('sets Referrer-Policy header with the given policy value', async () => {
  const middleware = createReferrerPolicyMiddleware({
    policy: 'strict-origin-when-cross-origin',
  });
  const { ctx, headers, wasNextCalled } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(wasNextCalled(), true, 'Should call next');
});

test('sets Referrer-Policy header for no-referrer policy', async () => {
  const middleware = createReferrerPolicyMiddleware({
    policy: 'no-referrer',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Referrer-Policy'], 'no-referrer');
});

test('sets Referrer-Policy header for same-origin policy', async () => {
  const middleware = createReferrerPolicyMiddleware({
    policy: 'same-origin',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Referrer-Policy'], 'same-origin');
});

test('sets Referrer-Policy header for strict-origin policy', async () => {
  const middleware = createReferrerPolicyMiddleware({
    policy: 'strict-origin',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Referrer-Policy'], 'strict-origin');
});

test('sets Referrer-Policy header for origin policy', async () => {
  const middleware = createReferrerPolicyMiddleware({
    policy: 'origin',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Referrer-Policy'], 'origin');
});

test('does not set other headers', async () => {
  const middleware = createReferrerPolicyMiddleware({
    policy: 'strict-origin-when-cross-origin',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(headers['Content-Security-Policy'], undefined,
               'Should not set CSP header');
  assert.equal(headers['Access-Control-Allow-Origin'], undefined,
               'Should not set CORS header');
});

// ---------------------------------------------------------------------------
// next() is always called
// ---------------------------------------------------------------------------

test('calls next even after setting the header', async () => {
  const middleware = createReferrerPolicyMiddleware({
    policy: 'strict-origin-when-cross-origin',
  });
  const { ctx, headers, wasNextCalled } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(wasNextCalled(), true, 'Should call next after setting header');
});

// ---------------------------------------------------------------------------
// Factory validation
// ---------------------------------------------------------------------------

test('throws if policy is not provided', () => {
  assert.throws(() => createReferrerPolicyMiddleware({}), TypeError);
});

test('throws if policy is an empty string', () => {
  assert.throws(() => createReferrerPolicyMiddleware({ policy: '' }), TypeError);
});

test('throws if policy is not a string', () => {
  assert.throws(() => createReferrerPolicyMiddleware({ policy: 123 }), TypeError);
});
