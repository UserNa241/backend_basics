// test/client/network-adapter.test.mjs
//
// S7 Build 1 — Tests for the network adapter.
//
// Uses a mocked fetch function (the seam from Lesson 8) to control
// what the adapter receives. Tests every outcome: success, HTTP
// error, network error, cancellation, timeout, correlation ID,
// Content-Type, and the convenience methods.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createNetworkAdapter } from '../../src/client/network-adapter.mjs';

// ---------------------------------------------------------------------------
// Mock fetch — returns controlled responses or throws controlled errors.
// ---------------------------------------------------------------------------

/**
 * Creates a mock Response object that the adapter can consume.
 *
 * @param {number} status - The HTTP status code.
 * @param {object} [body] - The JSON body to return.
 * @param {object} [headers] - Headers to include (as a Headers object).
 */
function mockResponse(status, body = {}, headers = {}) {
    const headerMap = {
        'Content-Type': 'application/json',
        ...headers,
    };

    // Headers object that supports both .get() and iteration
    // (the adapter collects headers via for...of, like a real
    // browser Response).
    const headerEntries = Object.entries(headerMap);
    const headerObj = {
        get(name) {
            return headerMap[name] || headerMap[name.toLowerCase()] || null;
        },
        [Symbol.iterator]() {
            let index = 0;
            return {
                next() {
                    index += 1;
                    if (index <= headerEntries.length) {
                        return { value: headerEntries[index - 1], done: false };
                    }
                    return { value: undefined, done: true };
                },
            };
        },
    };

    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: 'Mock',
        headers: headerObj,
        async json() {
            return body;
        },
    };
}

/**
 * Creates a mock fetch function.
 *
 * @param {function} behavior - A function that receives the fetch
 *   arguments and returns a Response or throws an error.
 */
function createMockFetch(behavior) {
    const calls = [];

    async function mockFetch(url, options) {
        calls.push({ url, options });
        return behavior(url, options, calls);
    }

    return { fetch: mockFetch, calls };
}

// ---------------------------------------------------------------------------
// Success
// ---------------------------------------------------------------------------

test('GET request returns ok with data on success', async () => {
    const { fetch, calls } = createMockFetch(() =>
        mockResponse(200, { id: 'task-1', title: 'Read chapter 3' }),
    );

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    const result = await adapter.get('/api/tasks');

    assert.equal(result.ok, true);
    assert.deepEqual(result.data, { id: 'task-1', title: 'Read chapter 3' });
    assert.ok(result.requestId, 'Should have a correlation ID');

    // The request should be a GET with X-Request-Id header
    assert.equal(calls[0].options.method, 'GET');
    assert.ok(calls[0].options.headers['X-Request-Id']);
});

// ---------------------------------------------------------------------------
// HTTP error status
// ---------------------------------------------------------------------------

test('HTTP error status returns ok:false with decoded error', async () => {
    const { fetch } = createMockFetch(() =>
        mockResponse(409, { code: 'constraint_violation', detail: 'A record with this key already exists.' }),
    );

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    const result = await adapter.post('/api/tasks', { title: 'Task' });

    assert.equal(result.ok, false);
    assert.equal(result.error.status, 409);
    assert.equal(result.error.code, 'constraint_violation');
    assert.equal(result.error.message, 'A record with this key already exists.');
    assert.ok(result.requestId);
});

test('503 response is handled as a result, not an exception', async () => {
    const { fetch } = createMockFetch(() =>
        mockResponse(503, { code: 'dependency_unavailable', detail: 'The database is currently unable to process this request.' }),
    );

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    const result = await adapter.get('/api/tasks');

    assert.equal(result.ok, false);
    assert.equal(result.error.status, 503);
    assert.equal(result.error.code, 'dependency_unavailable');
});

test('error response with non-JSON body falls back to defaults', async () => {
    const { fetch } = createMockFetch(() => {
        const response = mockResponse(500, {});
        // Simulate a non-JSON body by making json() throw
        response.json = async () => { throw new Error('Invalid JSON'); };
        return response;
    });

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    const result = await adapter.get('/api/tasks');

    assert.equal(result.ok, false);
    assert.equal(result.error.status, 500);
    assert.equal(result.error.code, 'http_error');
    assert.match(result.error.message, /500/);
});

// ---------------------------------------------------------------------------
// Network error
// ---------------------------------------------------------------------------

test('network error returns ok:false with network_error code', async () => {
    const { fetch } = createMockFetch(() => {
        const error = new TypeError('Failed to fetch');
        error.name = 'TypeError';
        throw error;
    });

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    const result = await adapter.get('/api/tasks');

    assert.equal(result.ok, false);
    assert.equal(result.error.status, 0);
    assert.equal(result.error.code, 'network_error');
    assert.ok(result.requestId);
});

// ---------------------------------------------------------------------------
// Cancellation
// ---------------------------------------------------------------------------

