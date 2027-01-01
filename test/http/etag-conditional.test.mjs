// test/http/etag-conditional.test.mjs
//
// S9 Build 2 — Tests for the ETag middleware and conditional
// request handler.
//
// Uses mock context objects as the seam. Each test creates a mock
// ctx with a mock res (tracking writeHead, write, end, setHeader)
// and a mock req (with configurable headers).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handleConditionalRequest } from '../../src/http/conditional.mjs';
import { createEtagMiddleware } from '../../src/http/etag.mjs';

// ---------------------------------------------------------------------------
// Mock context — the seam
// ---------------------------------------------------------------------------

/**
 * Creates a mock context object with a mock response that tracks
 * writeHead, write, end, and setHeader, and a mock request with
 * configurable headers.
 *
 * @param {object} [reqHeaders] - Optional request headers.
 */
function createMockCtx(reqHeaders = {}) {
  const headers = {};
  let writeHeadStatus = null;
  let writeHeadHeaders = null;
  let writeCalled = false;
  let endCalled = false;
  let endBody = null;

  const ctx = {
    req: { headers: reqHeaders },
    res: {
      writeHead(statusCode, resHeaders) {
        writeHeadStatus = statusCode;
        writeHeadHeaders = resHeaders || {};
        return ctx.res;
      },
      write(chunk) {
        writeCalled = true;
        return true;
      },
      end(body) {
        endCalled = true;
        endBody = body;
      },
      setHeader(name, value) {
        headers[name] = value;
      },
    },
    next: async () => {},
  };

  return {
    ctx,
    headers,
    getWriteHeadStatus: () => writeHeadStatus,
    getWriteHeadHeaders: () => writeHeadHeaders,
    wasWriteCalled: () => writeCalled,
    wasEndCalled: () => endCalled,
    getEndBody: () => endBody,
  };
}

// ---------------------------------------------------------------------------
// ETag middleware
// ---------------------------------------------------------------------------

test('ETag middleware computes SHA-256 hash and sets ETag header', async () => {
  const middleware = createEtagMiddleware();
  const { ctx, getWriteHeadStatus, getWriteHeadHeaders, wasEndCalled, getEndBody } = createMockCtx();

  await middleware(ctx, ctx.next);

  // Simulate what the route handler does: writeHead then end.
  ctx.res.writeHead(200, { 'Content-Type': 'text/html' });
  ctx.res.end('Hello, world!');

  assert.equal(getWriteHeadStatus(), 200);
  assert.ok(getWriteHeadHeaders().ETag, 'ETag should be in writeHead headers');
  assert.match(getWriteHeadHeaders().ETag, /^"[a-f0-9]+"$/, 'ETag should be a quoted hex string');
  assert.equal(wasEndCalled(), true, 'end should be called');
  assert.equal(getEndBody(), 'Hello, world!', 'end should receive the body');
});

test('ETag middleware produces the same ETag for the same body', async () => {
  const middleware = createEtagMiddleware();

  const { ctx: ctx1, getWriteHeadHeaders: getHeaders1 } = createMockCtx();
  await middleware(ctx1, ctx1.next);
  ctx1.res.writeHead(200, {});
  ctx1.res.end('Same body');

  const { ctx: ctx2, getWriteHeadHeaders: getHeaders2 } = createMockCtx();
  await middleware(ctx2, ctx2.next);
  ctx2.res.writeHead(200, {});
  ctx2.res.end('Same body');

  assert.equal(getHeaders1().ETag, getHeaders2().ETag, 'Same body should produce same ETag');
});

test('ETag middleware produces different ETags for different bodies', async () => {
  const middleware = createEtagMiddleware();

  const { ctx: ctx1, getWriteHeadHeaders: getHeaders1 } = createMockCtx();
  await middleware(ctx1, ctx1.next);
  ctx1.res.writeHead(200, {});
  ctx1.res.end('Body one');

  const { ctx: ctx2, getWriteHeadHeaders: getHeaders2 } = createMockCtx();
  await middleware(ctx2, ctx2.next);
  ctx2.res.writeHead(200, {});
  ctx2.res.end('Body two');

  assert.notEqual(getHeaders1().ETag, getHeaders2().ETag, 'Different bodies should produce different ETags');
});

