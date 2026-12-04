import { describe, expect, it } from 'vitest';
import { previousDay } from '../src/commands/items.js';
import { harness, item, json, ME, TOKEN_ENV, type Recorded } from './harness.js';

const ID = '11111111-1111-4111-8111-111111111111';
const SUB = '33333333-3333-4333-8333-333333333333';
const WS = '44444444-4444-4444-8444-444444444444';

/** Answers like the API would for the route, so one harness serves a whole command. */
function api(request: Recorded): Response {
    const { method, path } = request;
    if (path === '/v1/me') return json(200, ME);
    if (path === '/v1/workspaces') {
        return json(200, {
            workspaces: [
                { id: WS, name: 'Work', description: null, color: null, isDefault: false },
            ],
        });
    }
    if (method === 'GET' && path === '/v1/items')
        return json(200, { items: [item()], nextCursor: null });
    if (path === '/v1/items/search') return json(200, { items: [item()] });
    if (path === '/v1/pins') return json(200, { pins: [{ itemId: ID, pinnedAt: ME.user.today }] });
    if (path === '/v1/feed-hidden') return json(200, { items: [] });
    if (path === '/v1/categories' && method === 'GET') return json(200, { categories: [] });
    if (path === '/v1/categories') {
        return json(201, {
            id: ID,
            workspaceId: WS,
            name: 'Home',
            color: '#2f6fe0',
            createdAt: '2026-03-01T10:00:00.000Z',
            updatedAt: '2026-03-01T10:00:00.000Z',
        });
    }
    if (method === 'DELETE' || method === 'PUT') return json(204, null);
    return json(method === 'POST' ? 201 : 200, item());
}

function cli(setup: Parameters<typeof harness>[0] = {}) {
    return harness({ env: TOKEN_ENV, handler: api, ...setup });
}

describe('items list shortcuts', () => {
    it('--today asks the API for today and filters active tasks due today', async () => {
        const c = cli();
        await c.run('items', 'list', '--today');
        expect(c.requests.map(r => r.path)).toEqual(['/v1/me', '/v1/items']);
        expect(c.requests[1]!.query).toEqual({
            type: 'task',
            status: 'active',
            dueFrom: ME.user.today,
            dueTo: ME.user.today,
        });
    });

    it('--overdue filters active tasks due up to yesterday', async () => {
        const c = cli();
        await c.run('items', 'list', '--overdue');
        expect(c.requests[1]!.query).toEqual({
            type: 'task',
            status: 'active',
            dueTo: '2026-02-28',
        });
    });

    it.each([
        ['2026-03-01', '2026-02-28'],
        ['2028-03-01', '2028-02-29'],
        ['2027-01-01', '2026-12-31'],
    ])('previousDay(%s) = %s', (day, before) => {
        expect(previousDay(day)).toBe(before);
    });

    it('filters become query parameters', async () => {
        const c = cli();
        await c.run(
            'items',
            'list',
            '--type',
            'note',
            '--status',
            'done',
            '--category-id',
            'none',
            '--due-from',
            '2026-01-01',
            '--due-to',
            '2026-01-31',
            '--limit',
            '10'
        );
        expect(c.requests[0]!.query).toEqual({
            type: 'note',
            status: 'done',
            categoryId: 'none',
            dueFrom: '2026-01-01',
            dueTo: '2026-01-31',
            limit: '10',
        });
    });
});

describe('default workspace from the config', () => {
    it('is passed where its absence means the default workspace', async () => {
        const c = cli({ config: { defaultWorkspaceId: WS } });
        await c.run('items', 'list');
        await c.run('items', 'create', '--type', 'note', '--title', 'x');
        await c.run('categories', 'list');
        await c.run('categories', 'create', 'Home');
        expect(c.requests[0]!.query.workspaceId).toBe(WS);
        expect(c.requests[1]!.body).toMatchObject({ workspaceId: WS });
        expect(c.requests[2]!.query.workspaceId).toBe(WS);
        expect(c.requests[3]!.body).toMatchObject({ workspaceId: WS });
    });

    it('--workspace overrides it', async () => {
        const c = cli({ config: { defaultWorkspaceId: WS } });
        await c.run('items', 'list', '--workspace', ID);
        expect(c.requests[0]!.query.workspaceId).toBe(ID);
    });

    it('search ignores it and covers all workspaces', async () => {
        const c = cli({ config: { defaultWorkspaceId: WS } });
        await c.run('items', 'search', 'milk');
        expect(c.requests[0]!.query).toEqual({ q: 'milk' });
    });

    it('config set-workspace saves a workspace that exists', async () => {
        const c = cli();
        expect((await c.run('config', 'set-workspace', WS)).code).toBe(0);
        expect(c.readConfig().defaultWorkspaceId).toBe(WS);
        expect((await c.run('config', 'set-workspace', ID)).code).toBe(4);
    });
});

