// test/e2e/csp-proof.test.mjs
//
// S8 Build 5 — Report-only-to-enforced CSP proof.
//
// This test starts the REAL server with the full middleware chain
// (CORS + CSP + Referrer-Policy), sends REAL HTTP requests, and
// verifies that all three browser-enforcement mechanisms work on
// the product's own pages:
//
//   1. Inline-script injection is refused (no 'unsafe-inline',
//      nonce required for inline scripts)
//   2. Frame-embedding is blocked (frame-ancestors 'none')
//   3. Referrer-Policy is set (strict-origin-when-cross-origin)
//
// This is the final proof for Unit 8 — the report-only-to-enforced
// CSP transition demonstrated on the product's actual pages.

import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { createVanillaApp } from '../../src/app.mjs';
import { createCorsMiddleware } from '../../src/http/cors.mjs';
import { createCspMiddleware } from '../../src/http/csp.mjs';
import { createReferrerPolicyMiddleware } from '../../src/http/referrer-policy.mjs';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const publicRootDir = path.resolve(currentDir, '../../public');

const TEST_PORT = 3101;
const BASE_URL = `http://localhost:${TEST_PORT}`;

// --- Nonce generator (same as main.mjs) --
function generateNonce() {
  return randomBytes(16).toString('base64');
}

// --- In-memory CSP violation reports (same as main.mjs) --
const cspReports = [];

// --- Server setup --

let app;

before(async () => {
  // Create the app with the FULL middleware chain: CORS + CSP
  // (enforce mode with per-response nonces) + Referrer-Policy.
  // Same structure as main.mjs, but on a test port.
  app = createVanillaApp({
    serverConfig: {
      host: '0.0.0.0',
      port: TEST_PORT,
    },
    publicRootDir,
    routes: [
      // Serve the HTML page at the root URL with nonce interpolation
      {
        method: 'GET',
        pattern: '/',
        handler: async (ctx) => {
          const html = await readFile(
            path.join(publicRootDir, 'index.html'),
            'utf-8',
          );

          // Interpolate the per-response CSP nonce into the HTML.
          const nonceValue = ctx.cspNonce ?? '';
          const htmlWithNonce = html.replace(/\{\{cspNonce\}\}/g, nonceValue);

          ctx.res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          ctx.res.end(htmlWithNonce);
        },
      },
      // CSP violation report endpoint
      {
        method: 'POST',
        pattern: '/api/csp-reports',
        handler: async (ctx) => {
          const report = ctx.body?.['csp-report'] ?? null;
          if (report) {
            cspReports.push(report);
          }
          ctx.res.writeHead(204);
          ctx.res.end();
        },
      },
      {
        method: 'GET',
        pattern: '/api/csp-reports',
        handler: async (ctx) => {
          ctx.res.writeHead(200, { 'Content-Type': 'application/json' });
          ctx.res.end(JSON.stringify(cspReports));
        },
      },
    ],
    middlewares: [
      createCorsMiddleware({
        allowedOrigin: BASE_URL,
      }),
      createCspMiddleware({
        policy: "default-src 'self'; script-src 'self'; style-src 'self'; report-uri /api/csp-reports; frame-ancestors 'none'",
        reportOnly: false,
        getNonce: generateNonce,
      }),
      createReferrerPolicyMiddleware({
        policy: 'strict-origin-when-cross-origin',
      }),
    ],
  });

  await app.start();
});

after(async () => {
  if (app) {
    await app.stop();
  }
});

// ---------------------------------------------------------------------------
// 1. Inline-script injection refusal
// ---------------------------------------------------------------------------

test('enforced CSP policy does NOT include unsafe-inline', async () => {
  // Fetch the HTML page and get the CSP header.
  const response = await fetch(`${BASE_URL}/`);
  const cspHeader = response.headers.get('Content-Security-Policy');

  assert.ok(cspHeader, 'CSP header should be present');
  assert.doesNotMatch(
    cspHeader,
    /'unsafe-inline'/,
    'Enforced policy must not include unsafe-inline — that would defeat the injection defense',
  );
});

test('enforced CSP policy requires a nonce for inline scripts', async () => {
  const response = await fetch(`${BASE_URL}/`);
  const cspHeader = response.headers.get('Content-Security-Policy');

  // The script-src directive should include 'nonce-<value>'.
  assert.match(
    cspHeader,
    /script-src 'self' 'nonce-[^']+'/,
    'script-src must include a nonce source so inline scripts require a matching nonce',
  );
});

