import { readFile } from "node:fs/promises";
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVanillaApp } from "./app.mjs";
import { createCorsMiddleware } from "./http/cors.mjs";
import { createCspMiddleware } from "./http/csp.mjs";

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
                ctx.res.writeHead(200, {'Content-Type': 'text/html; chatset=utf-8' });
                ctx.res.end(html);
            },
        },
        {
            method: 'GET',
            pattern: '/api/hello',
            handler: async (ctx) => {
                ctx.res.writeHead(200, {'Content-Type': 'application/json'});
                ctx.res.end(JSON.stringify({message: 'Hello from the Vanilla HTTP adapter'}),);
            },
        },
        {
            method: "POST",
            pattern: '/api/echo',
            handler: async (ctx) => {
                ctx.res.writeHead(200, {'Content-Type': 'application/json'});
                ctx.res.end(JSON.stringify({received: ctx.body}))
            },
        },
        //Task routes
        // Get /api/tasks Return all tasks
        {
            method: 'GET',
            pattern: '/api/tasks',
            handler: async (ctx) => {
                ctx.res.writeHead(200, {'Content-Type': 'application/json'});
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

                ctx.res.writeHead(201, { 'Content-Type': 'application/json' });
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
                    ctx.res.writeHead(404, { 'Content-Type': 'application/json' });
                    ctx.res.end(JSON.stringify({ code: 'not_found', detail: 'Task not found.' }));
                    return;
                }
                ctx.res.writeHead(200, { 'Content-Type': 'application/json' });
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
                    ctx.res.writeHead(404, { 'Content-Type': 'application/json' });
                    ctx.res.end(JSON.stringify({ code: 'not_found', detail: 'Task not found.' }));
                    return;
                }
                const [removed] = tasks.splice(index, 1);
                ctx.res.writeHead(200, { 'Content-Type': 'application/json' });
                ctx.res.end(JSON.stringify(removed));
            },
        },
    ],
    middlewares: [
        createCorsMiddleware({
            allowedOrigin: `http://${host}:${port}`,
        }),
        // CSP middleware — report-only mode first.
        // The policy allows 'self' for scripts and styles, matching
        // the current page (external app.js module, external styles.css,
        // no inline scripts). Report-only collects any violations before
        // we switch to enforce mode.
        createCspMiddleware({
            policy: "default-src 'self'; script-src 'self'; style-src 'self'",
            reportOnly: true,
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

