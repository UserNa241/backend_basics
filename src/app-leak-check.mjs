// src/app-leak-check.mjs
//
// S6 Build 4 — Resource-leak verification.
//
// A leak doesn't show up in development — it shows up in production,
// slowly, silently, and by the time it's visible, the damage is done.
// This function is the verification mechanism from S6 Lesson 10:
// it runs many operations and checks that the pool's available
// connections are the same after as they were before.
//
// If the idle count drops, connections were borrowed and never
// returned — a leak. The function reports this so the caller can
// act on it.

/**
 * Runs an operation many times and checks the pool for leaks.
 *
 * The function works with any pool that exposes an `_idleCount`
 * property — the mock pool from test/helpers/mock-pool.mjs or a
 * real pg Pool. It is pool-agnostic: it only reads the pool's
 * state, it doesn't manage connections itself.
 *
 * @param {object} pool - A pool with an `_idleCount` property.
 * @param {function} runOperation - An async function to run once
 *   per iteration. It receives the iteration number.
 * @param {number} iterations - How many times to run the operation.
 *   1,000 is the recommended threshold: a single operation won't
 *   reveal a leak, but 1,000 makes any leak unmistakable.
 *
 * @returns {Promise<object>} A result object:
 *   {
 *     before:    number  — idle connections before the run
 *     after:     number  — idle connections after the run
 *     iterations: number  — how many operations were run
 *     leaked:    boolean — true if idle count dropped
 *     leakCount: number  — how many connections leaked (before - after)
 *   }
 */

export async function verifyNoLeak (pool, runOperation, iterations) {
    // Step 1: Read the pool's state before running anything
    const before = pool._idleCount;

    // Step 2: Run the operation `iterations` times, awaiting each.
    // Awaiting each one is important — we need every operation to
    // complete (and every connection to be returned) before we
    // measure the pool again.
    for (let i = 0; i < iterations; i++) {
        await runOperation(i);
    }

    // Step 3: Read the pool's state after all operations have run.
    const after = pool._idleCount;

    // Step 4: Compare. If the idle count dropped, connections leaked.
    const leaked = after < before;

    const leakCount = before - after;

    return {
        before,
        after,
        iterations,
        leaked,
        leakCount,
    };

}
















