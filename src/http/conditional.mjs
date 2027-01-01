// src/http/conditional.mjs
//
// S9 Build 2 — Conditional request handler.
//
// This module handles conditional requests: when a client sends
// If-None-Match (the ETag it has stored), the handler checks whether
// the current response's ETag matches. If it matches, the response
// hasn't changed — the handler sends a 304 Not Modified with no
// body. If it doesn't match, the handler returns false so the route
// handler proceeds with the full 200 response. (Lesson 3 covers
// conditional requests and 304 semantics.)
//
// A 304 response has no body. It must repeat the ETag and
// Cache-Control headers. Cache-Control was already set by the
// Cache-Control middleware — writeHead(304) preserves previously
// set headers in Node.js.

import { createHash } from "node:crypto";

/**
* Computes the ETag for a response body.
*
* Uses SHA-256 hash, hex-encoded, wrapped in quotes (the ETag
* format requires a quoted string).
*
* @param {string} body - The response body.
* @returns {string} The ETag value, e.g. "abc123..."
*/

function computeEtag (body) {
  const bodyString = typeof body === 'string' ? body : body.toString();
  const hash = createHash('sha256').update(bodyString).digest('hex');
  return `"${hash}"`;
}

/**
* Handles a conditional request.
*
* Checks the If-None-Match header against the ETag computed from
* the response body. If they match, sends a 304 Not Modified
* response with the correct repeated headers and returns true.
* If they don't match, returns false so the route handler proceeds
* with the full 200 response.
*
* @param {object} ctx - The request context (req, res, method, headers).
* @param {string} body - The response body (used to compute the ETag).
* @returns {boolean} true if a 304 was sent (route handler should stop),
*   false if the route handler should proceed with the full response.
*/

export function handleConditionalRequest (ctx, body) {

  //Compute the ETag from the response body.
  const etag = computeEtag(body);
  ctx.etag = etag;

  const headers = ctx.req.headers ?? ctx.headers ?? {};

  // Get the If-None-Match header from the request
  const ifNoneMatch = headers['if-none-match'] ?? headers['If-None-Match'];

  // If the client didn't send If-None-Match, there's nothing to
  // check — proceed with the full response.
  if (!ifNoneMatch) {
    return false;
  }

  // Check if the If-None-Match value matches the current ETag.
  // The value can be:
  //   - A single ETag: "abc123"
  //   - Multiple ETags (comma-separated): "abc123", "def456"
  //   - The wildcard: * (means "if the resource exists, return 304")

  let matches = false;

  if (ifNoneMatch === '*') {
    //Wildcard - the resources exists, return 304,
    matches = true;
  } else {
    //Split comma separated ETags and trim each one
    const clientETags = ifNoneMatch.split(',').map((etag) => etag.trim());

    matches = clientETags.includes(etag);
  }

  if (matches) {

    // Repeat the ETag header - the cache needs the current ETag.
    ctx.res.setHeader('ETag', etag);

    // The content hasn't changed — send 304 Not Modified.
    // writeHead(304) preserves previously set headers (Cache-Control,
    // Referrer-Policy, Content-Security-Policy, etc.).
    ctx.res.writeHead(304);

    // 304 has no body - end the response without sending content.
    ctx.res.end();

    return true;
  }

  // The content has changed — return false so the route handler
  // proceeds with the full 200 response. The ETag middleware will
  // intercept ctx.res.end(body) and set the ETag header.
  return false;
}

























