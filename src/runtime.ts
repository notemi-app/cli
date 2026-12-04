import { Command, InvalidArgumentError } from 'commander';
import { apiBaseUrl, createApi, type Api } from './client.js';
import { readConfig, resolveToken, type Config, type TokenSource } from './config.js';
import type { Context } from './context.js';
import { CliError, EXIT, TOKEN_HINT } from './errors.js';

/** State of one CLI invocation, shared by the command actions. */
export class Runtime {
    json = false;
    private config: Promise<Config> | null = null;

    constructor(readonly ctx: Context) {}

    loadConfig(): Promise<Config> {
        this.config ??= readConfig(this.ctx.configPath);
        return this.config;
    }

    async token(): Promise<{ token: string; source: TokenSource }> {
        // The file is read only without NOTEMI_TOKEN: a broken config must not stop a cron job
        // that passes its token through the environment.
        const fromEnv = resolveToken(this.ctx.env, {});
        const resolved = fromEnv ?? resolveToken(this.ctx.env, await this.loadConfig());
        if (!resolved) {
            throw new CliError('No API token.', EXIT.auth, 'NO_TOKEN', { hint: TOKEN_HINT });
        }
        return resolved;
    }

    apiWith(token: string): Api {
        return createApi({ baseUrl: apiBaseUrl(this.ctx.env), token, fetch: this.ctx.fetch });
    }

    async api(): Promise<Api> {
        return this.apiWith((await this.token()).token);
    }

    /** `--workspace`, else the default workspace saved by `notemi config set-workspace`. */
    async workspace(option: string | undefined): Promise<string | undefined> {
        return option ?? (await this.loadConfig()).defaultWorkspaceId;
    }

    /** The API body as JSON with `--json`, otherwise the human view. */
    print(data: unknown, human: () => string): void {
        if (this.json) this.ctx.stdout(JSON.stringify(data, null, 2) + '\n');
        else this.ctx.stdout(human());
    }

    /** Commands whose API response has no body print `{"ok":true}` with `--json`. */
    done(message: string): void {
        this.print({ ok: true }, () => message + '\n');
    }

    /** Notes for a person (pagination hints, warnings) go to stderr and never mix into data. */
    note(message: string): void {
        if (!this.json) this.ctx.stderr(message + '\n');
    }
}

type Options = Record<string, unknown>;

/**
 * Adds `--json` and wraps the action: commander passes `(...arguments, options, command)`.
 */
export function action(
    command: Command,
    runtime: Runtime,
    handler: (args: string[], options: Options) => Promise<void>
): Command {
    return command
        .option('--json', 'print the API response as JSON (stdout holds only the JSON)')
        .action(async (...params: unknown[]) => {
            const cmd = params.at(-1) as Command;
            const options = cmd.opts<Options>();
            runtime.json = Boolean(options.json);
            await handler(params.slice(0, -2) as string[], options);
        });
}

export function collect(value: string, previous: string[] = []): string[] {
    return [...previous, value];
}

export function parsePriority(value: string): 0 | 1 | 2 | 3 {
    const names: Record<string, 0 | 1 | 2 | 3> = { none: 0, low: 1, medium: 2, high: 3 };
    const priority = /^[0-3]$/.test(value) ? (Number(value) as 0 | 1 | 2 | 3) : names[value];
    if (priority === undefined) {
        throw new InvalidArgumentError('Use 0-3 or none, low, medium, high.');
    }
    return priority;
}

export function parsePositiveInt(value: string): number {
    if (!/^\d+$/.test(value) || Number(value) < 1) {
        throw new InvalidArgumentError('Use a whole number above 0.');
    }
    return Number(value);
}

export function parseNonNegativeInt(value: string): number {
    if (!/^\d+$/.test(value)) throw new InvalidArgumentError('Use a whole number, 0 or above.');
    return Number(value);
}

/** `--content -` reads the body from stdin, byte for byte. */
export async function contentOption(runtime: Runtime, value: unknown): Promise<string | undefined> {
    if (typeof value !== 'string') return undefined;
    return value === '-' ? runtime.ctx.readStdin() : value;
}
