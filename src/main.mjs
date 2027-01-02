import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVanillaApp } from "./app.mjs";
import { createCacheControlMiddleware } from "./http/cache-control.mjs";
import { handleConditionalRequest } from "./http/conditional.mjs";
import { createCorsMiddleware } from "./http/cors.mjs";
import { createCspMiddleware } from "./http/csp.mjs";
import { createEtagMiddleware } from "./http/etag.mjs";
import { createReferrerPolicyMiddleware } from "./http/referrer-policy.mjs";
import { createVaryMiddleware } from "./http/vary.mjs";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const publicRootDir = path.resolve(currentDir, '../public');

const host = process.env.HOST ?? '0.0.0.0';
const port = Number(process.env.PORT ?? '3000');

const tasks = [
    { id: 'task-1', title: 'Read chapter 3', status: 'todo' },
    { id: 'task-2', title: 'Build the network adapter', status: 'in_progress' },
    { id: 'task-3', title: 'Write the end-to-end test', status: 'done' },
];
let nextTaskId = 'task-4';

// --- In-memory CSP violation reports (Build 2) --
// CSP violation reports received from the browser. When the browser
// blocks a resource because of CSP, it POSTs a violation report to
// /api/csp-reports (the report-uri in the CSP policy). Each report
// is stored here so we can inspect what was blocked and why.
const cspReports = [];

function generateNonce() {
    return randomBytes(16).toString('base64');
}