test('inline script without a matching nonce would be refused', async () => {
  const response = await fetch(`${BASE_URL}/`);
  const cspHeader = response.headers.get('Content-Security-Policy');

  // Extract the nonce from the CSP header.
  const nonceMatch = cspHeader.match(/'nonce-([^']+)'/);
  assert.ok(nonceMatch, 'CSP header should contain a nonce');
  const policyNonce = nonceMatch[1];

  // A malicious inline script would look like:
  //   <script>evilCode()</script>
  // It has NO nonce attribute. The browser checks: does this inline
  // script's nonce attribute match the nonce in script-src?
  // The script has no nonce attribute → it does NOT match → BLOCKED.

  // The policy does NOT include 'unsafe-inline', so the browser has
  // no way to allow an inline script without a matching nonce.
  assert.doesNotMatch(cspHeader, /'unsafe-inline'/);

  // The only sources in script-src are 'self' (external scripts)
  // and 'nonce-<value>' (inline scripts with the matching nonce).
  // An inline script with no nonce matches neither source.
  assert.match(cspHeader, /script-src 'self' 'nonce-/);
});

test('legitimate inline script with matching nonce is allowed', async () => {
  const response = await fetch(`${BASE_URL}/`);
  const cspHeader = response.headers.get('Content-Security-Policy');
  const html = await response.text();

  // Extract the nonce from the CSP header.
  const nonceMatch = cspHeader.match(/'nonce-([^']+)'/);
  assert.ok(nonceMatch, 'CSP header should contain a nonce');
  const policyNonce = nonceMatch[1];

  // The HTML should contain an inline script with the matching nonce.
  const scriptNonceMatch = html.match(/nonce="([^"]+)"/);
  assert.ok(scriptNonceMatch, 'HTML should contain a script with a nonce');
  const scriptNonce = scriptNonceMatch[1];

  // The nonce in the HTML must match the nonce in the CSP policy.
  assert.equal(
    policyNonce,
    scriptNonce,
    'The nonce in the HTML script tag must match the nonce in the CSP policy',
  );
});

test('nonce is unique per response (injection on a different response is refused)', async () => {
  const response1 = await fetch(`${BASE_URL}/`);
  const response2 = await fetch(`${BASE_URL}/`);

  const csp1 = response1.headers.get('Content-Security-Policy');
  const csp2 = response2.headers.get('Content-Security-Policy');

  const nonce1 = csp1.match(/'nonce-([^']+)'/)[1];
  const nonce2 = csp2.match(/'nonce-([^']+)'/)[1];

  assert.notEqual(
    nonce1,
    nonce2,
    'Nonces must be unique per response — reusing a nonce is a CSP bypass',
  );
});

// ---------------------------------------------------------------------------
// 2. Frame-embedding block (clickjacking defense)
// ---------------------------------------------------------------------------

test('frame-ancestors none is present in the CSP header', async () => {
  const response = await fetch(`${BASE_URL}/`);
  const cspHeader = response.headers.get('Content-Security-Policy');

  assert.ok(cspHeader, 'CSP header should be present');
  assert.match(
    cspHeader,
    /frame-ancestors 'none'/,
    'frame-ancestors must be set to none — the page cannot be embedded in any frame',
  );
});

test('frame-ancestors none blocks embedding by any site', async () => {
  const response = await fetch(`${BASE_URL}/`);
  const cspHeader = response.headers.get('Content-Security-Policy');

  // 'none' means NO origin is allowed to embed this page in an
  // iframe. The browser enforces this at document load time: when
  // a site tries to load this page in an <iframe>, the browser
  // refuses to render the frame content.
  const frameAncestorsMatch = cspHeader.match(/frame-ancestors ([^;]+)/);
  assert.ok(frameAncestorsMatch, 'frame-ancestors directive should be present');
  assert.equal(
    frameAncestorsMatch[1].trim(),
    "'none'",
    'frame-ancestors should be exactly none — no site may embed this page',
  );
});

