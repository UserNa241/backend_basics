// src/http/referrer-policy.mjs
//
// S8 Build 4 — Referrer-Policy middleware.
//
// This middleware adds a Referrer-Policy header to every response.
// The Referrer-Policy header tells the browser how much referrer
// information to include when navigating away from this page to
// other sites. (Lesson 6 covers the policy values.)
//
// The recommended default is 'strict-origin-when-cross-origin':
// send the full URL to same-origin requests (where it is safe and
// useful), and only the bare origin to cross-origin requests
// (where the full URL would be a privacy leak).
//
// This is a browser-enforced privacy control: non-browser clients
// do not honor it, but the browser enforces it on every navigation
// and resource load from the page.

/**
 * Creates a Referrer-Policy middleware.
 *
 * @param {object} options - Referrer-Policy configuration.
 * @param {string} options.policy - The policy value, e.g.
 *   'strict-origin-when-cross-origin', 'same-origin', 'no-referrer'.
 *
 * @returns {function} A middleware function (ctx, next) => {}
 */

export function createReferrerPolicyMiddleware( options = {} ) {
  const {policy} = options;

  if (typeof policy != 'string' || policy.trim() === '') {
    throw new TypeError("Referrer-Policy middleware requires a non-empty policy string");
  }

  /**
  * The Referrer-Policy middleware function.
  *
  * Adds the Referrer-Policy header to the response, then passes
  * the request through to the next middleware / route handler.
  *
  * @param {object} ctx - The request context (req, res, method, headers).
  * @param {function} next - The next function in the middleware chain.
  */
  async function referrerPolicyMiddleware(ctx, next) {
    //Add the response-Policy header to the response
    ctx.res.setHeader('Referrer-Policy', policy);

    //Pass the request through the next middleware/ router handler.
    await next(ctx);
  }

  return referrerPolicyMiddleware;
  

}
