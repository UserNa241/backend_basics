// test/http/csp.test.mjs
//
// S8 Build 1 — Tests for the CSP middleware.
//
// Uses mock context objects as the seam (the same way the CORS
// middleware tests work). Each test creates a mock ctx with a
// mock res (tracking setHeader) and verifies the middleware
// adds the correct header with the correct policy string.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCspMiddleware } from '../../src/http/csp.mjs';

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
// Report-only vs enforce mode
// ---------------------------------------------------------------------------

test('report-only mode adds Content-Security-Policy-Report-Only header', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
    reportOnly: true,
  });
  const { ctx, headers, wasNextCalled } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.ok(headers['Content-Security-Policy-Report-Only']);
  assert.equal(headers['Content-Security-Policy-Report-Only'], "default-src 'self'");
  assert.equal(headers['Content-Security-Policy'], undefined, 'Should not add enforce header');
  assert.equal(wasNextCalled(), true, 'Should call next');
});

test('enforce mode adds Content-Security-Policy header', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
    reportOnly: false,
  });
  const { ctx, headers, wasNextCalled } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.ok(headers['Content-Security-Policy']);
  assert.equal(headers['Content-Security-Policy'], "default-src 'self'");
  assert.equal(headers['Content-Security-Policy-Report-Only'], undefined, 'Should not add report-only header');
  assert.equal(wasNextCalled(), true, 'Should call next');
});

test('reportOnly defaults to true', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.ok(headers['Content-Security-Policy-Report-Only']);
  assert.equal(headers['Content-Security-Policy'], undefined);
});

// ---------------------------------------------------------------------------
// Nonce injection
// ---------------------------------------------------------------------------

test('nonce is injected into script-src when script-src already exists', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'; script-src 'self'",
    nonce: 'abc123',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy-Report-Only'];
  assert.match(csp, /script-src 'self' 'nonce-abc123'/);
});

test('nonce is injected as a new script-src directive when script-src does not exist', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
    nonce: 'xyz789',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy-Report-Only'];
  assert.match(csp, /script-src 'nonce-xyz789'/);
});

test('nonce is exposed on ctx.cspNonce', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
    nonce: 'nonce-value-123',
  });
  const { ctx } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(ctx.cspNonce, 'nonce-value-123');
});

test('no nonce means ctx.cspNonce is not set', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
  });
  const { ctx } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(ctx.cspNonce, undefined);
});

test('policy is unchanged when no nonce is provided', async () => {
  const policy = "default-src 'self'; script-src 'self'";
  const middleware = createCspMiddleware({
    policy,
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Content-Security-Policy-Report-Only'], policy);
});

test('nonce works in enforce mode too', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'; script-src 'self'",
    reportOnly: false,
    nonce: 'enforce-nonce',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy'];
  assert.match(csp, /script-src 'self' 'nonce-enforce-nonce'/);
  assert.equal(ctx.cspNonce, 'enforce-nonce');
});

// ---------------------------------------------------------------------------
// Factory validation
// ---------------------------------------------------------------------------

test('throws if policy is not provided', () => {
  assert.throws(() => createCspMiddleware({}), TypeError);
});

test('throws if policy is an empty string', () => {
  assert.throws(() => createCspMiddleware({ policy: '' }), TypeError);
});

test('throws if policy is not a string', () => {
  assert.throws(() => createCspMiddleware({ policy: 123 }), TypeError);
});
