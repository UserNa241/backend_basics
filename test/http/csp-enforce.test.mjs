// test/http/csp-enforce.test.mjs
//
// S8 Build 2 — Tests for CSP enforcement with per-response nonces
// and the violation report endpoint.
//
// Uses mock context objects as the seam (the same pattern as the
// CSP middleware tests in csp.test.mjs). Each test creates a mock
// ctx with a mock res (tracking setHeader) and verifies the
// middleware behavior in enforce mode with getNonce.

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
// Enforce mode with getNonce (per-response nonce)
// ---------------------------------------------------------------------------

test('enforce mode adds Content-Security-Policy header (not Report-Only)', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
    reportOnly: false,
    getNonce: () => 'test-nonce',
  });
  const { ctx, headers, wasNextCalled } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.ok(headers['Content-Security-Policy']);
  assert.equal(headers['Content-Security-Policy-Report-Only'], undefined,
               'Should not add report-only header in enforce mode');
  assert.equal(wasNextCalled(), true, 'Should call next');
});

test('getNonce produces a unique nonce per request', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
    reportOnly: false,
    getNonce: () => Math.random().toString(36).slice(2),
  });

  const { ctx: ctx1, headers: headers1 } = createMockCtx();
  const { ctx: ctx2, headers: headers2 } = createMockCtx();

  await middleware(ctx1, ctx1.next);
  await middleware(ctx2, ctx2.next);

  const csp1 = headers1['Content-Security-Policy'];
  const csp2 = headers2['Content-Security-Policy'];

  // Extract the nonce from each CSP header.
  const nonce1 = csp1.match(/'nonce-([^']+)'/)[1];
  const nonce2 = csp2.match(/'nonce-([^']+)'/)[1];

  assert.notEqual(nonce1, nonce2, 'Nonces should be different per request');
});

test('getNonce nonce is injected into script-src', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'; script-src 'self'",
    reportOnly: false,
    getNonce: () => 'injected-nonce-123',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy'];
  assert.match(csp, /script-src 'self' 'nonce-injected-nonce-123'/);
});

test('getNonce nonce is exposed on ctx.cspNonce', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
    reportOnly: false,
    getNonce: () => 'exposed-nonce-456',
  });
  const { ctx } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(ctx.cspNonce, 'exposed-nonce-456');
});

test('getNonce is called once per request', async () => {
  let callCount = 0;
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
    reportOnly: false,
    getNonce: () => {
      callCount++;
      return 'nonce-' + callCount;
    },
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(callCount, 1, 'getNonce should be called exactly once');
  assert.match(headers['Content-Security-Policy'], /'nonce-nonce-1'/);
});

// ---------------------------------------------------------------------------
// Fixed nonce fallback (Build 1 behavior)
// ---------------------------------------------------------------------------

test('fixed nonce still works when getNonce is not provided', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'; script-src 'self'",
    reportOnly: false,
    nonce: 'fixed-nonce-fallback',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy'];
  assert.match(csp, /script-src 'self' 'nonce-fixed-nonce-fallback'/);
  assert.equal(ctx.cspNonce, 'fixed-nonce-fallback');
});

// ---------------------------------------------------------------------------
// No nonce — policy passes through unchanged
// ---------------------------------------------------------------------------

test('no nonce and no getNonce means policy passes through unchanged', async () => {
  const policy = "default-src 'self'; script-src 'self'; style-src 'self'";
  const middleware = createCspMiddleware({
    policy,
    reportOnly: false,
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  assert.equal(headers['Content-Security-Policy'], policy);
  assert.equal(ctx.cspNonce, undefined);
});

// ---------------------------------------------------------------------------
// report-uri directive
// ---------------------------------------------------------------------------

test('report-uri directive is included in the policy when provided', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'; report-uri /api/csp-reports",
    reportOnly: false,
    getNonce: () => 'test-nonce',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy'];
  assert.match(csp, /report-uri \/api\/csp-reports/);
});

// ---------------------------------------------------------------------------
// Nonce uniqueness across many requests
// ---------------------------------------------------------------------------

test('nonces are all unique across 100 requests', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
    reportOnly: false,
    getNonce: () => Math.random().toString(36).slice(2),
  });

  const nonces = [];
  for (let i = 0; i < 100; i++) {
    const { ctx, headers } = createMockCtx();
    await middleware(ctx, ctx.next);
    const csp = headers['Content-Security-Policy'];
    const nonce = csp.match(/'nonce-([^']+)'/)[1];
    nonces.push(nonce);
  }

  // Check all nonces are unique.
  const uniqueNonces = new Set(nonces);
  assert.equal(uniqueNonces.size, 100, 'All 100 nonces should be unique');
});
