// test/client/retry-adapter.test.mjs
//
// S7 Build 3 — Tests for the retry wrapper.
//
// Uses a mock inner adapter as the seam (the same way the network
// adapter tests use a mock fetch). The mock adapter's request
// method returns controlled results and records every call so we
// can verify retry behavior and idempotency key propagation.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createRetryAdapter } from '../../src/client/retry-adapter.mjs';

// ---------------------------------------------------------------------------
// Mock inner adapter — the seam
// ---------------------------------------------------------------------------

/**
 * Creates a mock adapter that returns a sequence of results,
 * one per call. Records all calls for inspection.
 *
 * @param {object[]} results - The results to return, in order.
 *   Each result is either { ok: true, ... } or
 *   { ok: false, error: { status, code, message }, requestId }.
 */
function createMockAdapter(results) {
    const calls = [];
    let callIndex = 0;

    const adapter = {
        async request(url, requestOptions) {
            calls.push({ url, requestOptions });
            const result = results[callIndex] ?? results[results.length - 1];
            callIndex += 1;
            return result;
        },
    };

    return { adapter, calls };
}

/**
 * Helper to build a success result.
 */
function successResult(data = {}) {
    return { ok: true, data, status: 200, statusText: 'OK', headers: [], requestId: 'req-1' };
}

/**
 * Helper to build a failure result.
 */
function errorResult(status, code, message = 'Error') {
    return { ok: false, error: { status, code, message }, requestId: 'req-1' };
}

// ---------------------------------------------------------------------------
// Success on first attempt
// ---------------------------------------------------------------------------

test('succeeds on first attempt — no retry', async () => {
    const { adapter, calls } = createMockAdapter([successResult({ id: 'task-1' })]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2 });

    const result = await wrapper.get('/api/tasks');

    assert.equal(result.ok, true);
    assert.equal(calls.length, 1, 'Should only call the inner adapter once');
});

// ---------------------------------------------------------------------------
// Retry on 503, then succeed
// ---------------------------------------------------------------------------

