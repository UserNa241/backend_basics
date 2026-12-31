// test/http/csp-framing.test.mjs
//
// S8 Build 3 — Tests for CSP frame-ancestors (framing protection).
//
// frame-ancestors tells the browser which origins are allowed to
// embed this page in an iframe. It is the clickjacking defense:
// 'none' means no site may embed this page, 'self' means only the
// same origin may, and specific origins can be listed.
//
// Uses mock context objects as the seam (the same pattern as the
// other CSP tests).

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
// frame-ancestors 'none' (no embedding)
// ---------------------------------------------------------------------------

test('frame-ancestors none is included in the enforce header', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'; frame-ancestors 'none'",
    reportOnly: false,
  });
  const { ctx, headers, wasNextCalled } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy'];
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(wasNextCalled(), true, 'Should call next');
});

test('frame-ancestors none prevents embedding by any site', async () => {
  // 'none' is the strictest value — it must be the only source.
  const middleware = createCspMiddleware({
    policy: "frame-ancestors 'none'",
    reportOnly: false,
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy'];
  assert.equal(csp, "frame-ancestors 'none'");
});

// ---------------------------------------------------------------------------
// frame-ancestors 'self' (same-origin only)
// ---------------------------------------------------------------------------

test('frame-ancestors self allows only same-origin embedding', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'; frame-ancestors 'self'",
    reportOnly: false,
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy'];
  assert.match(csp, /frame-ancestors 'self'/);
});

// ---------------------------------------------------------------------------
// frame-ancestors with multiple origins
// ---------------------------------------------------------------------------

test('frame-ancestors accepts multiple allowed origins', async () => {
  const middleware = createCspMiddleware({
    policy: "frame-ancestors 'self' https://trusted.example.com",
    reportOnly: false,
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy'];
  assert.match(csp, /frame-ancestors 'self' https:\/\/trusted\.example\.com/);
});

// ---------------------------------------------------------------------------
// frame-ancestors alongside other directives
// ---------------------------------------------------------------------------

test('frame-ancestors works alongside script-src, style-src, and report-uri', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'; script-src 'self'; style-src 'self'; report-uri /api/csp-reports; frame-ancestors 'none'",
    reportOnly: false,
    getNonce: () => 'test-nonce',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy'];
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self' 'nonce-test-nonce'/);
  assert.match(csp, /style-src 'self'/);
  assert.match(csp, /report-uri \/api\/csp-reports/);
  assert.match(csp, /frame-ancestors 'none'/);
});

// ---------------------------------------------------------------------------
// frame-ancestors does NOT fall back to default-src
// ---------------------------------------------------------------------------

test('frame-ancestors is not affected by default-src when not set explicitly', async () => {
  // No frame-ancestors directive — the middleware should pass the
  // policy through unchanged. frame-ancestors does NOT fall back
  // to default-src; it must be set explicitly.
  const middleware = createCspMiddleware({
    policy: "default-src 'self'",
    reportOnly: false,
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy'];
  assert.equal(csp, "default-src 'self'");
  assert.doesNotMatch(csp, /frame-ancestors/, 'frame-ancestors should not appear if not set');
});

// ---------------------------------------------------------------------------
// frame-ancestors in report-only mode
// ---------------------------------------------------------------------------

test('frame-ancestors works in report-only mode too', async () => {
  const middleware = createCspMiddleware({
    policy: "default-src 'self'; frame-ancestors 'none'",
    reportOnly: true,
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy-Report-Only'];
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(headers['Content-Security-Policy'], undefined);
});

// ---------------------------------------------------------------------------
// Full policy match (the exact policy used in the app)
// ---------------------------------------------------------------------------

test('the app policy includes frame-ancestors none after the full chain', async () => {
  // This is the exact policy string used in src/main.mjs.
  const middleware = createCspMiddleware({
    policy: "default-src 'self'; script-src 'self'; style-src 'self'; report-uri /api/csp-reports; frame-ancestors 'none'",
    reportOnly: false,
    getNonce: () => 'abc123',
  });
  const { ctx, headers } = createMockCtx();

  await middleware(ctx, ctx.next);

  const csp = headers['Content-Security-Policy'];
  assert.match(csp, /default-src 'self'; script-src 'self' 'nonce-abc123'; style-src 'self'; report-uri \/api\/csp-reports; frame-ancestors 'none'/);
});
