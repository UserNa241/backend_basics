// test/app-errors.test.mjs
//
// S6 Build 3 — Tests for failure handling.
//
// Three groups of tests:
//   1. classifyDatabaseError — maps PostgreSQL error codes to
//      the right domain error (ConstraintError, DependencyError,
//      or passes through).
//   2. Service operations — when the repository throws a database
//      error, the service catches it and throws the classified
//      domain error.
//   3. toHttpError — maps domain errors to HttpError with the
//      correct status code.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    ConstraintError,
    DependencyError,
    classifyDatabaseError,
} from '../src/app-errors.mjs';
import { ValidationError } from '../src/app-validation.mjs';
import { createAppService } from '../src/app-service.mjs';
import { toHttpError } from '../src/app-error-mapping.mjs';
import { HttpError } from '../src/http/error.mjs';

// ---------------------------------------------------------------------------
// Mock repository — can throw simulated database errors on command.
// ---------------------------------------------------------------------------

function createMockRepo({ throwOn } = {}) {
    const calls = [];

    function maybeThrow(fn, args) {
        calls.push({ fn, args });
        if (throwOn && throwOn.fn === fn) {
            throw throwOn.error;
        }
    }

    return {
        calls,

        async insertUser(input) {
            maybeThrow('insertUser', input);
            return { id: 'u1', email: input.email, name: input.name, created_at: '2024-01-01T00:00:00.000Z' };
        },

        async getUserByEmail(email) {
            maybeThrow('getUserByEmail', email);
            return { id: 'u1', email, name: 'Alice', created_at: '2024-01-01T00:00:00.000Z' };
        },

        async insertProject(input) {
            maybeThrow('insertProject', input);
            return { id: 'p1', owner_id: input.ownerId, name: input.name, description: input.description, created_at: '2024-01-01T00:00:00.000Z' };
        },

        async insertTask(input) {
            maybeThrow('insertTask', input);
            return { id: 't1', project_id: input.projectId, title: input.title, status: input.status, created_at: '2024-01-01T00:00:00.000Z' };
        },

        async updateTaskStatus(id, status) {
            maybeThrow('updateTaskStatus', { id, status });
            return { id, project_id: 'p1', title: 'Task', status, created_at: '2024-01-01T00:00:00.000Z' };
        },
    };
}

// ---------------------------------------------------------------------------
// Part 1: classifyDatabaseError
// ---------------------------------------------------------------------------

test('classifyDatabaseError maps 23505 to ConstraintError', () => {
    const rawError = { code: '23505', message: 'duplicate key value violates unique constraint' };
    const result = classifyDatabaseError(rawError);

    assert.ok(result instanceof ConstraintError);
    assert.equal(result.code, '23505');
    assert.match(result.message, /already exists/);
});

test('classifyDatabaseError maps 23503 to ConstraintError', () => {
    const rawError = { code: '23503', message: 'insert or update on table violates foreign key constraint' };
    const result = classifyDatabaseError(rawError);

    assert.ok(result instanceof ConstraintError);
    assert.equal(result.code, '23503');
    assert.match(result.message, /referenced record/);
});

test('classifyDatabaseError maps 57014 to DependencyError', () => {
    const rawError = { code: '57014', message: 'canceling statement due to statement timeout' };
    const result = classifyDatabaseError(rawError);

    assert.ok(result instanceof DependencyError);
    assert.equal(result.cause, rawError);
    assert.match(result.message, /unable to process/);
});

test('classifyDatabaseError passes through unknown codes unchanged', () => {
    const rawError = { code: '99999', message: 'some unclassified error' };
    const result = classifyDatabaseError(rawError);

    // Should return the original error, not a new one
    assert.equal(result, rawError);
});

test('classifyDatabaseError passes through errors with no code unchanged', () => {
    const rawError = new Error('connection lost');
    const result = classifyDatabaseError(rawError);

    assert.equal(result, rawError);
});

// ---------------------------------------------------------------------------
// Part 2: Service operations — database errors become classified domain errors
// ---------------------------------------------------------------------------

test('createUser throws ConstraintError when repo throws unique violation', async () => {
    const repo = createMockRepo({
        throwOn: { fn: 'insertUser', error: { code: '23505', message: 'duplicate key' } },
    });
    const service = createAppService(repo);

    await assert.rejects(
        service.createUser({ email: 'a@b.com', name: 'Alice', passwordHash: 'hash' }),
        (err) => {
            assert.ok(err instanceof ConstraintError);
            assert.equal(err.code, '23505');
            return true;
        },
    );
});

test('createUser throws DependencyError when repo throws timeout', async () => {
    const repo = createMockRepo({
        throwOn: { fn: 'insertUser', error: { code: '57014', message: 'statement timeout' } },
    });
    const service = createAppService(repo);

    await assert.rejects(
        service.createUser({ email: 'a@b.com', name: 'Alice', passwordHash: 'hash' }),
        (err) => {
            assert.ok(err instanceof DependencyError);
            assert.equal(err.cause.code, '57014');
            return true;
        },
    );
});

