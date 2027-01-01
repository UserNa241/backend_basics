// src/http/etag.mjs
//
// S9 Build 2 — ETag middleware.
//
// This middleware computes an ETag (entity-tag) from the response
// body and sets it in the ETag response header. An ETag is a unique
// identifier for the exact content of the response — a SHA-256 hash
// of the body. (Lesson 3 covers ETags and conditional requests.)
//
// The middleware wraps the response's end() method: when the route
// handler calls ctx.res.end(body), the middleware intercepts the
// body, computes the hash, sets the ETag header, and then sends the
// response. This is necessary because the middleware runs BEFORE
// the route handler — the body doesn't exist yet when the
// middleware starts. Wrapping end() lets the middleware see the body
// as it is being sent.
import { createHash } from 'node:crypto';

/**
* Creates an ETag middleware.
*
* The middleware wraps ctx.res.end() to intercept the response body,
* compute a SHA-256 hash, set the ETag header, and then send the
* response.
*
* @returns {function} A middleware function (ctx, next) => {}
*/
export function createEtagMiddleware() {
  /**
  * The ETag middleware function.
  *
  * Stores the original ctx.res.end() function, replaces it with a
  * wrapper that captures the body, computes the ETag, sets the
  * header, and calls the original end(). Then passes the request
  * through to the next middleware / route handler.
  *
  * @param {object} ctx - The request context (req, res, method, headers).
  * @param {function} next - The next function in the middleware chain.
  */
  async function etagMiddleware(ctx, next) {
    //Store the original end() function so we can call it after computing eTag
    const originalWriteHead = ctx.res.writeHead.bind(ctx.res);
    const originalWrite = ctx.res.write.bind(ctx.res);
    const originalEnd = ctx.res.end.bind(ctx.res);

    // Variables to hold the stored status and headers.
    let storedStatusCode = 200;
    let storedHeaders = {};
    let writeHeadCalled = false;
    let headersSent = false;

    // Wrap writeHead() to store the status and headers without
    // actually sending them. This defers the header send so we can
    // add the ETag header before the headers are frozen.
    ctx.res.writeHead = (statusCode, ...rest) => {
      storedStatusCode = statusCode;
      writeHeadCalled = true;

      if (typeof rest[0] === 'object' && rest[0] !== null) {
        storedHeaders = rest[0];
      } else if (typeof rest[1] === 'object' && rest[1] !== null) {
        storedHeaders = rest[1];
      } else {
        storedHeaders = {};
      }
      // Do NOT call originalWriteHead here — that would freeze the
      // headers before we can add the ETag
      return ctx.res;
    }


    ctx.res.write = (...args) => {
      if (writeHeadCalled && !headersSent) {
        headersSent = true;
        originalWriteHead(storedStatusCode, storedHeaders);
      }
      return originalWrite(...args);
    };

    // Wrap end() to compute the ETag, add it to the stored headers,
    // call the original writeHead(), and call the original end().
    ctx.res.end = (body, ...args) => {

      // Determine the ETag value. If the conditional handler already
      // computed and stored an ETag on ctx.etag, use it -- it
      // represents the stable content. Otherwise, compute the ETag
      let etagValue;
      
      if (ctx.etag) {
        etagValue = ctx.etag;
        
      } else if (body) {
        
        //Convert the body to string if it's not already.
        const bodyString = typeof body === 'string' ? body : body.toString();

        //Compute SHA-256 hash of the body
        const hash = createHash('sha256').update(bodyString).digest('hex');

        // The value is a quoted string: ETag: "abc123..."
        etagValue = `"${hash}"`;
      }
 
      if (etagValue) {
        storedHeaders.ETag = etagValue;
      }

      if (!headersSent) {
        headersSent = true;

        // If writeHead was called (via our wrapper), send the headers
        // now with the ETag included. If writeHead was NOT called,
        // send the headers with just the ETag.
        if (writeHeadCalled) {
          originalWriteHead(storedStatusCode, storedHeaders);
        } else if (etagValue) {
        // No writeHead was called — set the ETag header and send.
        ctx.res.setHeader('ETag', etagValue);
        }
      }
      
      //Call the original end() to actually send the response body.
      return originalEnd(body, ...args);
    };

    // Pass the request through to the next middleware / route handler.
    // The route handler will call ctx.res.end(body), which our wrapper
    // intercepts, computes the ETag, and sends.
    await next(ctx);
  }

  return etagMiddleware;
}
