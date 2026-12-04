import { describe, expect, it } from 'vitest';
import { buildNumberFromVersion } from '../src/version.js';
import { harness, item, json, ME, TOKEN_ENV } from './harness.js';

describe('buildNumberFromVersion', () => {
    it.each([
        ['0.1.0', 100],
        ['1.3.2', 10302],
        ['10.0.0', 100000],
    ])('%s → %i', (version, build) => {
        expect(buildNumberFromVersion(version)).toBe(build);
    });

    it.each(['1.2.100', '0.0.0', '1.2', '1.2.3-beta.1'])('%s is rejected', version => {
        expect(() => buildNumberFromVersion(version)).toThrow();
    });
});

describe('request headers', () => {
    it('every request carries the token and the CLI build of package.json', async () => {
        const cli = harness({ env: TOKEN_ENV });
        await cli.run('me');
        const [request] = cli.requests;
        expect(request!.headers.get('Authorization')).toBe(`Bearer ${TOKEN_ENV.NOTEMI_TOKEN}`);
        expect(request!.headers.get('X-Notemi-Client')).toBe('cli/100');
    });

    it('NOTEMI_API_URL chooses the API address', async () => {
        const cli = harness({ env: { ...TOKEN_ENV, NOTEMI_API_URL: 'http://localhost:3010/' } });
        await cli.run('me');
        expect(cli.requests.map(r => `${r.origin}${r.path}`)).toEqual([
            'http://localhost:3010/v1/me',
        ]);
    });
});

describe('retry after a network failure', () => {
    const failFirst =
        (response: () => Response) =>
        (_request: unknown, attempt: number): Response => {
            if (attempt === 1) throw new TypeError('fetch failed');
            return response();
        };

    it('a read is repeated once', async () => {
        const cli = harness({ env: TOKEN_ENV, handler: failFirst(() => json(200, ME)) });
        const { code } = await cli.run('me');
        expect(code).toBe(0);
        expect(cli.requests).toHaveLength(2);
    });

    it('subtasks add is repeated with the same Idempotency-Key', async () => {
        const cli = harness({ env: TOKEN_ENV, handler: failFirst(() => json(201, item())) });
        const { code } = await cli.run('subtasks', 'add', item().id, 'Milk');
        expect(code).toBe(0);
        const [first, second] = cli.requests;
        expect(first!.headers.get('Idempotency-Key')).toBeTruthy();
        expect(second!.headers.get('Idempotency-Key')).toBe(first!.headers.get('Idempotency-Key'));
        expect(second!.body).toEqual({ text: 'Milk' });
    });

    it('a change without a key is not repeated and exits with 1', async () => {
        const cli = harness({ env: TOKEN_ENV, handler: failFirst(() => json(200, item())) });
        const { code, stderr } = await cli.run('items', 'update', item().id, '--title', 'X');
        expect(code).toBe(1);
        expect(cli.requests).toHaveLength(1);
        expect(stderr).toContain('NETWORK_ERROR');
    });

    it('a second failure is reported, not retried again', async () => {
        const cli = harness({
            env: TOKEN_ENV,
            handler: () => {
                throw new TypeError('fetch failed');
            },
        });
        const { code } = await cli.run('me');
        expect(code).toBe(1);
        expect(cli.requests).toHaveLength(2);
    });
});