const app = createVanillaApp({
    serverConfig: {
        host,
        port,
    },
    publicRootDir,
    routes: [
        {
            method: 'GET',
            pattern: '/',
            handler: async (ctx) => {
                const html = await readFile(path.join(publicRootDir, 'index.html'), 'utf-8');

                // Interpolate the per-response CSP nonce into the HTML.
                // The CSP middleware exposed ctx.cspNonce. The inline script
                // in index.html uses the placeholder {{cspNonce}}, which we
                // replace with the actual nonce value so the script's nonce
                // attribute matches the nonce in the CSP policy.
                // Compute the ETag on the TEMPLATE (before nonce interpolation).
                // The template is stable — it doesn't change between requests.
                // The nonce is the only variable part, and it changes every
                // response. Computing the ETag on the template makes the ETag
                // stable, so conditional requests (If-None-Match) can match.
                //
                // Conditional request: check If-None-Match against the ETag
                // computed from the template. If the client's stored ETag
                // matches, the content hasn't changed — the handler sends a
                // 304 Not Modified with no body. If it doesn't match, the
                // handler returns false and we proceed with the full 200
                // response.

                const notModified = handleConditionalRequest(ctx, html);
                if (notModified) {
                    return;
                }

                const nonceValue = ctx.cspNonce ?? '';
                const htmlWithNonce = html.replace(/\{\{cspNonce\}\}/g, nonceValue);
                ctx.res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
                ctx.res.end(htmlWithNonce);
            },
        },
        {
            method: 'GET',
            pattern: '/api/hello',
            handler: async (ctx) => {
                ctx.res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300'});
                ctx.res.end(JSON.stringify({message: 'Hello from the Vanilla HTTP adapter'}),);
            },
        },
        {
            method: "POST",
            pattern: '/api/echo',
            handler: async (ctx) => {
                ctx.res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300'});
                ctx.res.end(JSON.stringify({received: ctx.body}))
            },
        },
        //Task routes
        // Get /api/tasks Return all tasks
        {
            method: 'GET',
            pattern: '/api/tasks',
            handler: async (ctx) => {
                ctx.res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300'});
                ctx.res.end(JSON.stringify(tasks));
            },
        },
        // POST /api/tasks — add a new task from the request body
        {
            method: 'POST',
            pattern: '/api/tasks',
            handler: async (ctx) => {
                const task = {
                    id: nextTaskId,
                    title: ctx.body?.title ?? 'Untitled task',
                    status: ctx.body?.status ?? 'todo',
                };
                tasks.push(task);
                nextTaskId = 'task-' + (Number(nextTaskId.split('-')[1]) + 1);

                ctx.res.writeHead(201, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' });
                ctx.res.end(JSON.stringify(task));
            },
        },
        // GET /api/tasks/:id — return a single task by id
        {
            method: 'GET',
            pattern: '/api/tasks/:id',
            handler: async (ctx) => {
                const task = tasks.find((t) => t.id === ctx.params.id);
                if (!task) {
                    ctx.res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' });
                    ctx.res.end(JSON.stringify({ code: 'not_found', detail: 'Task not found.' }));
                    return;
                }
                ctx.res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' });
                ctx.res.end(JSON.stringify(task));
            },
        },
        // DELETE /api/tasks/:id — remove a task by id
        {
            method: 'DELETE',
            pattern: '/api/tasks/:id',
            handler: async (ctx) => {
                const index = tasks.findIndex((t) => t.id === ctx.params.id);
                if (index === -1) {
                    ctx.res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' });
                    ctx.res.end(JSON.stringify({ code: 'not_found', detail: 'Task not found.' }));
                    return;
                }
                const [removed] = tasks.splice(index, 1);
                ctx.res.writeHead(200, { 'Content-Type': 'application/json' });
                ctx.res.end(JSON.stringify(removed));
            },
        },
        // --- CSP violation report routes (Build 2) --
        // POST /api/csp-reports -- receive a CSP violation report from
        // the browser. The browser POSTs a JSON body with a
        // 'csp-report' object containing the violated directive, the
        // blocked resource URL, and the document URL.
        {
            method: 'POST',
            pattern: '/api/csp-reports',
            handler: async (ctx) => {
                const report = ctx.body?.['csp-report'] ?? null;

                if (report) {
                    //Store the violation report for inspection
                    cspReports.push(report);
                    console.log(
                        '[CSP] Violation: '+ report['violated-directive']+
                        'blocked '+ report['blocked-uri'] || '(inline)' +
                        'on '+ report['document-uri'],
                    );
                }
                // Always return 204 No Content -- the browser expects a
                // 204 response. Returning an error code causes the browser
                // to stop sending reports.
                ctx.res.writeHead(204);
                ctx.res.end();
            },
        },
        {
            method: 'GET',
            pattern: '/api/csp-reports',
            handler: async(ctx) => {
                ctx.res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' });
                ctx.res.end(JSON.stringify(cspReports));
            },
        },
        {
            method: 'GET',
            pattern: '/api/profile',
            handler: async (ctx) => {
                // Dynamic import: the repository module imports pg at the
                // top level. If pg is not installed or the database is
                // down, this import fails gracefully and we return a 503.                

                const profile = {
                    userId: 'user-42',
                    name: 'Demo User',
                    email: 'demo@example.com'
                };

                ctx.res.writeHead(200, {
                    'Content-Type': 'application/json',
                    'Cache-Control': 'private, no-store',
                });
                ctx.res.end(JSON.stringify(profile));
            }
        },
    ],
    middlewares: [
        createCorsMiddleware({
            allowedOrigin: `http://${host}:${port}`,
        }),
        // CSP middleware — enforce mode with per-response nonces.
        // Each request gets a fresh nonce via generateNonce(). The
        // nonce is injected into script-src and exposed on ctx.cspNonce
        // for the HTML route handler to use in inline scripts.
        createCspMiddleware({
            policy: "default-src 'self'; script-src 'self'; style-src 'self'; report-uri /api/csp-reports; frame-ancestors 'none'",
            reportOnly: false,
            getNonce: generateNonce,
        }),
        // Referrer-Policy middleware — controls what referrer information
        // the browser sends when navigating away from this page.
        // strict-origin-when-cross-origin: send the full URL to
        // same-origin requests (safe and useful), and only the bare
        // origin to cross-origin requests (avoids leaking private
        // paths and query strings to third-party sites).
        createReferrerPolicyMiddleware({
            policy: 'strict-origin-when-cross-origin',
        }),
        // Cache-Control middleware — defines the caching contract between
        // the server and every cache layer (browser, CDN, proxy).
        // Default policy: public, max-age=60 — the response may be
        // stored by both private and shared caches, and is fresh for
        // 60 seconds. This is a general-purpose default; specific
        // resource kinds will get their own policies in Build 4.
        createCacheControlMiddleware({
            directives: 'public, max-age=60',
        }),
        // ETag middleware -- wraps ctx.res.end() to compute a SHA-256
        // hash of the response body and set the ETag header. This
        // enables conditional requests: the client stores the ETag and
        // sends it back as If-None-Match on subsequent requests.
        createEtagMiddleware(),
        // Vary middleware -- tells caches which request headers affect
        // the response. Accept-Encoding is the most common Vary value:
        // the response may be gzip-compressed or uncompressed depending
        // on the client's Accept-Encoding header. Caches must include
        // this header value in the cache key.
        createVaryMiddleware({
            headers: ['Accept-Encoding'],
        }),
    ],
});

let shutdownStarted = false;

async function shutdown(signal) {
    if (shutdownStarted) {
        return;
    }

    shutdownStarted = true;
    console.log(`Received ${signal}; shutting down gracefully...`);

    try {
        await app.stop();
    } catch (err) {
        console.error('Graceful shutdown failed:', err);
        process.exitCode = 1;
    }
}
process.once ('SIGINT', () => {
    void shutdown('SIGINT');
});

process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
});

const address = await app.start();

console.log(`Vanilla HTTP adapter listening on http://localhost:3000/`);

