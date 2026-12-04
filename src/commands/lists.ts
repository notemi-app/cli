import { randomUUID } from 'node:crypto';
import type { Command } from 'commander';
import { call } from '../client.js';
import { usageError } from '../errors.js';
import type { components } from '../generated/v1.js';
import { itemDetails, table } from '../output.js';
import { action, parsePriority, type Runtime } from '../runtime.js';

type Category = components['schemas']['Category'];
type AddSubtask = components['schemas']['AddSubtask'];
type UpdateSubtask = components['schemas']['UpdateSubtask'];

const IDEMPOTENCY_HELP =
    'repeat-safe key: the same key never creates a second one (default: random per call)';

function categoryText(category: Category): string {
    return `${category.name}  ${category.color}  (${category.id})\n`;
}

/** `--after start` puts the entry first; the API takes `null` for that. */
function afterOption(value: unknown): string | null | undefined {
    if (typeof value !== 'string') return undefined;
    return value === 'start' ? null : value;
}

export function registerLists(program: Command, runtime: Runtime): void {
    const subtasks = program.command('subtasks').description('Checklist entries of a task');

    action(
        subtasks
            .command('add')
            .description('Add a checklist entry without touching the others')
            .argument('<item-id>', 'item ID')
            .argument('<text>', 'entry text')
            .option('--done', 'add it already checked')
            .option('--priority <p>', '0-3 or none, low, medium, high', parsePriority)
            .option('--after <subtask-id>', 'put it after this entry; `start` puts it first')
            .option('--idempotency-key <key>', IDEMPOTENCY_HELP),
        runtime,
        async ([itemId, text], options) => {
            const api = await runtime.api();
            const after = afterOption(options.after);
            const body: AddSubtask = {
                text: text!,
                ...(options.done ? { done: true } : {}),
                ...(options.priority !== undefined
                    ? { priority: options.priority as AddSubtask['priority'] }
                    : {}),
                ...(after !== undefined ? { after } : {}),
            };
            const item = await call(
                api.POST('/v1/items/{id}/subtasks', {
                    params: {
                        path: { id: itemId! },
                        header: {
                            'Idempotency-Key':
                                (options.idempotencyKey as string | undefined) ?? randomUUID(),
                        },
                    },
                    body,
                })
            );
            runtime.print(item, () => itemDetails(item));
        }
    );

    action(
        subtasks
            .command('update')
            .description('Change one checklist entry')
            .argument('<item-id>', 'item ID')
            .argument('<subtask-id>', 'entry ID (see `notemi items get`)')
            .option('--text <text>', 'new text')
            .option('--done', 'check it')
            .option('--no-done', 'uncheck it')
            .option('--priority <p>', '0-3 or none, low, medium, high', parsePriority)
            .option('--after <subtask-id>', 'move it after this entry; `start` moves it first'),
        runtime,
        async ([itemId, subtaskId], options) => {
            const after = afterOption(options.after);
            const body: UpdateSubtask = {
                ...(options.text !== undefined ? { text: options.text as string } : {}),
                ...(options.done !== undefined ? { done: Boolean(options.done) } : {}),
                ...(options.priority !== undefined
                    ? { priority: options.priority as UpdateSubtask['priority'] }
                    : {}),
                ...(after !== undefined ? { after } : {}),
            };
            if (Object.keys(body).length === 0) {
                throw usageError('Nothing to change: pass --text, --done, --priority or --after.');
            }
            const api = await runtime.api();
            const item = await call(
                api.PATCH('/v1/items/{id}/subtasks/{subtaskId}', {
                    params: { path: { id: itemId!, subtaskId: subtaskId! } },
                    body,
                })
            );
            runtime.print(item, () => itemDetails(item));
        }
    );

    action(
        subtasks
            .command('rm')
            .description('Remove one checklist entry')
            .argument('<item-id>', 'item ID')
            .argument('<subtask-id>', 'entry ID'),
        runtime,
        async ([itemId, subtaskId]) => {
            const api = await runtime.api();
            await call(
                api.DELETE('/v1/items/{id}/subtasks/{subtaskId}', {
                    params: { path: { id: itemId!, subtaskId: subtaskId! } },
                })
            );
            runtime.done(`Removed ${subtaskId}.`);
        }
    );

    const categories = program.command('categories').description('Categories of a workspace');

    action(
        categories
            .command('list')
            .description('List categories')
            .option('--workspace <id>', 'workspace ID (default: the configured one)'),
        runtime,
        async (_args, options) => {
            const api = await runtime.api();
            const workspaceId = await runtime.workspace(options.workspace as string | undefined);
            const result = await call(
                api.GET('/v1/categories', {
                    params: { query: workspaceId ? { workspaceId } : {} },
                })
            );
            runtime.print(
                result,
                () =>
                    table(
                        ['ID', 'COLOR', 'NAME'],
                        result.categories.map(category => [
                            category.id,
                            category.color,
                            category.name,
                        ])
                    ) || 'No categories.\n'
            );
        }
    );

    action(
        categories
            .command('create')
            .description('Create a category')
            .argument('<name>', 'category name')
            .option('--color <hex>', 'color like #2f6fe0 (default: next palette color)')
            .option('--workspace <id>', 'workspace ID (default: the configured one)')
            .option('--idempotency-key <key>', IDEMPOTENCY_HELP),
        runtime,
        async ([name], options) => {
            const api = await runtime.api();
            const workspaceId = await runtime.workspace(options.workspace as string | undefined);
            const category = await call(
                api.POST('/v1/categories', {
                    params: {
                        header: {
                            'Idempotency-Key':
                                (options.idempotencyKey as string | undefined) ?? randomUUID(),
                        },
                    },
                    body: {
                        name: name!,
                        ...(options.color ? { color: options.color as string } : {}),
                        ...(workspaceId ? { workspaceId } : {}),
                    },
                })
            );
            runtime.print(category, () => categoryText(category));
        }
    );

    action(
        categories
            .command('update')
            .description('Rename or recolor a category')
            .argument('<id>', 'category ID')
            .option('--name <name>', 'new name')
            .option('--color <hex>', 'new color like #2f6fe0'),
        runtime,
        async ([id], options) => {
            if (options.name === undefined && options.color === undefined) {
                throw usageError('Nothing to change: pass --name or --color.');
            }
            const api = await runtime.api();
            const category = await call(
                api.PATCH('/v1/categories/{id}', {
                    params: { path: { id: id! } },
                    body: {
                        ...(options.name !== undefined ? { name: options.name as string } : {}),
                        ...(options.color !== undefined ? { color: options.color as string } : {}),
                    },
                })
            );
            runtime.print(category, () => categoryText(category));
        }
    );

    action(
        categories
            .command('delete')
            .description('Delete a category; its items stay, without a category')
            .argument('<id>', 'category ID')
            .option('--move-to <id>', 'move its items to this category instead'),
        runtime,
        async ([id], options) => {
            const api = await runtime.api();
            await call(
                api.DELETE('/v1/categories/{id}', {
                    params: { path: { id: id! } },
                    ...(options.moveTo ? { body: { moveTo: options.moveTo as string } } : {}),
                })
            );
            runtime.done(`Deleted category ${id}.`);
        }
    );
}