test('retries on 503 and succeeds on the next attempt', async () => {
    const { adapter, calls } = createMockAdapter([
        errorResult(503, 'dependency_unavailable', 'Server busy'),
        successResult({ id: 'task-1' }),
    ]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    const result = await wrapper.get('/api/tasks');

    assert.equal(result.ok, true);
    assert.equal(calls.length, 2, 'Should retry once after the 503');
});

// ---------------------------------------------------------------------------
// Retry on network error, then succeed
// ---------------------------------------------------------------------------

test('retries on network_error and succeeds on the next attempt', async () => {
    const { adapter, calls } = createMockAdapter([
        errorResult(0, 'network_error', 'Network problem'),
        successResult({ id: 'task-1' }),
    ]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    const result = await wrapper.get('/api/tasks');

    assert.equal(result.ok, true);
    assert.equal(calls.length, 2, 'Should retry once after the network error');
});

// ---------------------------------------------------------------------------
// No retry on non-retryable errors
// ---------------------------------------------------------------------------

test('does not retry on 409 Conflict', async () => {
    const { adapter, calls } = createMockAdapter([
        errorResult(409, 'constraint_violation', 'Already exists'),
    ]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    const result = await wrapper.get('/api/tasks');

    assert.equal(result.ok, false);
    assert.equal(result.error.status, 409);
    assert.equal(calls.length, 1, 'Should not retry a 409');
});

test('does not retry on 400 Bad Request', async () => {
    const { adapter, calls } = createMockAdapter([
        errorResult(400, 'invalid_request', 'Bad input'),
    ]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    const result = await wrapper.get('/api/tasks');

    assert.equal(result.ok, false);
    assert.equal(calls.length, 1, 'Should not retry a 400');
});

// ---------------------------------------------------------------------------
// Max retries exhausted
// ---------------------------------------------------------------------------

test('gives up after maxRetries exhausted and returns the last error', async () => {
    // 503 on every attempt — should retry maxRetries times, then stop.
    const { adapter, calls } = createMockAdapter([
        errorResult(503, 'dependency_unavailable'),
    ]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    const result = await wrapper.get('/api/tasks');

    assert.equal(result.ok, false);
    assert.equal(result.error.status, 503);
    assert.equal(calls.length, 3, 'Should attempt 3 times total (1 + 2 retries)');
});

// ---------------------------------------------------------------------------
// Idempotency key — POST
// ---------------------------------------------------------------------------

test('generates an idempotency key for POST requests', async () => {
    const { adapter, calls } = createMockAdapter([successResult({ id: 'task-1' })]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    await wrapper.post('/api/tasks', { title: 'New task' });

    const sentHeaders = calls[0].requestOptions.headers;
    assert.ok(sentHeaders['Idempotency-Key'], 'Should have an idempotency key');
    assert.equal(typeof sentHeaders['Idempotency-Key'], 'string');
    assert.equal(sentHeaders['Idempotency-Key'].length, 36, 'Should be a UUID');
});

test('does not generate an idempotency key for GET requests', async () => {
    const { adapter, calls } = createMockAdapter([successResult()]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    await wrapper.get('/api/tasks');

    const sentHeaders = calls[0].requestOptions.headers;
    assert.equal(sentHeaders['Idempotency-Key'], undefined, 'GET should not have a key');
});

test('idempotency key is the same across retries', async () => {
    const { adapter, calls } = createMockAdapter([
        errorResult(503, 'dependency_unavailable'),
        successResult({ id: 'task-1' }),
    ]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    await wrapper.post('/api/tasks', { title: 'New task' });

    const firstKey = calls[0].requestOptions.headers['Idempotency-Key'];
    const secondKey = calls[1].requestOptions.headers['Idempotency-Key'];
    assert.ok(firstKey, 'First attempt should have a key');
    assert.equal(firstKey, secondKey, 'Retry should reuse the same key');
});

test('respects a caller-provided idempotency key', async () => {
    const { adapter, calls } = createMockAdapter([successResult({ id: 'task-1' })]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    await wrapper.post('/api/tasks', { title: 'New task' }, {
        headers: { 'Idempotency-Key': 'caller-provided-key' },
    });

    const sentHeaders = calls[0].requestOptions.headers;
    assert.equal(sentHeaders['Idempotency-Key'], 'caller-provided-key');
});

// ---------------------------------------------------------------------------
// Convenience methods
// ---------------------------------------------------------------------------

test('put method generates an idempotency key', async () => {
    const { adapter, calls } = createMockAdapter([successResult({ id: 'task-1' })]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    await wrapper.put('/api/tasks/task-1', { status: 'done' });

    const sentHeaders = calls[0].requestOptions.headers;
    assert.ok(sentHeaders['Idempotency-Key'], 'PUT should have an idempotency key');
});

test('request method works directly with full options', async () => {
    const { adapter, calls } = createMockAdapter([successResult({ id: 'task-1' })]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    const result = await wrapper.request('/api/tasks', {
        method: 'POST',
        body: { title: 'Direct' },
    });

    assert.equal(result.ok, true);
    assert.equal(calls[0].requestOptions.method, 'POST');
});

// ---------------------------------------------------------------------------
// Factory validation
// ---------------------------------------------------------------------------

test('throws if no adapter is provided', () => {
    assert.throws(() => createRetryAdapter({}), TypeError);
});

test('throws if adapter does not have a request method', () => {
    assert.throws(() => createRetryAdapter({ adapter: {} }), TypeError);
});

// ---------------------------------------------------------------------------
// Cancellation: user-cancellation vs timeout-cancellation (Build 5)
// ---------------------------------------------------------------------------

test('retries on timeout-cancellation (no external signal)', async () => {
    // No external signal is provided, so the cancellation is from
    // the adapter's internal timeout. This is retryable.
    const { adapter, calls } = createMockAdapter([
        errorResult(0, 'cancelled', 'The request was cancelled.'),
        successResult({ id: 'task-1' }),
    ]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    const result = await wrapper.get('/api/tasks');

    assert.equal(result.ok, true);
    assert.equal(calls.length, 2, 'Should retry after timeout-cancellation');
});

test('does not retry on user-cancellation (external signal aborted)', async () => {
    // The caller provides an external signal and aborts it.
    // This is an intentional user-cancellation — NOT a timeout.
    // The retry wrapper must NOT retry.
    const { adapter, calls } = createMockAdapter([
        errorResult(0, 'cancelled', 'The request was cancelled.'),
    ]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    const controller = new AbortController();
    controller.abort(); // Abort immediately — user-cancellation

    const result = await wrapper.get('/api/tasks', { signal: controller.signal });

    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'cancelled');
    assert.equal(calls.length, 1, 'Should NOT retry after user-cancellation');
});

test('user-cancellation is not retried even when retryable error precedes it', async () => {
    // The first attempt gets a 503 (retryable), then the user
    // cancels (signal aborted) before the retry. The retry should
    // not happen because the signal is aborted.
    const { adapter, calls } = createMockAdapter([
        errorResult(503, 'dependency_unavailable'),
        errorResult(0, 'cancelled', 'The request was cancelled.'),
    ]);
    const wrapper = createRetryAdapter({ adapter, maxRetries: 2, retryDelayMs: 10 });

    const controller = new AbortController();

    // Send the request, then abort before the retry delay elapses
    const promise = wrapper.get('/api/tasks', { signal: controller.signal });
    controller.abort();

    const result = await promise;

    assert.equal(result.ok, false);
    // The 503 was retryable, but the user cancelled before the
    // retry. The second call should NOT happen.
    assert.equal(calls.length, 1, 'Should not retry after user cancels');
});