describe('items create', () => {
    it('flags become the body of POST /v1/items', async () => {
        const c = cli();
        const { code } = await c.run(
            'items',
            'create',
            '--type',
            'task',
            '--title',
            'Buy milk',
            '--due-date',
            '2026-12-05',
            '--due-time',
            '09:30',
            '--priority',
            'high',
            '--subtask',
            'Milk',
            '--subtask',
            'Bread',
            '--reminder',
            '15',
            '--repeat',
            'week',
            '--repeat-byday',
            'mo,fr',
            '--category-id',
            SUB
        );
        expect(code).toBe(0);
        const [request] = c.requests;
        expect(request!.method).toBe('POST');
        expect(request!.path).toBe('/v1/items');
        expect(request!.body).toEqual({
            type: 'task',
            title: 'Buy milk',
            dueDate: '2026-12-05',
            dueTime: '09:30',
            priority: 3,
            categoryId: SUB,
            subtasks: [{ text: 'Milk' }, { text: 'Bread' }],
            reminders: [{ kind: 'before', offsetMinutes: 15 }],
            repeat: { freq: 'week', byday: ['MO', 'FR'] },
        });
    });

    it('--content - takes the body from stdin unchanged', async () => {
        const body = '# Release\n\ncommit abc\n  indented\n';
        const c = cli({ stdin: body });
        await c.run('items', 'create', '--type', 'note', '--title', 'Release', '--content', '-');
        expect(c.requests[0]!.body).toMatchObject({ content: body });
    });

    it('sends a fresh Idempotency-Key per call, or the given one', async () => {
        const c = cli();
        await c.run('items', 'create', '--type', 'note');
        await c.run('items', 'create', '--type', 'note');
        await c.run('items', 'create', '--type', 'note', '--idempotency-key', 'job-42');
        const keys = c.requests.map(r => r.headers.get('Idempotency-Key'));
        expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
        expect(keys[1]).not.toBe(keys[0]);
        expect(keys[2]).toBe('job-42');
    });

    it('categories create and subtasks add send a key too', async () => {
        const c = cli();
        await c.run('categories', 'create', 'Home', '--color', '#2f6fe0');
        await c.run('subtasks', 'add', ID, 'Milk', '--after', 'start', '--done');
        expect(c.requests.every(r => r.headers.get('Idempotency-Key'))).toBe(true);
        expect(c.requests[0]!.body).toEqual({ name: 'Home', color: '#2f6fe0' });
        expect(c.requests[1]!.body).toEqual({ text: 'Milk', after: null, done: true });
    });
});

describe('items update', () => {
    it('sends only the given fields; --no-* clears them', async () => {
        const c = cli();
        await c.run(
            'items',
            'update',
            ID,
            '--status',
            'done',
            '--no-due-date',
            '--no-category-id',
            '--no-repeat',
            '--no-reminders',
            '--if-version',
            '3'
        );
        const [request] = c.requests;
        expect(request!.method).toBe('PATCH');
        expect(request!.path).toBe(`/v1/items/${ID}`);
        expect(request!.body).toEqual({
            status: 'done',
            dueDate: null,
            categoryId: null,
            repeat: null,
            reminders: [],
            version: 3,
        });
    });

    it('--if-version alone is not a change', async () => {
        const c = cli();
        expect((await c.run('items', 'update', ID, '--if-version', '3')).code).toBe(2);
        expect(c.requests).toHaveLength(0);
    });
});