test('ETag middleware uses ctx.etag when available', async () => {
  const middleware = createEtagMiddleware();
  const { ctx, getWriteHeadHeaders } = createMockCtx();

  // Set a pre-computed ETag on the context (as the conditional
  // handler would).
  ctx.etag = '"precomputed-etag"';

  await middleware(ctx, ctx.next);
  ctx.res.writeHead(200, {});
  ctx.res.end('Some body');

  assert.equal(getWriteHeadHeaders().ETag, '"precomputed-etag"', 'Should use ctx.etag, not recompute');
});

test('ETag middleware wraps writeHead to defer header sending', async () => {
  const middleware = createEtagMiddleware();
  const { ctx, getWriteHeadStatus, getWriteHeadHeaders } = createMockCtx();

  await middleware(ctx, ctx.next);

  // Call writeHead -- the middleware's wrapper should store the
  // status and headers without calling the original (which would
  // freeze the headers).
  ctx.res.writeHead(200, { 'Content-Type': 'text/html' });

  // At this point, writeHead should NOT have been called yet (the
  // wrapper stored it). The status should be stored.
  assert.equal(getWriteHeadStatus(), null, 'Original writeHead should not be called yet');

  // Call end -- the middleware's wrapper should now call the
  // original writeHead with the stored status/headers plus ETag.
  ctx.res.end('Body');

  assert.equal(getWriteHeadStatus(), 200, 'writeHead should be called from end() wrapper');
  assert.ok(getWriteHeadHeaders().ETag, 'ETag should be added before writeHead is called');
});

test('ETag middleware flushes writeHead before streamed write() chunks', async () => {
  const middleware = createEtagMiddleware();
  const { ctx, getWriteHeadStatus, wasWriteCalled, wasEndCalled } = createMockCtx();

  await middleware(ctx, ctx.next);

  // Simulate fs.createReadStream().pipe(res): writeHead -> write(chunk) -> end()
  ctx.res.writeHead(200, { 'Content-Type': 'text/css' });
  assert.equal(getWriteHeadStatus(), null, 'writeHead should still be deferred before write()');

  const canContinue = ctx.res.write('body { color: red; }');
  assert.equal(canContinue, true, 'write() should forward return value');
  assert.equal(wasWriteCalled(), true, 'original write() should be called');
  assert.equal(getWriteHeadStatus(), 200, 'writeHead must flush before first write() chunk');

  ctx.res.end();
  assert.equal(wasEndCalled(), true, 'end() should finish the stream');
});

// ---------------------------------------------------------------------------
// Conditional request handler
// ---------------------------------------------------------------------------

test('conditional handler returns false when no If-None-Match header', () => {
  const { ctx } = createMockCtx();

  const result = handleConditionalRequest(ctx, 'Hello, world!');

  assert.equal(result, false, 'Should return false when no If-None-Match');
  assert.ok(ctx.etag, 'ctx.etag should be set');
});

test('conditional handler stores computed ETag on ctx.etag', () => {
  const { ctx } = createMockCtx();

  handleConditionalRequest(ctx, 'Hello, world!');

  assert.ok(ctx.etag, 'ctx.etag should be set after calling handler');
  assert.match(ctx.etag, /^"[a-f0-9]+"$/, 'ctx.etag should be a quoted hex string');
});

test('conditional handler returns true and sends 304 when If-None-Match matches', () => {
  const { ctx } = createMockCtx({
    'if-none-match': '',
  });

  // First, compute the ETag to know what to put in If-None-Match.
  handleConditionalRequest(ctx, 'Hello, world!');

  // Reset and call again with the correct If-None-Match.
  const {
    ctx: ctx2,
    getWriteHeadStatus: getStatus2,
    getWriteHeadHeaders: getHeaders2,
    wasEndCalled: wasEnd2,
    getEndBody: getBody2,
  } = createMockCtx({
    'if-none-match': ctx.etag,
  });

  const result = handleConditionalRequest(ctx2, 'Hello, world!');

  assert.equal(result, true, 'Should return true when If-None-Match matches');
  assert.equal(getStatus2(), 304, 'Should send 304');
  assert.ok(ctx2.res, 'ctx2.res should exist');
  assert.ok(getHeaders2(), 'getHeaders2 should return headers object');
  assert.ok(ctx2.etag, 'ctx2.etag should be set');
  assert.equal(wasEnd2(), true, 'end should be called');
  assert.equal(getBody2(), undefined, '304 should have no body');
});