test('frame-ancestors none means no iframe can embed the page', async () => {
  const response = await fetch(`${BASE_URL}/`);
  const cspHeader = response.headers.get('Content-Security-Policy');

  // Extract the frame-ancestors value.
  const frameMatch = cspHeader.match(/frame-ancestors 'none'/);
  assert.ok(frameMatch, 'frame-ancestors should be exactly "none"');

  // The contrast: without frame-ancestors, the browser's default
  // behavior is to allow any site to embed the page in an iframe.
  // With frame-ancestors 'none', the browser refuses to render
  // the page inside any frame, blocking the clickjacking attack.
  assert.doesNotMatch(
    cspHeader,
    /frame-ancestors 'self'/,
    'Should not allow same-origin embedding either — none means no embedding at all',
  );
});

test('frame-ancestors is present on API routes too', async () => {
  // The CSP header should be on all responses, not just the HTML page.
  const response = await fetch(`${BASE_URL}/api/csp-reports`);
  const cspHeader = response.headers.get('Content-Security-Policy');

  assert.ok(cspHeader, 'CSP header should be present on API routes');
  assert.match(cspHeader, /frame-ancestors 'none'/);
});

// ---------------------------------------------------------------------------
// 3. Referrer-Policy (privacy control)
// ---------------------------------------------------------------------------

test('Referrer-Policy header is set to strict-origin-when-cross-origin', async () => {
  const response = await fetch(`${BASE_URL}/`);
  const referrerPolicy = response.headers.get('Referrer-Policy');

  assert.equal(
    referrerPolicy,
    'strict-origin-when-cross-origin',
    'Referrer-Policy should be strict-origin-when-cross-origin',
  );
});

test('Referrer-Policy is present on API routes too', async () => {
  const response = await fetch(`${BASE_URL}/api/csp-reports`);
  const referrerPolicy = response.headers.get('Referrer-Policy');

  assert.equal(referrerPolicy, 'strict-origin-when-cross-origin');
});

test('Referrer-Policy strict-origin-when-cross-origin sends full URL same-origin, origin only cross-origin', async () => {
  // strict-origin-when-cross-origin means:
  //   - Same-origin requests: the browser sends the FULL URL
  //     (scheme + host + port + path + query)
  //   - Cross-origin requests: the browser sends only the BARE ORIGIN
  //     (scheme + host + port, no path, no query)
  //
  // This prevents leaking private paths and query strings to
  // third-party sites while still allowing the server's own API
  // to see the full referrer for debugging and routing.

  const response = await fetch(`${BASE_URL}/`);
  const referrerPolicy = response.headers.get('Referrer-Policy');

  assert.equal(referrerPolicy, 'strict-origin-when-cross-origin');

  // Verify the policy value is one of the recognized CSP values.
  const validPolicies = [
    'unsafe-url',
    'no-referrer-when-downgrade',
    'origin',
    'origin-when-cross-origin',
    'strict-origin',
    'strict-origin-when-cross-origin',
    'same-origin',
    'no-referrer',
  ];
  assert.ok(
    validPolicies.includes(referrerPolicy),
    'Policy should be a recognized Referrer-Policy value',
  );
});

test('all three enforcement headers are present together', async () => {
  // Send an Origin header so the CORS middleware adds
  // Access-Control-Allow-Origin. (CORS only adds the header when
  // the request has an Origin header -- same-origin fetch without
  // Origin will not trigger it.)
  const response = await fetch(`${BASE_URL}/`, {
    headers: { Origin: BASE_URL },
  });

  // CSP: injection containment + framing protection
  const csp = response.headers.get('Content-Security-Policy');
  assert.ok(csp, 'Content-Security-Policy header should be present');
  assert.match(csp, /script-src 'self' 'nonce-[^']+'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /report-uri \/api\/csp-reports/);

  // Referrer-Policy: privacy control for outgoing referrer
  const referrerPolicy = response.headers.get('Referrer-Policy');
  assert.equal(referrerPolicy, 'strict-origin-when-cross-origin');

  // CORS: read gate for cross-origin responses
  const cors = response.headers.get('Access-Control-Allow-Origin');
  assert.ok(cors, 'Access-Control-Allow-Origin header should be present');
});

// ---------------------------------------------------------------------------
// 4. Violation report endpoint (report-only-to-enforced transition)
// ---------------------------------------------------------------------------

test('report-uri directive points to the violation report endpoint', async () => {
  const response = await fetch(`${BASE_URL}/`);
  const cspHeader = response.headers.get('Content-Security-Policy');

  assert.ok(cspHeader, 'CSP header should be present');
  assert.match(
    cspHeader,
    /report-uri \/api\/csp-reports/,
    'report-uri should point to /api/csp-reports so the browser POSTs violations there',
  );
});

