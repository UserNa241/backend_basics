// test/helpers/mock-pool.mjs
//
// S6 Build 4 — A mock connection pool for resource-leak verification.
//
// This simulates the behavior of a pg Pool without needing a live
// PostgreSQL server. It tracks the pool's state — how many
// connections exist, how many are idle (available), how many are
// currently borrowed — so that a leak check can measure the pool
// before and after many operations.
//
// Two borrowing paths, matching the real pg library:
//
//   pool.query()   — borrows a connection, runs the query,
//                    AUTO-RETURNS the connection. This is the safe
//                    path. No leak risk.
//
//   pool.connect() — borrows a connection and gives the caller a
//                    client. The caller MUST call client.release()
//                    to return it. This is the leak-risk path.

/**
 * Creates a mock connection pool.
 *
 * @param {object} [options] - Pool options.
 * @param {number} [options.max=5] - Maximum number of connections
 *   the pool can hold.
 */

export function createMockPool({max = 5} = {}) {
    //Pool state
    //total connections
    let _totalCount = 0;

    //Idle connections
    let _idleCount = 0;

    //Connection borrowed
    let _inUseCount = 0;

    // --- Internal helper: borrow a connection ---

    /**
     * Borrows a connection from the pool. Creates a new one if
     * the pool isn't at max capacity.
     */
    function borrowConnection() {
        if (_idleCount > 0) {
            //Use the idle conncetion
            _idleCount -= 1;
        } else if (_inUseCount < max){
            //No idle connection, but pool is below capacity
            _totalCount += 1;
        } else {
            _idleCount -= 1;
        }
        _inUseCount += 1;
        return {isMockConnection : true};
    }

    /**
     * Returns a connection to the pool (makes it idle again).
     */
    function returnConnection() {
        _inUseCount -= 1;
        _idleCount += 1;
    }

    // --- Public API: pool.query() — the safe path ---

    /**
     * Simulates pool.query(): borrows a connection, runs the query,
     * and automatically returns the connection. No leak risk.
     *
     * Returns a fake result object. The connection is returned to
     * the pool before this function resolves.
     */
    async function query(sql, params) {
        const conn = borrowConnection();

        //Simulate running the query
        const result = { rows: [{id: 'mock-row'}], rowCount: 1};

        // Auto-return the connection
        returnConnection(conn);

        return result;
    }

    // --- Public API: pool.connect() — the leak-risk path ---

    /**
     * Simulates pool.connect(): borrows a connection and returns a
     * client object. The caller MUST call client.release() to return
     * the connection. If they forget, the connection leaks.
     *
     * Returns a client with a release() method.
     */
    async function connect() {
        const conn = borrowConnection();

        // The client the server calls
        const client = {
            isMockConnection: true,
            /**
             * Returns the connection to the pool.
             * This is the caller's responsibility.
             */
            release() {
                returnConnection(conn);
            },

        };
        return client;
    }

    // --- Expose state for the leak check ---

    // These are the same property names the real pg Pool uses,
    // so verifyNoLeak can read them from either a mock or a real pool.
    const pool = {
        query,
        connect,

        // Read_only state
        get _idleCount() {
            return _idleCount;
        },

        get _totalCount() {
            return _totalCount;
        },

        get _inUseCount() {
            return _inUseCount;
        },

        max,

    };

    return pool;

}
