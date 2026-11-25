// test/http/cors.test.mjs
//
// S7 Build 4 — Tests for the CORS middleware.
//
// Uses mock context objects as the seam (the same way other
// S3 middleware tests work). Each test creates a mock ctx with
// a mock res (tracking setHeader, writeHead, end) and a mock
// next function (tracking whether it was called).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCorsMiddleware } from '../../src/http/cors.mjs';

// ---------------------------------------------------------------------------
// Mock context — the seam
// ---------------------------------------------------------------------------

/**
 * Creates a mock context object with a mock response and a mock
 * next function. Records all headers set on the response, and
 * whether writeHead / end / next were called.
 *
 * @param {object} [overrides] - Override method, headers, etc.
 */
function createMockCtx(overrides = {}) {
    const headers = {};
    let writeHeadCalled = false;
    let writeHeadStatus = null;
    let endCalled = false;
    let nextCalled = false;

    const ctx = {
        method: overrides.method ?? 'GET',
        headers: overrides.headers ?? {},
        res: {
            setHeader(name, value) {
                headers[name] = value;
            },
            writeHead(status) {
                writeHeadCalled = true;
                writeHeadStatus = status;
            },
            end() {
                endCalled = true;
            },
        },
        next: async () => {
            nextCalled = true;
        },
    };

    return { ctx, headers, wasWriteHeadCalled: () => writeHeadCalled, wasWriteHeadStatus: () => writeHeadStatus, wasEndCalled: () => endCalled, wasNextCalled: () => nextCalled };
}

// ---------------------------------------------------------------------------
// Access-Control-Allow-Origin on regular responses
// ---------------------------------------------------------------------------

test('adds Access-Control-Allow-Origin when origin matches', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
    });
    const { ctx, headers, wasNextCalled } = createMockCtx({
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(
        headers['Access-Control-Allow-Origin'],
        'http://localhost:3000',
    );
    assert.equal(wasNextCalled(), true, 'Should call next for non-preflight');
});

test('does not add Access-Control-Allow-Origin when origin does not match', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
    });
    const { ctx, headers, wasNextCalled } = createMockCtx({
        headers: { origin: 'http://evil.com' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(headers['Access-Control-Allow-Origin'], undefined);
    assert.equal(wasNextCalled(), true, 'Should still call next');
});

test('does not add Access-Control-Allow-Origin when no origin header', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
    });
    const { ctx, headers, wasNextCalled } = createMockCtx({
        headers: {},
    });

    await middleware(ctx, ctx.next);

    assert.equal(headers['Access-Control-Allow-Origin'], undefined);
    assert.equal(wasNextCalled(), true, 'Should still call next');
});

// ---------------------------------------------------------------------------
// Preflight (OPTIONS) handling
// ---------------------------------------------------------------------------

test('preflight OPTIONS responds immediately without calling next', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
    });
    const { ctx, wasNextCalled, wasWriteHeadCalled, wasEndCalled } = createMockCtx({
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(wasNextCalled(), false, 'Preflight should NOT call next');
    assert.equal(wasWriteHeadCalled(), true, 'Should call writeHead');
    assert.equal(wasEndCalled(), true, 'Should call end');
});

test('preflight sets Access-Control-Allow-Methods', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
    });
    const { ctx, headers } = createMockCtx({
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(
        headers['Access-Control-Allow-Methods'],
        'GET, POST, PUT, DELETE',
    );
});

test('preflight sets Access-Control-Allow-Headers', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
    });
    const { ctx, headers } = createMockCtx({
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(
        headers['Access-Control-Allow-Headers'],
        'Content-Type, X-Request-Id, Idempotency-Key',
    );
});

test('preflight sets Access-Control-Max-Age', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
    });
    const { ctx, headers } = createMockCtx({
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(headers['Access-Control-Max-Age'], '600');
});

test('preflight responds with 204 No Content', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
    });
    const { ctx, wasWriteHeadStatus } = createMockCtx({
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(wasWriteHeadStatus(), 204);
});

test('preflight still adds Access-Control-Allow-Origin when origin matches', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
    });
    const { ctx, headers } = createMockCtx({
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(
        headers['Access-Control-Allow-Origin'],
        'http://localhost:3000',
    );
});

// ---------------------------------------------------------------------------
// Custom configuration
// ---------------------------------------------------------------------------

test('uses custom allowedMethods in preflight', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
        allowedMethods: ['GET', 'PATCH'],
    });
    const { ctx, headers } = createMockCtx({
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(headers['Access-Control-Allow-Methods'], 'GET, PATCH');
});

test('uses custom allowedHeaders in preflight', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
        allowedHeaders: ['Authorization'],
    });
    const { ctx, headers } = createMockCtx({
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(headers['Access-Control-Allow-Headers'], 'Authorization');
});

test('uses custom maxAge in preflight', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
        maxAge: 3600,
    });
    const { ctx, headers } = createMockCtx({
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(headers['Access-Control-Max-Age'], '3600');
});

// ---------------------------------------------------------------------------
// Non-preflight requests pass through
// ---------------------------------------------------------------------------

test('GET request passes through to next', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
    });
    const { ctx, wasNextCalled, wasEndCalled } = createMockCtx({
        method: 'GET',
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(wasNextCalled(), true, 'GET should call next');
    assert.equal(wasEndCalled(), false, 'GET should not call end');
});

test('POST request passes through to next', async () => {
    const middleware = createCorsMiddleware({
        allowedOrigin: 'http://localhost:3000',
    });
    const { ctx, wasNextCalled } = createMockCtx({
        method: 'POST',
        headers: { origin: 'http://localhost:3000' },
    });

    await middleware(ctx, ctx.next);

    assert.equal(wasNextCalled(), true, 'POST should call next');
});

// ---------------------------------------------------------------------------
// Factory validation
// ---------------------------------------------------------------------------

test('throws if allowedOrigin is not provided', () => {
    assert.throws(() => createCorsMiddleware({}), TypeError);
});

test('throws if allowedOrigin is an empty string', () => {
    assert.throws(() => createCorsMiddleware({ allowedOrigin: '' }), TypeError);
});
