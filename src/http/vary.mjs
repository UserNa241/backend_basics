// src/http/vary.mjs
//
// S9 Build 3 — Vary header middleware.
//
// This middleware adds a Vary header to every response. The Vary
// header tells caches which request headers affect the response —
// the cache must include those header values in the cache key.
// (Lesson 4 covers Vary and the cache-key explosion.)
//
// It is a pure header-adder: it sets the header on the response
// and passes the request through. It does not inspect the request,
// does not short-circuit, and does not modify the response body.

/**
 * Creates a Vary middleware.
 *
 * @param {object} options - Vary configuration.
 * @param {string[]} options.headers - Array of request header names
 *   that affect the response, e.g. ['Accept-Encoding', 'Cookie'].
 *
 * @returns {function} A middleware function (ctx, next) => {}
 */

export function createVaryMiddleware( options = {} ) {
  const { headers } = options;

  if (!Array.isArray(headers) || headers.length === 0) {
    throw new TypeError('Vary middleware requires a non-empty array of header names');
  }

  const varyValue = headers.join(', ');

  /**
    * The Vary middleware function.
    *
    * Adds the Vary header to the response, then passes the request
    * through to the next middleware / route handler.
    *
    * @param {object} ctx - The request context (req, res, method, headers).
    * @param {function} next - The next function in the middleware chain.
    */

  async function varyMiddleware (ctx, next) {
    //Add the Vary response to the header
    ctx.res.setHeader('Vary', varyValue);

    // Pass the request through to the next middleware / route handler.
    await next(ctx);
  }

  return varyMiddleware;
}














