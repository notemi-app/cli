import type { Command } from 'commander';
import { call } from '../client.js';
import { maskToken, readConfig, writeConfig } from '../config.js';
import { CliError, EXIT, usageError } from '../errors.js';
import { table } from '../output.js';
import { action, type Runtime } from '../runtime.js';
import type { components } from '../generated/v1.js';

type Me = components['schemas']['Me'];

function who(me: Me): string {
    return me.user.name || me.user.email || me.user.id;
}

function meText(me: Me): string {
    const lines = [
        `User:      ${who(me)}`,
        ...(me.user.email ? [`Email:     ${me.user.email}`] : []),
        `Timezone:  ${me.user.timezone}`,
        `Today:     ${me.user.today}`,
        `Token:     ${me.token.name} (${me.token.scope})`,
    ];
    return lines.join('\n') + '\n';
}

async function readToken(runtime: Runtime, argument: string | undefined): Promise<string> {
    if (argument !== undefined) return argument.trim();
    const { ctx } = runtime;
    if (!ctx.stdinIsTTY) return (await ctx.readStdin()).trim();
    return (await ctx.promptHidden('API token: ')).trim();
}

export function registerAccount(program: Command, runtime: Runtime): void {
    const auth = program.command('auth').description('Manage the API token');

    action(
        auth
            .command('token')
            .description(
                'Check a personal API token and save it. Without the argument the token is read ' +
                    'from stdin or typed without echo, so it stays out of the shell history.'
            )
            .argument('[token]', 'personal API token (ntm_…)'),
        runtime,
        async ([argument]) => {
            const token = await readToken(runtime, argument);
            if (!token) throw usageError('The token is empty.');
            // Checked before saving: a mistyped token must not replace a working one.
            const me = await call(runtime.apiWith(token).GET('/v1/me'));
            const config = await readConfig(runtime.ctx.configPath);
            await writeConfig(runtime.ctx.configPath, { ...config, token });
            if (runtime.ctx.env.NOTEMI_TOKEN?.trim()) {
                runtime.note(
                    'Note: NOTEMI_TOKEN is set and takes precedence over the saved token.'
                );
            }
            runtime.print(
                me,
                () =>
                    `Saved the token "${me.token.name}" (${me.token.scope}) for ${who(me)} ` +
                    `to ${runtime.ctx.configPath}.\n`
            );
        }
    );

    action(
        auth.command('status').description('Show who the token belongs to and where it comes from'),
        runtime,
        async () => {
            const { token, source } = await runtime.token();
            const me = await call(runtime.apiWith(token).GET('/v1/me'));
            const origin =
                source === 'env' ? 'NOTEMI_TOKEN environment variable' : runtime.ctx.configPath;
            runtime.print({ ...me, tokenSource: source }, () =>
                [
                    `User:     ${who(me)}`,
                    `Token:    ${me.token.name} ${maskToken(token)}`,
                    `Scope:    ${me.token.scope}`,
                    `Expires:  ${me.token.expiresAt ?? 'never'}`,
                    `Source:   ${origin}`,
                    '',
                ].join('\n')
            );
        }
    );

    action(
        auth.command('logout').description('Remove the saved token from the config file'),
        runtime,
        async () => {
            const config = await readConfig(runtime.ctx.configPath);
            const had = Boolean(config.token);
            if (had) {
                delete config.token;
                await writeConfig(runtime.ctx.configPath, config);
            }
            if (runtime.ctx.env.NOTEMI_TOKEN?.trim()) {
                runtime.note('Note: NOTEMI_TOKEN is still set and will be used.');
            }
            runtime.done(had ? 'Removed the saved token.' : 'No saved token.');
        }
    );

    action(
        program.command('me').description('Show the token owner, timezone and today’s date'),
        runtime,
        async () => {
            const me = await call((await runtime.api()).GET('/v1/me'));
            runtime.print(me, () => meText(me));
        }
    );

    action(program.command('workspaces').description('List workspaces'), runtime, async () => {
        const api = await runtime.api();
        const result = await call(api.GET('/v1/workspaces'));
        const saved = (await runtime.loadConfig()).defaultWorkspaceId;
        runtime.print(result, () =>
            table(
                ['ID', 'DEFAULT', 'NAME'],
                result.workspaces.map(ws => [
                    ws.id,
                    [ws.isDefault ? 'account' : '', ws.id === saved ? 'cli' : '']
                        .filter(Boolean)
                        .join(','),
                    ws.name,
                ])
            )
        );
    });

    const config = program.command('config').description('Local CLI settings');

    action(
        config
            .command('set-workspace')
            .description(
                'Use this workspace when a command gets no --workspace (search still covers all workspaces)'
            )
            .argument('<id>', 'workspace ID from `notemi workspaces`'),
        runtime,
        async ([id]) => {
            const api = await runtime.api();
            const { workspaces } = await call(api.GET('/v1/workspaces'));
            const workspace = workspaces.find(ws => ws.id === id);
            if (!workspace) {
                throw new CliError(`No workspace with ID ${id}.`, EXIT.notFound, 'NOT_FOUND', {
                    hint: 'List workspaces with `notemi workspaces`.',
                });
            }
            const current = await readConfig(runtime.ctx.configPath);
            await writeConfig(runtime.ctx.configPath, {
                ...current,
                defaultWorkspaceId: workspace.id,
            });
            runtime.done(`Default workspace: ${workspace.name} (${workspace.id}).`);
        }
    );

    action(
        config.command('unset-workspace').description('Go back to the account’s default workspace'),
        runtime,
        async () => {
            const current = await readConfig(runtime.ctx.configPath);
            delete current.defaultWorkspaceId;
            await writeConfig(runtime.ctx.configPath, current);
            runtime.done('The CLI now uses the account’s default workspace.');
        }
    );
}
