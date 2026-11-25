// src/app-errors.mjs
//
// S6 Build 3 — Domain-level error types for database failures.
//
// These are the error types the application service throws when the
// database fails, classified according to S6 Lesson 7's four-way
// taxonomy:
//
//   Category 1: Invalid input        → ValidationError   (Build 2, in app-validation.mjs)
//   Category 2: Constraint rejection  → ConstraintError  (this file)
//   Category 3: Dependency failure   → DependencyError  (this file)
//   Category 4: Unexpected error     → passes through as-is
//
// These are DOMAIN-level errors, not HTTP errors. The service
// throws them to say "here is what kind of failure this is." A
// later mapping step (Chunk 5) converts them to HTTP errors for
// the error boundary to shape into responses.

/**
 * A domain-level error for database constraint violations.
 *
 * This is Category 2 from Lesson 7: the database rejected the data
 * because it violated a rule — a duplicate email, a broken foreign
 * key, a CHECK constraint failure. The client sent bad data, but
 * the rejection came from the database's constraints.
 *
 * The client is at fault, so this maps to a 409 Conflict response.
 *
 * @property {string} field - The name of the field that violated the constraint.
 * @property {string} code - The PostgreSQL error code (e.g. '23505' for unique violation).
 */
export class ConstraintError extends Error {
    constructor(field, code, message) {
        super(message);
        this.name = 'ConstraintError';
        this.field = field;
        this.code = code;
    }
}

/**
 * A domain-level error for dependency failures.
 *
 * This is Category 3 from Lesson 7: the database is unable to serve
 * the request at all — a query timeout, a lost connection, the
 * database server is overloaded. The client did nothing wrong; the
 * server-side dependency failed.
 *
 * This maps to a 503 Service Unavailable response.
 *
 * @property {Error} cause - The original error that caused the dependency failure.
 */
export class DependencyError extends Error {
    constructor(cause, message) {
        super(message);
        this.name = 'DependencyError';
        this.cause = cause;
    }
}

/**
 * Classifies a raw database error into a domain-level error.
 *
 * The `pg` driver returns errors with a `code` property containing
 * a PostgreSQL error code. This function inspects that code and
 * returns the appropriate domain error:
 *
 *   - '23505' (unique violation)      → ConstraintError
 *   - '23503' (foreign key violation) → ConstraintError
 *   - '57014' (statement timeout)     → DependencyError
 *   - anything else                   → returns the original error unchanged
 *
 * Returning the original error for unrecognized codes is deliberate:
 * an unrecognized database error is an unexpected failure (Category 4
 * from Lesson 7). It should pass through to the error boundary as-is
 * and be handled as a 500, not be misclassified as something it isn't.
 *
 * @param {Error} error - The raw database error from the `pg` driver.
 * @returns {Error} A domain-level error (ConstraintError or
 *   DependencyError), or the original error if the code is unrecognized.
 */
export function classifyDatabaseError(error) {
    // Category 2: Constraint violations — the client sent bad data.
    // 23505 = unique_violation (duplicate email, duplicate key)
    // 23503 = foreign_key_violation (reference to a non-existent row)
    if (error.code === '23505') {
        return new ConstraintError('id', error.code, 'A record with this already exists.');
    }

    if (error.code === '23503') {
        return new ConstraintError('id', error.code, 'The referenced record does not exist');
    }

    // Category 3: Dependency failure — the database can't serve the request.
    // 57014 = query_canceled (statement timeout)
    if (error.code === '57014') {
        return new DependencyError(error, 'The database is currently unable to process this request. Please try again later.');
    }

    // Category 4: Unexpected error — pass through unchanged.
    // The error boundary will handle it as a 500.
    return error;
}






