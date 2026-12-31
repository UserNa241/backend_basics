// test/http/cache-control.test.mjs
//
// S9 Build 1 — Tests for the Cache-Control middleware.
//
// Uses mock context objects as the seam (the same pattern as the
// other middleware tests). Each test creates a mock ctx with a
// mock res (tracking setHeader) and verifies the middleware sets
// the Cache-Control header correctly.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCacheControlMiddleware } from '../../src/http/cache-control.mjs';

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

test('sets Cache-Control header with the given directives', async () => {
  const middleware = createCacheControlMiddleware({
    directives: 'public, max-age=3600',
  });
  const { ctx, headers, wasNextCalled } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Cache-Control'], 'public, max-age=3600');
  assert.equal(wasNextCalled(), true, 'Should call next');
});

test('sets Cache-Control header for private, no-store policy', async () => {
  const middleware = createCacheControlMiddleware({
    directives: 'private, no-store',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Cache-Control'], 'private, no-store');
});

test('sets Cache-Control header for no-cache policy', async () => {
  const middleware = createCacheControlMiddleware({
    directives: 'no-cache',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Cache-Control'], 'no-cache');
});

test('sets Cache-Control header for immutable policy', async () => {
  const middleware = createCacheControlMiddleware({
    directives: 'public, max-age=31536000, immutable',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Cache-Control'], 'public, max-age=31536000, immutable');
});

test('sets Cache-Control header for staleness directives', async () => {
  const middleware = createCacheControlMiddleware({
    directives: 'public, max-age=3600, stale-while-revalidate=300, stale-if-error=86400',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(
    headers['Cache-Control'],
    'public, max-age=3600, stale-while-revalidate=300, stale-if-error=86400',
  );
});

test('does not set other headers', async () => {
  const middleware = createCacheControlMiddleware({
    directives: 'public, max-age=60',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Cache-Control'], 'public, max-age=60');
  assert.equal(headers['Content-Security-Policy'], undefined,
               'Should not set CSP header');
  assert.equal(headers['Referrer-Policy'], undefined,
               'Should not set Referrer-Policy header');
});

// ---------------------------------------------------------------------------
// next() is always called
// ---------------------------------------------------------------------------

test('calls next even after setting the header', async () => {
  const middleware = createCacheControlMiddleware({
    directives: 'public, max-age=60',
  });
  const { ctx, headers, wasNextCalled } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Cache-Control'], 'public, max-age=60');
  assert.equal(wasNextCalled(), true, 'Should call next after setting header');
});

// ---------------------------------------------------------------------------
// Factory validation
// ---------------------------------------------------------------------------

test('throws if directives is not provided', () => {
  assert.throws(() => createCacheControlMiddleware({}), TypeError);
});

test('throws if directives is an empty string', () => {
  assert.throws(() => createCacheControlMiddleware({ directives: '' }), TypeError);
});

test('throws if directives is not a string', () => {
  assert.throws(() => createCacheControlMiddleware({ directives: 123 }), TypeError);
});
