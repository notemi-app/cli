import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CliError, EXIT } from './errors.js';

export interface Config {
    token?: string;
    defaultWorkspaceId?: string;
}

export function configPath(
    env: NodeJS.ProcessEnv,
    platform: NodeJS.Platform,
    home: string
): string {
    if (platform === 'win32') {
        return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'notemi', 'config.json');
    }
    return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'notemi', 'config.json');
}

export async function readConfig(path: string): Promise<Config> {
    let raw: string;
    try {
        raw = await readFile(path, 'utf8');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
        throw error;
    }
    try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new Error('not an object');
        }
        const { token, defaultWorkspaceId } = parsed as Record<string, unknown>;
        return {
            ...(typeof token === 'string' ? { token } : {}),
            ...(typeof defaultWorkspaceId === 'string' ? { defaultWorkspaceId } : {}),
        };
    } catch {
        throw new CliError(
            `The config file ${path} is not valid JSON. Fix or delete it.`,
            EXIT.error,
            'CONFIG_INVALID'
        );
    }
}

/**
 * The file holds a token, so only the owner may read it. `mode` of `writeFile` applies only when
 * the file is created, hence the explicit `chmod` for a file that already existed.
 */
export async function writeConfig(path: string, config: Config): Promise<void> {
    const dir = dirname(path);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700);
    await writeFile(path, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
    await chmod(path, 0o600);
}

export type TokenSource = 'env' | 'file';

export function resolveToken(
    env: NodeJS.ProcessEnv,
    config: Config
): { token: string; source: TokenSource } | null {
    const fromEnv = env.NOTEMI_TOKEN?.trim();
    if (fromEnv) return { token: fromEnv, source: 'env' };
    if (config.token) return { token: config.token, source: 'file' };
    return null;
}

/** `ntm_…wxyz`: enough to tell tokens apart, never enough to use one. */
export function maskToken(token: string): string {
    const underscore = token.indexOf('_');
    const prefix = underscore > 0 && underscore < 8 ? token.slice(0, underscore + 1) : '';
    if (token.length - prefix.length <= 8) return `${prefix}…`;
    return `${prefix}…${token.slice(-4)}`;
}
