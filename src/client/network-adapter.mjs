// src/client/network-adapter.mjs
//
// S7 Build 1 — The network adapter.
//
// This is the single module that owns "how we call the server" in
// the browser. It wraps fetch and handles everything the theory
// lessons taught:
//
//   Lesson 1 — the request lifecycle: fetch resolves on headers,
//              check status before body, the three outcomes are
//              different (network error, canceled, HTTP error status)
//
//   Lesson 2 — submitting data: Content-Type, JSON.stringify,
//              the right method for the operation
//
//   Lesson 8 — cancellation: AbortController, timeout
//
// The adapter is deliberately bounded: it is NOT a second HTTP
// stack. It does not add caching, retry loops, or middleware.
// It does one thing: call the server correctly and return a
// predictable result.

/**
 * Creates a network adapter.
 *
 * @param {object} [options] - Adapter options.
 * @param {number} [options.timeoutMs=8000] - Default timeout in
 *   milliseconds for each request.
 * @param {function} [options.fetchFn] - The fetch function to use.
 *   Defaults to the browser's global fetch. In tests, this can
 *   be a mock to control the response without a real server.
 *
 * @returns {object} An adapter object with request methods.
 */

export function createNetworkAdapter (options = {}) {

    const {
        timeoutMs = 8000,
        fetchFn = globalThis.fetch,
    } = options;


    /**
     * Makes a request and returns a predictable result.
     *
     * This is the core method. It implements Lesson 1's three-outcome
     * handling: HTTP error statuses are results (not exceptions),
     * network errors are caught, and cancellations are caught separately.
     *
     * The result is always one of two shapes:
     *
     *   Success:  { ok: true,  data: <parsed body> }
     *   Failure:  { ok: false, error: { status, code, message } }
     *
     * The caller never needs to know which of the three outcomes
     * occurred — the adapter translates them into this single shape.
     *
     * @param {string} url - The URL to request.
     * @param {object} [requestOptions] - Options for the request.
     * @param {string} [requestOptions.method='GET'] - HTTP method.
     * @param {object} [requestOptions.headers] - Request headers.
     * @param {*} [requestOptions.body] - Request body (will be JSON-stringified if an object).
     * @param {number} [requestOptions.timeoutMs] - Per-request timeout override.
     * @param {AbortSignal} [requestOptions.signal] - External cancellation signal.
     *
     * @returns {Promise<object>} { ok: true, data } or { ok: false, error }.
     */

    async function request(url, requestOptions = {}) {
        const {
            method = 'GET',
            headers = {},
            body,
            timeoutMs: requestTimeoutMs = timeoutMs,
            signal,
            correlationId,
        } = requestOptions;

        //Correlation Id
        const requestId = correlationId || crypto.randomUUID();

        const controller = new AbortController();

        const timeoutId = setTimeout(() => {
            controller.abort();
        }, requestTimeoutMs);

        // If the caller provides an external signal (e.g., the UI wants
        // to cancel this request), listen for it and abort our controller.
        // This lets the caller cancel without knowing about our timeout.
        if (signal) {
            if (signal.aborted) {
                controller.abort();
            } else {
                signal.addEventListener('abort', () => {
                    controller.abort();
                });
            }
        }

        try {

            const isSendingBody = body !== undefined;

            const finalHeaders = {
                ...headers,
                'X-Request-Id': requestId,
            };

            if (isSendingBody && !finalHeaders['Content-Type'] && !finalHeaders['content-type']) {
                finalHeaders['Content-Type'] = 'application/json';
            }
            //Call fetch
            const response = await fetchFn(url, {
                method,
                headers: finalHeaders,
                body: isSendingBody? JSON.stringify(body) : undefined,
                signal: controller.signal,
            });

            // Extract the correlation ID from the response headers.
            const responseId = response.headers.get('X-Request-Id') || requestId;

            //Check the status
            if (!response.ok) {
                // The server responded with an error status (404, 409, 500, 503, etc.)
                // Decode the error body into a structured error.
                const errorBody = await response.json().catch(() => ({}));

                return {
                    ok: false,
                    error: {
                        status: response.status,
                        code: errorBody.code || 'http_error',
                        message: errorBody.detail || errorBody.title || `Request failed with status ${response.status}`,
                    },
                    requestId: responseId,
                };
            }

            const data = await response.json();

            const responseHeaders = [];
            for (const [name, value] of response.headers) {
                responseHeaders.push([name,value]);
            }

            return {
                ok: true,
                data,
                status: response.status,
                statusText: response.statusText,
                headers: responseHeaders,
                requestId: responseId,
            };

        } catch (error) {
            // Outcome 2: Cancellation — the request was aborted.
            // (Full AbortController wiring comes in Chunk 3, but the
            // structure is here now.)
            if (error.name === 'AbortError') {
                return {
                    ok: false,
                    error: {
                        status: 0,
                        code: 'cancelled',
                        message: 'The request was cancelled',
                    },
                    requestId,
                };
            }

            // Outcome 1: Network error — no response arrived.
            // This is a genuine infrastructure failure.
            return {
                ok: false,
                error: {
                    status: 0,
                    code: 'network_error',
                    message: 'Network Problem - please check your internet connection and try again',
                },
                requestId
            };
        } finally {
            //Clear the timeout
            clearTimeout(timeoutId);
        }
    }

    /**
     * GET request - for reading data.
     * Parameters go in the URL query string, not the body (Lesson 2).
     *
     * @param {string} url - The URL to request.
     * @param {object} [options] - Options (headers, signal, timeoutMs, correlationId).
     * @returns {Promise<object>} { ok: true, data, requestId } or { ok: false, error, requestId }.
     */
    function get(url, options = {}) {
        return request(url, {...options, method: 'GET'});
    }

    /**
     * POST request - for creating data.
     * Sends a JSON body with Content-Type: application/json (Lesson 2).
     *
     * @param {string} url - The URL to request.
     * @param {object} data - The data to send as a JSON body.
     * @param {object} [options] - Options (headers, signal, timeoutMs, correlationId).
     * @returns {Promise<object>} { ok: true, data, requestId } or { ok: false, error, requestId }.
     */
    function post(url, data, options = {}) {
        return request(url,{...options, method: 'POST', body: data });
    }

    /**
     * PUT request - for updating data.
     * Sends a JSON body with Content-Type: application/json (Lesson 2).
     *
     * @param {string} url - The URL to request.
     * @param {object} data - The data to send as a JSON body.
     * @param {object} [options] - Options (headers, signal, timeoutMs, correlationId).
     * @returns {Promise<object>} { ok: true, data, requestId } or { ok: false, error, requestId }.
     */
    function put(url, data, options = {}) {
        return request(url, {...options, method: 'PUT', body: data});
    }

    return {
        request,
        get,
        post,
        put
    }
}