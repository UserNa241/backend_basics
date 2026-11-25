// src/http/cors.mjs
//
// S7 Build 4 — CORS middleware.
//
// This middleware implements Cross-Origin Resource Sharing (CORS),
// the mechanism by which a server tells the browser: "I allow
// requests from this origin." (Lesson 7)
//
// It does two things:
//
//   1. For EVERY request, it adds the Access-Control-Allow-Origin
//      header to the response (if the request's Origin matches
//      the allowed origin). This lets the browser deliver the
//      response to the JavaScript for cross-origin requests.
//
//   2. For OPTIONS preflight requests, it responds immediately
//      with the allowed methods and headers — without calling
//      next(). The browser sends OPTIONS first to ask "can I
//      send this cross-origin request?" and this middleware
//      answers directly.

/**
 * Creates a CORS middleware.
 *
 * @param {object} options - CORS configuration.
 * @param {string} options.allowedOrigin - The origin that is
 *   allowed to access this server (e.g. 'http://localhost:3000').
 * @param {string[]} [options.allowedMethods=['GET', 'POST', 'PUT', 'DELETE']] -
 *   HTTP methods allowed for cross-origin requests (used in
 *   preflight responses).
 * @param {string[]} [options.allowedHeaders=['Content-Type', 'X-Request-Id', 'Idempotency-Key']] -
 *   Custom headers allowed for cross-origin requests (used in
 *   preflight responses).
 * @param {number} [options.maxAge=600] - How long (in seconds) the
 *   browser should cache the preflight result.
 *
 * @returns {function} A middleware function (ctx, next) => {}
 */


export function createCorsMiddleware (options = {}) {
    const {
        allowedOrigin,
        allowedMethods = ['GET', 'POST', 'PUT', 'DELETE'],
        allowedHeaders = ['Content-Type', 'X-Request-Id', 'Idempotency-Key'],
        maxAge = 600,
    } = options;


    if (typeof allowedOrigin !== 'string' || allowedOrigin.trim() === '') {
        throw new TypeError('CORS middleware requires a non-empty allowedOrigin');
    }

    /**
     * The CORS middleware function.
     *
     * Reads the Origin header from the request, checks if it matches
     * the allowed origin, and adds Access-Control-Allow-Origin to
     * the response. For OPTIONS requests, it also handles the
     * preflight and responds immediately.
     *
     * @param {object} ctx - The request context (req, res, method, headers).
     * @param {function} next - The next function in the middleware chain.
     */

    async function corsMiddleware(ctx, next) {

        // Read the Origin header from the request.
        // The browser sends this on cross-origin requests.
        const requestOrigin = ctx.headers?.origin ?? null;

        // If the request's Origin matches the allowed origin,
        // tell the browser this origin is permitted to read the
        // response. If it doesn't match, we don't add the header —
        // the browser will block the response (which is correct).
        if (requestOrigin && requestOrigin === allowedOrigin) {
            ctx.res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
        }

        // Check if this is a preflight request.
        // The browser sends OPTIONS as a preflight before non-simple
        // cross-origin requests (PUT, DELETE, custom headers, etc.).
        // We must respond to OPTIONS with the allowed methods and
        // headers — and NOT call next(), because there's no route
        // for OPTIONS. The preflight is answered entirely here.

        const isPreflight = ctx.method === 'OPTIONS';

        if (isPreflight) {

            ctx.res.setHeader('Access-Control-Allow-Methods', allowedMethods.join(', '));

            ctx.res.setHeader('Access-Control-Allow-Headers', allowedHeaders.join(', '));

            ctx.res.setHeader('Access-Control-Max-Age', String(maxAge));

            // End the preflighted request
            ctx.res.writeHead(204);
            ctx.res.end();
            return;
        }

        //Not a pre-flight request
        // Pass the request through to the next middleware
        await next(ctx);
    }

    return corsMiddleware;
}














