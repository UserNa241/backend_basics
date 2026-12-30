// src/http/csp.mjs
//
// S8 Build 1 — Content Security Policy middleware.
//
// This middleware adds a Content-Security-Policy header to every
// response. CSP is the browser's injection-containment layer: it
// tells the browser which resources are allowed to load and
// execute on a page. (Lesson 4 covers the directive grammar.)
//
// It supports two modes:
//
//   - Report-only: adds the Content-Security-Policy-Report-Only
//     header. The browser evaluates the policy and reports
//     violations without blocking anything. Used first to collect
//     real violations before enforcing.
//
//   - Enforce: adds the Content-Security-Policy header. The
//     browser enforces the policy and blocks violating resources.
//
// The rollout that does not break the product: start report-only,
// collect violations, fix the policy, then enforce.

/**
 * Creates a CSP middleware.
 *
 * @param {object} options - CSP configuration.
 * @param {string} options.policy - The CSP directive string, e.g.
 *   "default-src 'self'; script-src 'self'".
 * @param {boolean} [options.reportOnly=true] - If true, adds the
 *   report-only header (violations are reported but not blocked).
 *   If false, adds the enforce header (violations are blocked).
 *
 * @returns {function} A middleware function (ctx, next) => {}
 */

export function createCspMiddleware(options = {}) {
  const {
    policy,
    reportOnly = true,
    nonce,
    getNonce,
  } = options;

  if (typeof policy !== 'string' || policy.trim() === '') {
    throw new TypeError('CSP middleware requires a non-empty policy string');
  }

  /**
    * Injects a nonce into the script-src directive of a CSP policy.
    *
    * If the policy already has a script-src directive, the nonce
    * is appended to it. If it doesn't, a script-src directive is
    * added. This ensures the nonce is part of the policy that the
    * browser evaluates.
    *
    * @param {string} policyString - The current CSP policy string.
    * @param {string} nonceValue - The nonce to inject.
    * @returns {string} The updated policy string.
    */
  function injectNonceIntoScriptSrc(policyString, nonceValue) {
    const nonceSource = `'nonce-${nonceValue}'`;

    // Check if script-src already exists in the policy.
    // The regex matches script-src and its sources, stopping at
    // the first semicolon (or end of string). The trailing ;
    // is optional — the last directive may not have one.
    const scriptSrcMatch = policyString.match(/script-src\s+([^;]*)/);

    if (scriptSrcMatch) {
      // script-src exists - append the nonce to the existing sources.
      const existingSources = scriptSrcMatch[1].trim();
      const updatedScriptSrc = `script-src ${existingSources} ${nonceSource}`;
      return policyString.replace(scriptSrcMatch[0], updatedScriptSrc);
    } else {

      const separator = policyString.endsWith(';') ? ' ' : '; ';
      return `${policyString}${separator}script-src ${nonceSource};`;
    }
  }

  /**
  * The CSP middleware function.
  *
  * Generates a fresh nonce per request (if getNonce is provided),
  * injects it into the script-src directive, adds the CSP header
  * based on the reportOnly flag, exposes the nonce on the context,
  * and passes the request through.
  *
  * @param {object} ctx - The request context (req, res, method, headers).
  * @param {function} next - The next function in the middleware chain.
  */
  async function cspMiddleware(ctx, next) {

    // Get a fresh nonce for this request. If getNonce is provided,
    // call it to generate a new nonce per response. If not, fall
    // back to the fixed nonce from options.
    
    let requestNonce= null;
    if (typeof getNonce === 'function') {
      requestNonce = getNonce(ctx);
    } else if (nonce) {
      requestNonce = nonce;
    }

    // Build the final policy string. If a nonce is provided,
    // inject it into the script-src directive.
    const finalPolicy = requestNonce ? injectNonceIntoScriptSrc(policy, requestNonce) : policy;
    
    //Choose header name based on the mode.
    //Report-only: the browser reports violations but doesn't block.
    //Enforce: the browser blocks violating resources
    const headerName = reportOnly ?
                  'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';

    // Add the CSP header to the response
    ctx.res.setHeader(headerName, finalPolicy);

    // If a nonce was provided, expose it on the context so route
    // handlers can use it when rendering HTML with inline scripts.
    // The inline script tag must include nonce="<value>" to match.
    if (requestNonce) {
      ctx.cspNonce = requestNonce;
    }

    //  Pass the request through to the next middleware/ route handler.
    await next(ctx);
  }

  return cspMiddleware;
}