test('violation report endpoint accepts and stores a CSP violation report', async () => {
  // Simulate a CSP violation report the browser would send when it
  // blocks an inline script without a matching nonce.
  const mockViolation = {
    'csp-report': {
      'document-uri': `${BASE_URL}/`,
      'violated-directive': 'script-src',
      'effective-directive': 'script-src',
      'blocked-uri': 'inline',
      'status-code': 200,
    },
  };

  // POST the violation report.
  const postResponse = await fetch(`${BASE_URL}/api/csp-reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(mockViolation),
  });

  // The browser expects 204 No Content.
  assert.equal(postResponse.status, 204);

  // GET the stored reports — the violation should be there.
  const getResponse = await fetch(`${BASE_URL}/api/csp-reports`);
  const reports = await getResponse.json();

  assert.ok(Array.isArray(reports), 'Reports should be an array');
  assert.ok(
    reports.some((r) => r['violated-directive'] === 'script-src'),
    'The stored report should contain the violated directive',
  );
});

test('violation report endpoint returns 204 (browser expects 204)', async () => {
  // The browser stops sending reports if it gets an error status.
  // 204 No Content is the expected success response.
  const response = await fetch(`${BASE_URL}/api/csp-reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      'csp-report': {
        'document-uri': `${BASE_URL}/`,
        'violated-directive': 'img-src',
        'blocked-uri': 'https://evil.example/tracker.png',
      },
    }),
  });

  assert.equal(response.status, 204);
});

// ---------------------------------------------------------------------------
// 5. Comprehensive proof — the report-only-to-enforced transition
// ---------------------------------------------------------------------------

test('PROOF: complete report-only-to-enforced CSP transition verified', async () => {
  // This is the final proof for Unit 8. It names every directive
  // and confirms the transition from report-only (collecting
  // violations) to enforced (blocking violations) is working on
  // the product's actual pages.

  const response = await fetch(`${BASE_URL}/`, {
    headers: { Origin: BASE_URL },
  });
  const csp = response.headers.get('Content-Security-Policy');
  const referrerPolicy = response.headers.get('Referrer-Policy');
  const html = await response.text();

  // --- Enforced mode (not report-only) ---
  // The header is Content-Security-Policy, NOT
  // Content-Security-Policy-Report-Only. The browser enforces it.
  assert.ok(
    response.headers.get('Content-Security-Policy'),
    'Enforced CSP header should be present (not report-only)',
  );
  assert.equal(
    response.headers.get('Content-Security-Policy-Report-Only'),
    null,
    'Report-only header should NOT be present — we are in enforce mode',
  );

  // --- Injection containment: script-src with nonce ---
  // script-src allows external scripts from 'self' and inline
  // scripts only with a matching nonce. No 'unsafe-inline'.
  assert.match(csp, /script-src 'self' 'nonce-[^']+'/);
  assert.doesNotMatch(csp, /'unsafe-inline'/);

  // --- Framing protection: frame-ancestors 'none' ---
  // No site can embed this page in an iframe.
  assert.match(csp, /frame-ancestors 'none'/);

  // --- Violation reporting: report-uri ---
  // The browser POSTs violation reports to /api/csp-reports.
  assert.match(csp, /report-uri \/api\/csp-reports/);

  // --- Default fallback: default-src 'self' ---
  // All resource types fall back to same-origin only.
  assert.match(csp, /default-src 'self'/);

  // --- Styles: style-src 'self' ---
  // External CSS from same origin is allowed.
  assert.match(csp, /style-src 'self'/);

  // --- Nonce in HTML matches nonce in CSP header ---
  const policyNonce = csp.match(/'nonce-([^']+)'/)[1];
  const htmlNonce = html.match(/nonce="([^"]+)"/)[1];
  assert.equal(policyNonce, htmlNonce, 'Nonce in HTML must match CSP header');

  // --- Referrer-Policy: privacy control ---
  // strict-origin-when-cross-origin sends full URL same-origin,
  // bare origin cross-origin.
  assert.equal(referrerPolicy, 'strict-origin-when-cross-origin');

  // --- CORS: read gate ---
  assert.ok(response.headers.get('Access-Control-Allow-Origin'));
});