describe('commands map to their routes', () => {
    it.each([
        [['items', 'get', ID], 'GET', `/v1/items/${ID}`],
        [['items', 'delete', ID], 'DELETE', `/v1/items/${ID}`],
        [['items', 'pin', ID], 'PUT', `/v1/items/${ID}/pin`],
        [['items', 'unpin', ID], 'DELETE', `/v1/items/${ID}/pin`],
        [['items', 'hide', ID], 'PUT', `/v1/items/${ID}/feed-hide`],
        [['items', 'unhide', ID], 'DELETE', `/v1/items/${ID}/feed-hide`],
        [['items', 'pins'], 'GET', '/v1/pins'],
        [['items', 'hidden'], 'GET', '/v1/feed-hidden'],
        [['subtasks', 'update', ID, SUB, '--no-done'], 'PATCH', `/v1/items/${ID}/subtasks/${SUB}`],
        [['subtasks', 'rm', ID, SUB], 'DELETE', `/v1/items/${ID}/subtasks/${SUB}`],
        [['categories', 'update', ID, '--name', 'X'], 'PATCH', `/v1/categories/${ID}`],
        [['categories', 'delete', ID, '--move-to', SUB], 'DELETE', `/v1/categories/${ID}`],
        [['workspaces'], 'GET', '/v1/workspaces'],
    ])('%j → %s %s', async (argv, method, path) => {
        const c = cli();
        const { code } = await c.run(...argv);
        expect(code).toBe(0);
        expect(c.requests.map(r => `${r.method} ${r.path}`)).toEqual([`${method} ${path}`]);
    });

    it('bodies of subtask and category changes', async () => {
        const c = cli();
        await c.run('subtasks', 'update', ID, SUB, '--no-done', '--text', 'Oat milk');
        await c.run('categories', 'delete', ID, '--move-to', SUB);
        expect(c.requests[0]!.body).toEqual({ text: 'Oat milk', done: false });
        expect(c.requests[1]!.body).toEqual({ moveTo: SUB });
    });
});

describe('--json output', () => {
    it('stdout is exactly the API body, pagination hints stay out', async () => {
        const page = { items: [item()], nextCursor: 'c2' };
        const c = cli({ handler: () => json(200, page) });
        const { stdout, stderr } = await c.run('items', 'list', '--json');
        expect(JSON.parse(stdout)).toEqual(page);
        expect(stderr).toBe('');
    });

    it('a response without a body prints {"ok":true}', async () => {
        const { stdout } = await cli().run('items', 'delete', ID, '--json');
        expect(JSON.parse(stdout)).toEqual({ ok: true });
    });

    it('without --json the next page cursor is a hint on stderr', async () => {
        const c = cli({ handler: () => json(200, { items: [item()], nextCursor: 'c2' }) });
        const { stdout, stderr } = await c.run('items', 'list');
        expect(stdout).toContain('Buy milk');
        expect(stderr).toContain('--cursor c2');
    });
});

describe('--all', () => {
    it('items list follows nextCursor with the same filters', async () => {
        const c = cli({
            handler: request =>
                request.query.cursor
                    ? json(200, { items: [item({ id: SUB })], nextCursor: null })
                    : json(200, { items: [item()], nextCursor: 'c2' }),
        });
        const { stdout } = await c.run('items', 'list', '--type', 'task', '--all', '--json');
        expect(c.requests[1]!.query).toEqual({ type: 'task', cursor: 'c2' });
        expect(JSON.parse(stdout)).toEqual({
            items: [item(), item({ id: SUB })],
            nextCursor: null,
        });
    });

    it('items changes keeps the serverTime of the last page', async () => {
        const c = cli({
            handler: request =>
                request.query.cursor
                    ? json(200, {
                          items: [],
                          deletedIds: [SUB],
                          serverTime: '2026-03-01T10:05:00.000Z',
                          nextCursor: null,
                      })
                    : json(200, {
                          items: [item()],
                          deletedIds: [],
                          serverTime: '2026-03-01T10:00:00.000Z',
                          nextCursor: 'c2',
                      }),
        });
        const { stdout } = await c.run(
            'items',
            'changes',
            '--since',
            '2026-02-01T00:00:00Z',
            '--all',
            '--json'
        );
        expect(c.requests[1]!.query).toEqual({ cursor: 'c2' });
        expect(JSON.parse(stdout)).toEqual({
            items: [item()],
            deletedIds: [SUB],
            serverTime: '2026-03-01T10:05:00.000Z',
            nextCursor: null,
        });
    });
});
