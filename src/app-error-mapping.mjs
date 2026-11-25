// src/app-error-mapping.mjs
//
// S6 Build 3 — HTTP error mapping.
//
// This module is the bridge between the domain layer and the HTTP
// layer. The application service throws domain-level errors
// (ValidationError, ConstraintError, DependencyError) that say
// "here is what kind of failure this is." The S3 error boundary
// (src/http/error.mjs) handles HttpError instances and shapes them
// into HTTP responses.
//
// toHttpError() converts a domain error into the right HttpError:
//
//   ValidationError    → 400 Bad Request          (client sent bad data)
//   ConstraintError    → 409 Conflict             (database rejected the data)
//   DependencyError    → 503 Service Unavailable  (database can't serve the request)
//   anything else      → 500 Internal Server Error (unexpected — redact details)

import {HttpError} from "./http/error.mjs";
import {ConstraintError, DependencyError} from "./app-errors.mjs";
import {ValidationError} from "./app-validation.mjs";

/**
 * Converts a domain-level error into an HttpError.
 *
 * The service throws domain errors; the error boundary handles
 * HttpErrors. This function is the translation between the two.
 *
 * @param {Error} domainError - The domain error thrown by the service.
 * @returns {HttpError} An HttpError with the correct status code,
 *   machine-readable code, and client-safe detail message.
 */
export function toHttpError(domainError) {
    // Category 1: Invalid input — the application caught bad data.
    // The client is at fault and should fix the data.
    if (domainError instanceof ValidationError) {
        return new HttpError({
            status: 400,
            code: 'validation_error',
            detail: domainError.message,
        });
    }

    // Category 2: Constraint rejection — the database rejected the data.
    // The client is at fault (sent data that violates a rule).
    if (domainError instanceof ConstraintError) {
        return new HttpError({
            status: 409,
            code: 'constraint_violation',
            detail: domainError.message,
        });
    }

    // Category 3: Dependency failure — the database can't serve the request.
    // The client is not at fault. The cause is preserved for logging.
    if (domainError instanceof DependencyError) {
        return new HttpError({
            status: 503,
            code: 'dependency_unavailable',
            detail: domainError.message,
            cause: domainError.cause,
        });
    }

    // Category 4: Unexpected error — redact the detail for the client.
    // The real error is preserved as cause for the operator's logs.
    return new HttpError({
        status: 500,
        code: 'internal_error',
        detail: 'An unexpected error occurred. Please try again later.',
        cause: domainError,
    });
}