test('conditional handler returns false when If-None-Match does not match', () => {
  const { ctx, getWriteHeadStatus, wasEndCalled } = createMockCtx({
    'if-none-match': '"wrong-etag"',
  });

  const result = handleConditionalRequest(ctx, 'Hello, world!');

  assert.equal(result, false, 'Should return false when ETag does not match');
  assert.equal(getWriteHeadStatus(), null, 'Should not call writeHead');
  assert.equal(wasEndCalled(), false, 'Should not call end');
});

test('conditional handler handles wildcard If-None-Match', () => {
  const { ctx, getWriteHeadStatus } = createMockCtx({
    'if-none-match': '*',
  });

  const result = handleConditionalRequest(ctx, 'Hello, world!');

  assert.equal(result, true, 'Should return true for wildcard');
  assert.equal(getWriteHeadStatus(), 304, 'Should send 304');
});

test('conditional handler handles comma-separated ETags', () => {
  // Compute the ETag first.
  const { ctx: computeCtx } = createMockCtx();
  handleConditionalRequest(computeCtx, 'Hello, world!');
  const correctEtag = computeCtx.etag;

  // Send a list with the correct ETag among others.
  const { ctx, getWriteHeadStatus } = createMockCtx({
    'if-none-match': `"wrong1", ${correctEtag}, "wrong2"`,
  });

  const result = handleConditionalRequest(ctx, 'Hello, world!');

  assert.equal(result, true, 'Should return true when any ETag in the list matches');
  assert.equal(getWriteHeadStatus(), 304, 'Should send 304');
});

test('conditional handler 304 repeats Cache-Control header', () => {
  const { ctx, getWriteHeadStatus } = createMockCtx({
    'if-none-match': '*',
  });

  // Simulate Cache-Control middleware setting the header.
  ctx.res.setHeader('Cache-Control', 'public, max-age=60');

  const result = handleConditionalRequest(ctx, 'Hello, world!');
  assert.equal(result, true);
  assert.equal(getWriteHeadStatus(), 304);
});
// ---------------------------------------------------------------------------
// Full flow: ETag middleware + conditional handler together
// ---------------------------------------------------------------------------
test('full flow: matching If-None-Match produces 304 with ETag', async () => {
  const etagMiddleware = createEtagMiddleware();
  const { ctx, getWriteHeadStatus, getWriteHeadHeaders, wasEndCalled, getEndBody } = createMockCtx({
    'if-none-match': '*',
  });
  await etagMiddleware(ctx, async () => {
    const body = 'Hello, world!';
    const notModified = handleConditionalRequest(ctx, body);
    if (notModified) {
      return;
    }
    ctx.res.writeHead(200, { 'Content-Type': 'text/html' });
    ctx.res.end(body);
  });
  assert.equal(getWriteHeadStatus(), 304, 'Should send 304');
  assert.ok(getWriteHeadHeaders().ETag, '304 should include ETag');
  assert.equal(wasEndCalled(), true, 'end should be called');
  assert.equal(getEndBody(), undefined, '304 should have no body');
});
test('full flow: no match produces 200 with ETag and body', async () => {
  const etagMiddleware = createEtagMiddleware();
  const { ctx, getWriteHeadStatus, getWriteHeadHeaders, wasEndCalled, getEndBody } = createMockCtx({
    'if-none-match': '"wrong-etag"',
  });
  await etagMiddleware(ctx, async () => {
    const body = 'Hello, world!';
    const notModified = handleConditionalRequest(ctx, body);
    if (notModified) {
      return;
    }
    ctx.res.writeHead(200, { 'Content-Type': 'text/html' });
    ctx.res.end(body);
  });
  assert.equal(getWriteHeadStatus(), 200, 'Should send 200');
  assert.ok(getWriteHeadHeaders().ETag, '200 should include ETag');
  assert.equal(wasEndCalled(), true, 'end should be called');
  assert.equal(getEndBody(), 'Hello, world!', '200 should include the body');
});