test('AbortError is handled as a cancellation, not a network error', async () => {
    const { fetch } = createMockFetch(() => {
        const error = new Error('The operation was aborted');
        error.name = 'AbortError';
        throw error;
    });

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    const result = await adapter.get('/api/tasks');

    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'cancelled');
    assert.equal(result.error.status, 0);
});

test('external signal cancels the request', async () => {
    const { fetch, calls } = createMockFetch((url, options) => {
        // Simulate a fetch that rejects when the signal is aborted
        return new Promise((resolve, reject) => {
            options.signal.addEventListener('abort', () => {
                const error = new Error('The operation was aborted');
                error.name = 'AbortError';
                reject(error);
            });
        });
    });

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    const controller = new AbortController();

    const promise = adapter.get('/api/tasks', { signal: controller.signal });
    controller.abort();

    const result = await promise;

    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'cancelled');
});

// ---------------------------------------------------------------------------
// Timeout
// ---------------------------------------------------------------------------

test('timeout aborts a slow request', async () => {
    const { fetch } = createMockFetch((url, options) => {
        // Simulate a fetch that never resolves on its own,
        // but rejects when the signal is aborted (by the timeout)
        return new Promise((resolve, reject) => {
            options.signal.addEventListener('abort', () => {
                const error = new Error('The operation was aborted');
                error.name = 'AbortError';
                reject(error);
            });
        });
    });

    const adapter = createNetworkAdapter({ fetchFn: fetch, timeoutMs: 50 });
    const result = await adapter.get('/api/tasks');

    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'cancelled');
});

// ---------------------------------------------------------------------------
// Correlation ID
// ---------------------------------------------------------------------------

test('correlation ID from caller is sent as X-Request-Id header', async () => {
    const { fetch, calls } = createMockFetch(() =>
        mockResponse(200, { ok: true }),
    );

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    await adapter.get('/api/tasks', { correlationId: 'custom-id-123' });

    assert.equal(calls[0].options.headers['X-Request-Id'], 'custom-id-123');
});

test('correlation ID is generated when not provided', async () => {
    const { fetch, calls } = createMockFetch(() =>
        mockResponse(200, { ok: true }),
    );

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    await adapter.get('/api/tasks');

    const sentId = calls[0].options.headers['X-Request-Id'];
    assert.ok(sentId, 'Should have generated a correlation ID');
    assert.equal(typeof sentId, 'string');
    assert.equal(sentId.length, 36, 'Should be a UUID');
});

test('correlation ID is extracted from response headers', async () => {
    const { fetch } = createMockFetch(() =>
        mockResponse(200, { ok: true }, { 'X-Request-Id': 'server-response-id' }),
    );

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    const result = await adapter.get('/api/tasks');

    assert.equal(result.ok, true);
    assert.equal(result.requestId, 'server-response-id');
});

// ---------------------------------------------------------------------------
// Content-Type and data sending
// ---------------------------------------------------------------------------

test('Content-Type is set to application/json when sending a body', async () => {
    const { fetch, calls } = createMockFetch(() =>
        mockResponse(201, { id: 'task-1' }),
    );

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    await adapter.post('/api/tasks', { title: 'New task' });

    assert.equal(calls[0].options.headers['Content-Type'], 'application/json');
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(calls[0].options.body, JSON.stringify({ title: 'New task' }));
});

test('Content-Type is not set when there is no body (GET)', async () => {
    const { fetch, calls } = createMockFetch(() =>
        mockResponse(200, []),
    );

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    await adapter.get('/api/tasks');

    assert.equal(calls[0].options.headers['Content-Type'], undefined);
});

test('caller can override Content-Type', async () => {
    const { fetch, calls } = createMockFetch(() =>
        mockResponse(200, []),
    );

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    await adapter.post('/api/upload', { data: 'x' }, {
        headers: { 'Content-Type': 'text/plain' },
    });

    assert.equal(calls[0].options.headers['Content-Type'], 'text/plain');
});

// ---------------------------------------------------------------------------
// Convenience methods
// ---------------------------------------------------------------------------

test('put method sends PUT with body', async () => {
    const { fetch, calls } = createMockFetch(() =>
        mockResponse(200, { id: 'task-1', status: 'done' }),
    );

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    const result = await adapter.put('/api/tasks/task-1/status', { status: 'done' });

    assert.equal(result.ok, true);
    assert.equal(calls[0].options.method, 'PUT');
    assert.equal(calls[0].options.body, JSON.stringify({ status: 'done' }));
});

test('request method works directly with full options', async () => {
    const { fetch, calls } = createMockFetch(() =>
        mockResponse(200, { id: 'task-1' }),
    );

    const adapter = createNetworkAdapter({ fetchFn: fetch });
    const result = await adapter.request('/api/tasks', {
        method: 'POST',
        body: { title: 'Direct' },
    });

    assert.equal(result.ok, true);
    assert.equal(calls[0].options.method, 'POST');
});
