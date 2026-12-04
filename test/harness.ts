import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { run } from '../src/cli.js';
import type { Config } from '../src/config.js';
import type { Context } from '../src/context.js';

export interface Recorded {
    method: string;
    origin: string;
    path: string;
    query: Record<string, string>;
    headers: Headers;
    body: unknown;
}

type Handler = (request: Recorded, attempt: number) => Response | Promise<Response>;

export function json(status: number, body: unknown, headers: Record<string, string> = {}) {
    return new Response(status === 204 ? null : JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
    });
}

export const ME = {
    user: {
        id: 'u1',
        name: 'Ada',
        email: 'ada@example.com',
        timezone: 'Europe/Moscow',
        today: '2026-03-01',
    },
    token: { id: 't1', name: 'laptop', scope: 'write', expiresAt: null, kind: 'personal' },
};

export function item(overrides: Record<string, unknown> = {}) {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        workspaceId: '22222222-2222-4222-8222-222222222222',
        type: 'task',
        title: 'Buy milk',
        content: null,
        contentHtml: null,
        url: null,
        status: 'active',
        categoryId: null,
        priority: 0,
        dueDate: null,
        dueTime: null,
        subtasks: [],
        reminders: [],
        repeat: null,
        source: 'api',
        version: 1,
        createdAt: '2026-03-01T10:00:00.000Z',
        updatedAt: '2026-03-01T10:00:00.000Z',
        ...overrides,
    };
}

export interface Setup {
    env?: Record<string, string>;
    config?: Config;
    stdin?: string;
    tty?: boolean;
    prompt?: string;
    handler?: Handler;
}

/** One CLI process with a fake network, terminal and config directory. */
export function harness(setup: Setup = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'notemi-cli-test-'));
    const configPath = join(dir, 'notemi', 'config.json');
    if (setup.config) {
        mkdirSync(dirname(configPath), { recursive: true });
        writeFileSync(configPath, JSON.stringify(setup.config));
    }
    const requests: Recorded[] = [];
    let stdout = '';
    let stderr = '';
    const handler: Handler = setup.handler ?? (() => json(200, ME));

    const ctx: Context = {
        env: { NOTEMI_API_URL: 'https://api.test', ...setup.env },
        stdout: text => (stdout += text),
        stderr: text => (stderr += text),
        stdinIsTTY: setup.tty ?? false,
        readStdin: async () => setup.stdin ?? '',
        promptHidden: async () => setup.prompt ?? '',
        configPath,
        fetch: async request => {
            const url = new URL(request.url);
            const text = await request.clone().text();
            const recorded: Recorded = {
                method: request.method,
                origin: url.origin,
                path: url.pathname,
                query: Object.fromEntries(url.searchParams),
                headers: request.headers,
                body: text ? JSON.parse(text) : undefined,
            };
            requests.push(recorded);
            return handler(recorded, requests.length);
        },
    };

    return {
        requests,
        configPath,
        readConfig: (): Config => JSON.parse(readFileSync(configPath, 'utf8')),
        async run(...argv: string[]) {
            stdout = '';
            stderr = '';
            const code = await run(argv, ctx);
            return { code, stdout, stderr };
        },
    };
}

export const TOKEN_ENV = { NOTEMI_TOKEN: 'ntm_envtoken1234567890' };
