import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configPath, maskToken } from '../src/config.js';
import { harness, json, ME, TOKEN_ENV } from './harness.js';

const TOKEN = 'ntm_secretsecretsecret9f3a';

describe('token source', () => {
    it('NOTEMI_TOKEN wins over the saved token', async () => {
        const cli = harness({ env: TOKEN_ENV, config: { token: 'ntm_savedsavedsaved0000' } });
        await cli.run('me');
        expect(cli.requests[0]!.headers.get('Authorization')).toBe(
            `Bearer ${TOKEN_ENV.NOTEMI_TOKEN}`
        );
    });

    it('a broken config file does not block NOTEMI_TOKEN', async () => {
        const cli = harness({ env: TOKEN_ENV });
        mkdirSync(dirname(cli.configPath), { recursive: true });
        writeFileSync(cli.configPath, '{ not json');
        expect((await cli.run('me')).code).toBe(0);
    });

    it('without any token: exit 3, no request, a hint where to get one', async () => {
        const cli = harness();
        const { code, stderr } = await cli.run('items', 'list');
        expect(code).toBe(3);
        expect(cli.requests).toHaveLength(0);
        expect(stderr).toContain('Settings → Integrations');
    });
});

describe('notemi auth token', () => {
    it('saves a working token readable only by its owner', async () => {
        const cli = harness();
        const { code, stdout } = await cli.run('auth', 'token', TOKEN);
        expect(code).toBe(0);
        expect(cli.requests[0]!.headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
        expect(cli.readConfig().token).toBe(TOKEN);
        expect(stdout).toContain('Ada');
        expect(stdout).toContain('write');
        if (process.platform !== 'win32') {
            expect(statSync(cli.configPath).mode & 0o777).toBe(0o600);
            expect(statSync(dirname(cli.configPath)).mode & 0o777).toBe(0o700);
        }
    });

    it('a rejected token is not saved and exits with 3', async () => {
        const cli = harness({
            config: { token: 'ntm_oldoldoldold1111' },
            handler: () => json(401, { statusCode: 401, code: 'API_TOKEN_INVALID', message: 'x' }),
        });
        const { code } = await cli.run('auth', 'token', TOKEN);
        expect(code).toBe(3);
        expect(cli.readConfig().token).toBe('ntm_oldoldoldold1111');
    });

    it('reads the token from stdin when it is piped', async () => {
        const cli = harness({ stdin: `${TOKEN}\n` });
        await cli.run('auth', 'token');
        expect(cli.readConfig().token).toBe(TOKEN);
    });

    it('asks without echo in a terminal', async () => {
        const cli = harness({ tty: true, prompt: TOKEN });
        await cli.run('auth', 'token');
        expect(cli.readConfig().token).toBe(TOKEN);
    });
});

describe('notemi auth status and logout', () => {
    it('status names the source and never prints the whole token', async () => {
        const cli = harness({ config: { token: TOKEN } });
        const { stdout } = await cli.run('auth', 'status');
        expect(stdout).not.toContain(TOKEN);
        expect(stdout).toContain('ntm_…9f3a');
        expect(stdout).toContain(cli.configPath);
    });

    it('status --json adds the token source to the API body', async () => {
        const cli = harness({ env: TOKEN_ENV });
        const { stdout } = await cli.run('auth', 'status', '--json');
        expect(JSON.parse(stdout)).toEqual({ ...ME, tokenSource: 'env' });
    });

    it('logout removes the token and keeps the other settings', async () => {
        const cli = harness({ config: { token: TOKEN, defaultWorkspaceId: 'w1' } });
        const { code } = await cli.run('auth', 'logout');
        expect(code).toBe(0);
        expect(cli.readConfig()).toEqual({ defaultWorkspaceId: 'w1' });
        expect(cli.requests).toHaveLength(0);
    });
});

describe('config location', () => {
    it.each([
        [{ XDG_CONFIG_HOME: '/x' }, 'linux', '/x/notemi/config.json'],
        [{}, 'linux', '/home/u/.config/notemi/config.json'],
        [{}, 'darwin', '/home/u/.config/notemi/config.json'],
    ] as const)('%j on %s → %s', (env, platform, path) => {
        expect(configPath(env, platform, '/home/u')).toBe(path);
    });

    it('Windows uses APPDATA', () => {
        expect(
            configPath({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32', 'C:\\Users\\u')
        ).toContain('notemi');
    });
});

describe('maskToken', () => {
    it.each([
        ['ntm_abcdefghijklmnop1234', 'ntm_…1234'],
        ['ntm_short', 'ntm_…'],
        ['plainlongtoken5678', '…5678'],
    ])('%s → %s', (token, masked) => {
        expect(maskToken(token)).toBe(masked);
    });
});
