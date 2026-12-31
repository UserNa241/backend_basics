// src/http/cache-control.mjs
//
// S9 Build 1 — Cache-Control header middleware.
//
// This middleware adds a Cache-Control header to every response.
// Cache-Control is the header that defines the caching contract
// between the server and every cache layer between the server and
// the browser (browser cache, CDN, proxy). (Lesson 1 covers the
// response directives in detail.)
//
// It is a pure header-adder: it sets the header on the response
// and passes the request through. It does not inspect the request,
// does not short-circuit, and does not modify the response body.

/**
 * Creates a Cache-Control middleware.
 *
 * @param {object} options - Cache-Control configuration.
 * @param {string} options.directives - The Cache-Control directive
 *   string, e.g. "public, max-age=3600" or "private, no-store".
 *
 * @returns {function} A middleware function (ctx, next) => {}
 */

export function createCacheControlMiddleware(options = {}) {
  const {directives} = options;

  if (typeof directives !== 'string' || directives.trim() === '') {
    throw new TypeError ("Cache-Control middleware requires a non-empty directives string");
  }

  /**
  * The Cache-Control middleware function.
  *
  * Adds the Cache-Control header to the response, then passes
  * the request through to the next middleware / route handler.
  *
  * @param {object} ctx - The request context (req, res, method, headers).
  * @param {function} next - The next function in the middleware chain.
  */
  async function cacheControlMiddleware(ctx, next) {
    //Add the cache-control header to the response
    ctx.res.setHeader('Cache-Control', directives);

    //Pass the request through to the next middleware / route handler.
    await next(ctx);
  }

  return cacheControlMiddleware;
}

















