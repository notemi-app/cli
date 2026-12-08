import { describe, expect, it } from 'vitest';
import { harness, json, TOKEN_ENV } from './harness.js';

const ID = '11111111-1111-4111-8111-111111111111';

function failing(status: number, code: string, headers: Record<string, string> = {}) {
    return harness({
        env: TOKEN_ENV,
        handler: () => json(status, { statusCode: status, code, message: 'по-русски' }, headers),
    });
}

describe('exit codes by API status', () => {
    it.each([
        [400, 'VALIDATION_FAILED', 2],
        [409, 'VERSION_CONFLICT', 2],
        [401, 'API_TOKEN_INVALID', 3],
        [403, 'API_TOKEN_SCOPE', 3],
        [404, 'NOT_FOUND', 4],
        [410, 'CURSOR_EXPIRED', 4],
        [429, 'RATE_LIMITED', 5],
        [426, 'CLIENT_UPGRADE_REQUIRED', 6],
        [500, 'INTERNAL', 1],
        [502, 'HTTP_502', 1],
    ])('%i %s → exit %i', async (status, code, exit) => {
        const result = await failing(status, code).run('items', 'get', ID);
        expect(result.code).toBe(exit);
        expect(result.stderr).toContain(code);
    });
});

describe('error text', () => {
    it('429 says when to retry', async () => {
        const { stderr } = await failing(429, 'RATE_LIMITED', { 'Retry-After': '12' }).run(
            'items',
            'get',
            ID
        );
        expect(stderr).toContain('Retry in 12 s');
    });

    it('a read-only token is told to use a write token', async () => {
        const { stderr } = await failing(403, 'API_TOKEN_SCOPE').run('items', 'delete', ID);
        expect(stderr).toContain('write access');
    });

    it('a shared task is reported as read-only, not as an access problem', async () => {
        const result = await failing(403, 'SHARED_READ_ONLY').run('items', 'delete', ID);
        expect(result.code).toBe(3);
        expect(result.stderr).toContain('change it in the Notemi app');
        expect(result.stderr).toContain('[SHARED_READ_ONLY]');
    });

    it('426 prints the update command', async () => {
        const { stderr } = await failing(426, 'CLIENT_UPGRADE_REQUIRED').run('me');
        expect(stderr).toContain('npm install -g @notemi/cli@latest');
    });

    it('an unknown code gets the generic text of its status, with the code', async () => {
        const { stderr } = await failing(400, 'SOMETHING_NEW').run('items', 'get', ID);
        expect(stderr).toContain('rejected as invalid');
        expect(stderr).toContain('[SOMETHING_NEW]');
        expect(stderr).not.toContain('по-русски');
    });

    it('validation errors list the fields', async () => {
        const cli = harness({
            env: TOKEN_ENV,
            handler: () =>
                json(400, {
                    statusCode: 400,
                    code: 'VALIDATION_FAILED',
                    message: 'x',
                    issues: [{ path: ['subtasks', 0, 'text'], message: 'Too short' }],
                }),
        });
        const { stderr } = await cli.run('items', 'create', '--type', 'task', '--subtask', '');
        expect(stderr).toContain('subtasks.0.text: Too short');
    });
});

describe('--json', () => {
    it('an API error leaves stdout empty and puts JSON with code and message on stderr', async () => {
        const { stdout, stderr, code } = await failing(404, 'NOT_FOUND').run(
            'items',
            'get',
            ID,
            '--json'
        );
        expect(code).toBe(4);
        expect(stdout).toBe('');
        expect(JSON.parse(stderr)).toMatchObject({ code: 'NOT_FOUND', status: 404 });
        expect(JSON.parse(stderr).message).toEqual(expect.any(String));
    });

    it('an invalid call is JSON on stderr too, with exit 2', async () => {
        const cli = harness({ env: TOKEN_ENV });
        const { stdout, stderr, code } = await cli.run('items', 'list', '--bogus', '--json');
        expect(code).toBe(2);
        expect(stdout).toBe('');
        expect(JSON.parse(stderr)).toMatchObject({ code: 'USAGE' });
    });
});

describe('invalid calls', () => {
    it.each([
        [['items', 'lst']],
        [['items', 'create']],
        [['items', 'list', '--today', '--overdue']],
        [['items', 'create', '--type', 'task', '--priority', 'urgent']],
        [['items', 'update', ID]],
        [['items', 'changes']],
    ])('%j → exit 2 without a request', async argv => {
        const cli = harness({ env: TOKEN_ENV });
        const { code } = await cli.run(...argv);
        expect(code).toBe(2);
        expect(cli.requests).toHaveLength(0);
    });

    it('--help and --version exit with 0', async () => {
        const cli = harness();
        expect((await cli.run('--help')).code).toBe(0);
        const version = await cli.run('--version');
        expect(version.code).toBe(0);
        expect(version.stdout.trim()).toBe('0.1.0');
    });
});