test('createUser passes through unexpected errors unchanged', async () => {
    const unexpected = new Error('unexpected database crash');
    unexpected.code = '00000';
    const repo = createMockRepo({
        throwOn: { fn: 'insertUser', error: unexpected },
    });
    const service = createAppService(repo);

    await assert.rejects(
        service.createUser({ email: 'a@b.com', name: 'Alice', passwordHash: 'hash' }),
        (err) => err === unexpected,
    );
});

test('createUser still works when repo succeeds (happy path)', async () => {
    const repo = createMockRepo();
    const service = createAppService(repo);

    const result = await service.createUser({
        email: 'a@b.com',
        name: 'Alice',
        passwordHash: 'hash',
    });

    assert.equal(result.id, 'u1');
    assert.equal(result.email, 'a@b.com');
});

test('getUserByEmail throws DependencyError when repo throws timeout', async () => {
    const repo = createMockRepo({
        throwOn: { fn: 'getUserByEmail', error: { code: '57014', message: 'statement timeout' } },
    });
    const service = createAppService(repo);

    await assert.rejects(
        service.getUserByEmail('a@b.com'),
        (err) => err instanceof DependencyError,
    );
});

test('createProject throws ConstraintError when repo throws foreign key violation', async () => {
    const repo = createMockRepo({
        throwOn: { fn: 'insertProject', error: { code: '23503', message: 'FK violation' } },
    });
    const service = createAppService(repo);

    await assert.rejects(
        service.createProject({ ownerId: 'u1', name: 'Project' }),
        (err) => {
            assert.ok(err instanceof ConstraintError);
            assert.equal(err.code, '23503');
            return true;
        },
    );
});

test('createTask throws ConstraintError when repo throws foreign key violation', async () => {
    const repo = createMockRepo({
        throwOn: { fn: 'insertTask', error: { code: '23503', message: 'FK violation' } },
    });
    const service = createAppService(repo);

    await assert.rejects(
        service.createTask({ projectId: 'p1', title: 'Task', status: 'todo' }),
        (err) => err instanceof ConstraintError,
    );
});

test('updateTaskStatus throws DependencyError when repo throws timeout', async () => {
    const repo = createMockRepo({
        throwOn: { fn: 'updateTaskStatus', error: { code: '57014', message: 'statement timeout' } },
    });
    const service = createAppService(repo);

    await assert.rejects(
        service.updateTaskStatus('t1', 'done'),
        (err) => err instanceof DependencyError,
    );
});

test('ValidationError is not caught by the database error handler', async () => {
    // When input is invalid, ValidationError should propagate directly —
    // it should NOT be caught and reclassified as a database error.
    const repo = createMockRepo();
    const service = createAppService(repo);

    await assert.rejects(
        service.createUser({ name: 'Alice' }), // missing email
        (err) => {
            assert.ok(err instanceof ValidationError);
            assert.notEqual(err.constructor, ConstraintError);
            return true;
        },
    );

    // The repository should NOT have been called
    assert.equal(repo.calls.length, 0);
});

// ---------------------------------------------------------------------------
// Part 3: toHttpError — domain errors map to correct HTTP status codes
// ---------------------------------------------------------------------------

test('toHttpError maps ValidationError to 400', () => {
    const domainError = new ValidationError('email', 'Field "email" is required.');
    const httpError = toHttpError(domainError);

    assert.ok(httpError instanceof HttpError);
    assert.equal(httpError.status, 400);
    assert.equal(httpError.code, 'validation_error');
    assert.equal(httpError.detail, 'Field "email" is required.');
});

test('toHttpError maps ConstraintError to 409', () => {
    const domainError = new ConstraintError('id', '23505', 'A record with this key already exists.');
    const httpError = toHttpError(domainError);

    assert.ok(httpError instanceof HttpError);
    assert.equal(httpError.status, 409);
    assert.equal(httpError.code, 'constraint_violation');
    assert.equal(httpError.detail, 'A record with this key already exists.');
});

test('toHttpError maps DependencyError to 503', () => {
    const originalError = { code: '57014', message: 'statement timeout' };
    const domainError = new DependencyError(originalError, 'The database is currently unable to process this request.');
    const httpError = toHttpError(domainError);

    assert.ok(httpError instanceof HttpError);
    assert.equal(httpError.status, 503);
    assert.equal(httpError.code, 'dependency_unavailable');
    assert.equal(httpError.cause, originalError);
});

test('toHttpError maps unknown errors to 500 with redacted detail', () => {
    const domainError = new Error('TypeError: Cannot read property id of undefined');
    const httpError = toHttpError(domainError);

    assert.ok(httpError instanceof HttpError);
    assert.equal(httpError.status, 500);
    assert.equal(httpError.code, 'internal_error');

    // The detail should be the safe generic message, NOT the real error
    assert.equal(httpError.detail, 'An unexpected error occurred. Please try again later.');
    assert.notEqual(httpError.detail, 'TypeError: Cannot read property id of undefined');

    // The real error is preserved as cause for logging
    assert.equal(httpError.cause, domainError);
});
