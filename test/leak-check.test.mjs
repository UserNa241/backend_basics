// test/leak-check.test.mjs
//
// S6 Build 4 — Tests for resource-leak verification.
//
// These tests prove the service doesn't leak database connections
// after many operations, using the mock pool and the verifyNoLeak
// function (S6 Lesson 10).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createMockPool } from './helpers/mock-pool.mjs';
import { createRepository } from '../src/db/repository.mjs';
import { createAppService } from '../src/app-service.mjs';
import { verifyNoLeak } from '../src/app-leak-check.mjs';

// ---------------------------------------------------------------------------
// Chunk 3: No-leak test — 1,000 service operations, pool stays stable
// ---------------------------------------------------------------------------

test('the pool does not leak after 1,000 createTask operations', async () => {
    // Step 1: Create the full slice — mock pool → repository → service
    const pool = createMockPool({ max: 5 });
    const repo = createRepository(pool);
    const service = createAppService(repo);

    // Step 2: Warm up the pool. The pool creates connections on
    // demand — it starts empty and creates them as needed. Running
    // one operation first lets the pool reach its steady state, so
    // the "before" measurement reflects a settled pool, not an empty one.
    await service.createTask({
        projectId: 'proj-1',
        title: 'Warm-up task',
        status: 'todo',
    });

    // Step 3: Define the operation to run 1,000 times.
    // Each iteration creates a task with a unique title.
    async function createOneTask(i) {
        await service.createTask({
            projectId: 'proj-1',
            title: `Task ${i}`,
            status: 'todo',
        });
    }

    // Step 4: Run the leak check — 1,000 operations
    const result = await verifyNoLeak(pool, createOneTask, 1000);

    // Step 5: Assert no leak. The pool's idle count should be
    // the same (or greater) after 1,000 operations as before.
    assert.equal(result.iterations, 1000);
    assert.equal(result.leaked, false, `Pool leaked ${result.leakCount} connections!`);
    assert.ok(result.after >= result.before, 'Idle count should not decrease');
});

test('the mock pool reuses idle connections (stays at a steady count)', async () => {
    const pool = createMockPool({ max: 5 });
    const repo = createRepository(pool);
    const service = createAppService(repo);

    // Warm up the pool
    await service.createTask({ projectId: 'p1', title: 'Warm-up', status: 'todo' });

    const idleAfterWarmup = pool._idleCount;
    assert.ok(idleAfterWarmup > 0, 'Pool should have at least one idle connection after warm-up');

    // Run many operations — the pool should reuse the idle connection
    // and not keep creating new ones up to max.
    for (let i = 0; i < 100; i++) {
        await service.createTask({ projectId: 'p1', title: `Task ${i}`, status: 'todo' });
    }

    // The total connection count should not have grown beyond what
    // the warm-up established (the pool reuses idle connections).
    assert.ok(
        pool._totalCount <= 5,
        `Pool should not exceed max (${5}), but has ${pool._totalCount}`,
    );
    assert.equal(pool._idleCount, idleAfterWarmup, 'Idle count should stay stable');
});

// ---------------------------------------------------------------------------
// Chunk 4: Leak-detection test — the check must catch a real leak
// ---------------------------------------------------------------------------

test('verifyNoLeak detects a leaking operation (connect without release)', async () => {
    const pool = createMockPool({ max: 5 });

    // Warm up the pool so it has connections available
    await pool.query('SELECT 1');

    // Define a deliberately LEAKING operation: it borrows a
    // connection via connect() and never calls release().
    // This is the exact failure mode from S6 Lesson 10 — a
    // connection borrowed and never returned.
    async function leakingOperation() {
        const client = await pool.connect();
        // Never calls client.release() — the connection is trapped
        return client;
    }

    // Run the leak check with the leaking operation
    const result = await verifyNoLeak(pool, leakingOperation, 5);

    // The check should detect the leak
    assert.equal(result.leaked, true, 'The leak check should detect the leak');
    assert.ok(result.leakCount > 0, 'Leak count should be greater than zero');
    assert.ok(result.after < result.before, 'Idle count should have dropped');
});

test('verifyNoLeak passes when connect is used with release (safe path)', async () => {
    const pool = createMockPool({ max: 5 });

    // Warm up the pool
    await pool.query('SELECT 1');

    // Define the SAFE version of the same operation: borrow via
    // connect(), use the client, and always release in a finally
    // block. This is the pattern from S6 Lesson 10.
    async function safeOperation() {
        const client = await pool.connect();
        try {
            // Simulate doing work with the client
            return client;
        } finally {
            client.release(); // Always returns the connection
        }
    }

    // Run the leak check with the safe operation
    const result = await verifyNoLeak(pool, safeOperation, 100);

    // The check should report no leak
    assert.equal(result.leaked, false, 'The safe operation should not leak');
    assert.equal(result.leakCount, 0);
});

