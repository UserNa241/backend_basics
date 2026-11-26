// src/client/retry-adapter.mjs
//
// S7 Build 3 — The retry wrapper.
//
// This module sits on top of the network adapter (Build 1) and adds
// the two ideas from Lesson 5:
//
//   - Retry: when the adapter reports a retryable failure (503,
//     502, 504, network error, timeout), wait a short moment and
//     send the request again. Stop after a configurable number of
//     attempts.
//
//   - Idempotency: for POST and PUT requests, generate an
//     idempotency key so that retrying the same logical request
//     cannot create duplicates on the server.

/**
 * Creates a retry wrapper around a network adapter.
 *
 * @param {object} options - Retry options.
 * @param {object} options.adapter - The inner adapter to wrap
 *   (created by createNetworkAdapter). Must have a request method.
 * @param {number} [options.maxRetries=2] - How many times to
 *   retry after the initial attempt. Total attempts = maxRetries + 1.
 * @param {number} [options.retryDelayMs=200] - How long to wait
 *   between retry attempts, in milliseconds.
 *
 * @returns {object} A retry wrapper with request, get, post, put methods.
 */

export function createRetryAdapter (options = {}) {
    const {
        adapter,
        maxRetries = 2,
        retryDelayMs = 200,
    } = options;

    if (!adapter || typeof adapter.request !== 'function' ) {
        throw new TypeError('Retry adapter requires an adapter with a request method');
    }

    /**
     * Determines whether a failure is worth retrying.
     *
     * Retryable failures are infrastructure problems that are likely
     * to resolve on a second attempt:
     *   - network_error (status 0) — the request may never have
     *     reached the server
     *   - cancelled (status 0) — the request timed out; it may or
     *     may not have been processed
     *   - HTTP 502, 503, 504 — server-side infrastructure failures
     *
     * Non-retryable failures are business-logic errors where
     * retrying would just send the same broken request again:
     *   - 400, 401, 404, 409, and all other 4xx except those above
     *   - any other error code not listed as retryable
     *
     * @param {object} result - The adapter failure result:
     *   { ok: false, error: { status, code, message } }
     *
     * @returns {boolean} True if the failure should be retried.
     */
    function isRetryableError(result) {
        const status =  result.error?.status;
        const code = result.error?.code;

        // Network errors and cancellations (timeout) are retryable.
        // These mean the request may not have been processed at all.
        if (code === 'network_error' || code === 'cancelled') {
            return true;
        }

        // Server-side infrastructure failures are retryable.
        // 502 (bad gateway), 503 (unavailable), 504 (gateway timeout)
        // are all temporary server problems.
        if (status === 502 || status === 503 || status === 504) {
            return true;
        }

        return false;
    }

    /**
     * Makes a request, retrying on retryable failures.
     *
     * Currently this just delegates to the inner adapter — retry
     * logic is added in the next chunks.
     *
     * @param {string} url - The URL to request.
     * @param {object} [requestOptions] - Options passed through to
     *   the inner adapter (method, headers, body, signal, etc.).
     *
     * @returns {Promise<object>} The inner adapter's result.
     */
    async function request (url, requestOptions = {}) {


        // Destructure the method and headers so we can inspect and
        // modify them for idempotency.
        const method = requestOptions.method ?? 'GET';
        const callerHeaders = requestOptions.headers ?? {};

        // --- Idempotency key (Chunk 4) ---
        // For POST and PUT requests, generate a unique idempotency key
        // before the first attempt. This key is included in the request
        // headers on EVERY retry, so the server can recognize that
        // retries are the same logical request and avoid creating
        // duplicates. (Lesson 5: POST is not idempotent — retrying
        // it without a key risks duplicate data.)
        //
        // The key is generated once here, outside the loop, so all
        // retries of the same logical request reuse the same key.
        // If the caller already provided an Idempotency-Key header,
        // we keep it — they may have generated one themselves.
        let idempotencyKey = null;

        const isMethodThatCanDupicate = method === 'POST' || method === 'PUT';

        if (isMethodThatCanDupicate) {
            idempotencyKey = callerHeaders['Idempotency-Key'] || callerHeaders['idempotency-key'] || crypto.randomUUID();
        }

        // Build the merged headers that will be passed to the inner
        // adapter on every attempt. The idempotency key (if generated)
        // is included here so it travels with the request and its retries.
        const mergedHeaders = {...callerHeaders};
        if (idempotencyKey) {
            mergedHeaders['Idempotency-Key'] = idempotencyKey;
        }

        // Build the effective request options that the inner adapter
        // will receive. We pass the merged headers instead of the
        // caller's original headers.
        const effectiveRequestOptions = {
            ...requestOptions,
            headers: mergedHeaders,
        };

        //Attempt counter: 0
        let attempt = 0;

        while (true) {
            // Send the request to internal adapter
            const result = await adapter.request(url, effectiveRequestOptions);

            // Success return immediately
            if (result.ok) {
                return result;
            }

            //Failure Check if this kind of error is retryable
            if (!isRetryableError(result)) {
                return result;
            }

            // The error is retryable. But if it's a cancellation AND
            // the caller's external signal was aborted, this was a
            // user-initiated cancel — NOT a timeout. The user doesn't
            // want this request anymore, so we must not retry it.
            // (Lesson 9: retry must respect intentional cancellation.)
            if(requestOptions.signal?.aborted) {
                //User cancellation. Do not retry, return the error
                return result;
            }

            if (attempt >= maxRetries) {
                return result;
            }

            attempt += 1;

            // Wait retryDelayMs
            if (retryDelayMs) {
                await new Promise((resolve) => {
                    setTimeout(resolve, retryDelayMs);
                });
            }
        }
    }

    /**
     * GET request — delegates to the inner adapter with GET method.
     */
    function get(url, options = {}) {
        return request(url, {...options, method: 'GET'});
    }

    /**
     * POST request — delegates to the inner adapter with POST method
     * and a body.
     */
    function post (url, data, options = {}) {
        return request(url, {...options, method: 'POST', body: data});
    }

    /**
     * PUT request — delegates to the inner adapter with PUT method
     * and a body.
     */
    function put (url, data, options = {}) {
        return request(url, {...options, method: 'PUT', body: data});
    }

    return {
        request,
        get,
        post,
        put
    };
}





