test('verifyNoLeak passes when using query() (auto-return, no leak risk)', async () => {
    const pool = createMockPool({ max: 5 });

    // Define an operation that uses pool.query() — the safe path.
    // query() auto-borrows and auto-returns the connection.
    async function queryOperation(i) {
        await pool.query('SELECT $1', [i]);
    }

    // No warm-up needed here — query() creates and returns connections
    // within each call, so the pool settles naturally during the run.
    const result = await verifyNoLeak(pool, queryOperation, 100);

    // The check should report no leak
    assert.equal(result.leaked, false, 'query() should not leak');
});

// ---------------------------------------------------------------------------
// Chunk 5: Mock pool behavior + verifyNoLeak result shape
// ---------------------------------------------------------------------------

test('mock pool query() auto-returns the connection', async () => {
    const pool = createMockPool({ max: 5 });

    // Pool starts empty
    assert.equal(pool._idleCount, 0);
    assert.equal(pool._totalCount, 0);

    // After one query(), a connection is created and auto-returned
    await pool.query('SELECT 1');

    assert.equal(pool._totalCount, 1, 'One connection should have been created');
    assert.equal(pool._idleCount, 1, 'The connection should be idle (auto-returned)');
    assert.equal(pool._inUseCount, 0, 'No connections should be in use after query()');
});

test('mock pool connect() without release traps the connection', async () => {
    const pool = createMockPool({ max: 5 });

    // Warm up
    await pool.query('SELECT 1');
    assert.equal(pool._idleCount, 1);

    // Borrow via connect() but never release
    const client = await pool.connect();

    // The connection is now in use, not idle
    assert.equal(pool._idleCount, 0, 'Idle count should drop after connect()');
    assert.equal(pool._inUseCount, 1, 'One connection should be in use');

    // Never releasing = the connection is trapped
    // (client variable is unused — deliberately not released)
    void client;
});

test('mock pool connect() with release restores the connection', async () => {
    const pool = createMockPool({ max: 5 });

    // Warm up
    await pool.query('SELECT 1');
    assert.equal(pool._idleCount, 1);

    // Borrow via connect() and release it
    const client = await pool.connect();
    assert.equal(pool._idleCount, 0);
    assert.equal(pool._inUseCount, 1);

    client.release();

    // The connection is returned to the pool
    assert.equal(pool._idleCount, 1, 'Idle count should restore after release()');
    assert.equal(pool._inUseCount, 0, 'No connections should be in use after release()');
});

test('mock pool respects max capacity', async () => {
    const pool = createMockPool({ max: 3 });

    // Borrow 3 connections via connect() (at max capacity)
    const client1 = await pool.connect();
    const client2 = await pool.connect();
    const client3 = await pool.connect();

    assert.equal(pool._totalCount, 3, 'Pool should have created 3 connections');
    assert.equal(pool._inUseCount, 3, 'All 3 should be in use');
    assert.equal(pool._idleCount, 0, 'None should be idle');

    // Release one — it becomes idle
    client1.release();
    assert.equal(pool._idleCount, 1);
    assert.equal(pool._inUseCount, 2);

    // Release the rest
    client2.release();
    client3.release();
    assert.equal(pool._idleCount, 3);
    assert.equal(pool._inUseCount, 0);

    // Total count never exceeds max
    assert.equal(pool._totalCount, 3);
});

test('verifyNoLeak returns the correct result shape', async () => {
    const pool = createMockPool({ max: 5 });

    await pool.query('SELECT 1'); // warm up

    async function op() {
        await pool.query('SELECT 1');
    }

    const result = await verifyNoLeak(pool, op, 50);

    // The result should have all five properties
    assert.equal(result.before, pool._idleCount >= 1 ? pool._idleCount : 1);
    assert.equal(typeof result.after, 'number');
    assert.equal(result.iterations, 50);
    assert.equal(typeof result.leaked, 'boolean');
    assert.equal(typeof result.leakCount, 'number');

    // When there's no leak, leakCount should be 0
    assert.equal(result.leaked, false);
    assert.equal(result.leakCount, 0);

    // before and after should match (no leak)
    assert.equal(result.after, result.before);
});
