import { randomUUID } from 'node:crypto';
import { Option, type Command } from 'commander';
import { call } from '../client.js';
import { usageError } from '../errors.js';
import type { components, operations } from '../generated/v1.js';
import { itemDetails, itemsTable, table } from '../output.js';
import {
    action,
    collect,
    contentOption,
    parseNonNegativeInt,
    parsePositiveInt,
    parsePriority,
    type Runtime,
} from '../runtime.js';

type ListQuery = NonNullable<operations['listItems']['parameters']['query']>;
type CreateItem = components['schemas']['CreateItem'];
type UpdateItem = components['schemas']['UpdateItem'];
type RepeatRule = components['schemas']['RepeatRule'];
type Item = components['schemas']['Item'];

const TYPES = ['note', 'task', 'link'] as const;
const STATUSES = ['active', 'done'] as const;
const FREQS = ['none', 'day', 'week', 'month', 'year'] as const;
const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;

/** Calendar date arithmetic on `YYYY-MM-DD`, independent of the machine's timezone. */
export function previousDay(date: string): string {
    const day = new Date(`${date}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - 1);
    return day.toISOString().slice(0, 10);
}

function pageHint(runtime: Runtime, nextCursor: string | null): void {
    if (nextCursor) runtime.note(`More: --cursor ${nextCursor}  (or --all)`);
}

function withRepeatOptions(command: Command): Command {
    return command
        .addOption(new Option('--repeat <freq>', 'repeat the task').choices(FREQS))
        .option('--repeat-interval <n>', 'every N periods (default 1)', parsePositiveInt)
        .option('--repeat-byday <days>', `weekdays, comma-separated: ${DAYS.join(',')}`)
        .option('--repeat-until <date>', 'last date of the series, YYYY-MM-DD');
}

function repeatRule(options: Record<string, unknown>): RepeatRule | undefined {
    const { repeat, repeatInterval, repeatByday, repeatUntil } = options;
    if (typeof repeat !== 'string') {
        if (
            repeatInterval !== undefined ||
            repeatByday !== undefined ||
            repeatUntil !== undefined
        ) {
            throw usageError('--repeat-interval, --repeat-byday and --repeat-until need --repeat.');
        }
        return undefined;
    }
    const rule: RepeatRule = { freq: repeat as RepeatRule['freq'] };
    if (typeof repeatInterval === 'number') rule.interval = repeatInterval;
    if (typeof repeatByday === 'string') {
        const days = repeatByday.split(',').map(day => day.trim().toUpperCase());
        const unknown = days.filter(day => !(DAYS as readonly string[]).includes(day));
        if (unknown.length) throw usageError(`Unknown weekday: ${unknown.join(', ')}.`);
        rule.byday = days as RepeatRule['byday'];
    }
    if (typeof repeatUntil === 'string') rule.until = repeatUntil;
    return rule;
}

function reminders(values: unknown): CreateItem['reminders'] {
    if (!Array.isArray(values)) return undefined;
    return values.map(value => ({ kind: 'before' as const, offsetMinutes: Number(value) }));
}

function parseReminder(value: string, previous: string[] = []): string[] {
    return collect(String(parseNonNegativeInt(value)), previous);
}

export function registerItems(program: Command, runtime: Runtime): void {
    const items = program.command('items').description('Notes, tasks and links');

    action(
        items
            .command('list')
            .description('List items of one workspace, newest first')
            .option('--workspace <id>', 'workspace ID (default: the configured one)')
            .addOption(new Option('--type <type>', 'only this type').choices(TYPES))
            .addOption(new Option('--status <status>', 'only this status').choices(STATUSES))
            .option('--category-id <id>', 'only this category; `none` for items without one')
            .option('--due-from <date>', 'due on or after this date, YYYY-MM-DD')
            .option('--due-to <date>', 'due on or before this date, YYYY-MM-DD')
            .addOption(
                new Option('--today', 'active tasks due today (your Notemi timezone)').conflicts([
                    'overdue',
                    'type',
                    'status',
                    'dueFrom',
                    'dueTo',
                ])
            )
            .addOption(
                new Option('--overdue', 'active tasks due before today').conflicts([
                    'type',
                    'status',
                    'dueFrom',
                    'dueTo',
                ])
            )
            .option('--limit <n>', 'page size, 1-100', parsePositiveInt)
            .option('--cursor <cursor>', 'next page from a previous call')
            .addOption(new Option('--all', 'read every page').conflicts('cursor')),
        runtime,
        async (_args, options) => {
            const api = await runtime.api();
            const query: ListQuery = {};
            const workspaceId = await runtime.workspace(options.workspace as string | undefined);
            if (workspaceId) query.workspaceId = workspaceId;
            if (options.type) query.type = options.type as ListQuery['type'];
            if (options.status) query.status = options.status as ListQuery['status'];
            if (options.categoryId) query.categoryId = options.categoryId as string;
            if (options.dueFrom) query.dueFrom = options.dueFrom as string;
            if (options.dueTo) query.dueTo = options.dueTo as string;
            if (options.limit) query.limit = options.limit as number;
            if (options.cursor) query.cursor = options.cursor as string;
            if (options.today || options.overdue) {
                // «Today» is the user's date in their Notemi timezone, not the machine's.
                const { user } = await call(api.GET('/v1/me'));
                query.type = 'task';
                query.status = 'active';
                if (options.today) {
                    query.dueFrom = user.today;
                    query.dueTo = user.today;
                } else {
                    query.dueTo = previousDay(user.today);
                }
            }

            let page = await call(api.GET('/v1/items', { params: { query } }));
            if (options.all) {
                const all: Item[] = [...page.items];
                while (page.nextCursor) {
                    page = await call(
                        api.GET('/v1/items', {
                            params: { query: { ...query, cursor: page.nextCursor } },
                        })
                    );
                    all.push(...page.items);
                }
                page = { items: all, nextCursor: null };
            }
            const result = page;
            runtime.print(result, () => itemsTable(result.items) || 'No items.\n');
            pageHint(runtime, result.nextCursor);
        }
    );

    action(
        items.command('get').description('Show one item').argument('<id>', 'item ID'),
        runtime,
        async ([id]) => {
            const api = await runtime.api();
            const item = await call(api.GET('/v1/items/{id}', { params: { path: { id: id! } } }));
            runtime.print(item, () => itemDetails(item));
        }
    );

    action(
        items
            .command('search')
            .description('Search by words in titles, bodies, links and checklists')
            .argument('<query>', 'words to find')
            .option('--workspace <id>', 'search one workspace (default: all of them)')
            .addOption(new Option('--type <type>', 'only this type').choices(TYPES))
            .addOption(new Option('--status <status>', 'only this status').choices(STATUSES))
            .option('--limit <n>', 'at most N results, 1-50', parsePositiveInt),
        runtime,
        async ([q], options) => {
            const api = await runtime.api();
            // No configured default here: without `workspaceId` the API searches everywhere.
            const result = await call(
                api.GET('/v1/items/search', {
                    params: {
                        query: {
                            q: q!,
                            ...(options.workspace
                                ? { workspaceId: options.workspace as string }
                                : {}),
                            ...(options.type ? { type: options.type as Item['type'] } : {}),
                            ...(options.status ? { status: options.status as Item['status'] } : {}),
                            ...(options.limit ? { limit: options.limit as number } : {}),
                        },
                    },
                })
            );
            runtime.print(result, () => itemsTable(result.items) || 'Nothing found.\n');
        }
    );

    action(
        items
            .command('changes')
            .description(
                'Items of all workspaces changed or deleted since a time. Pass the printed ' +
                    'serverTime as --since next time.'
            )
            .option('--since <time>', 'ISO date-time, the serverTime of the previous call')
            .option('--cursor <cursor>', 'next page of the same poll')
            .option('--limit <n>', 'page size, 1-100', parsePositiveInt)
            .addOption(new Option('--all', 'read every page').conflicts('cursor')),
        runtime,
        async (_args, options) => {
            if (!options.since && !options.cursor) throw usageError('Pass --since or --cursor.');
            const api = await runtime.api();
            const query = {
                ...(options.since ? { since: options.since as string } : {}),
                ...(options.cursor ? { cursor: options.cursor as string } : {}),
                ...(options.limit ? { limit: options.limit as number } : {}),
            };
            let page = await call(api.GET('/v1/items/changes', { params: { query } }));
            if (options.all) {
                const items: Item[] = [...page.items];
                const deletedIds: string[] = [...page.deletedIds];
                while (page.nextCursor) {
                    page = await call(
                        api.GET('/v1/items/changes', {
                            params: {
                                query: {
                                    cursor: page.nextCursor,
                                    ...(options.limit ? { limit: options.limit as number } : {}),
                                },
                            },
                        })
                    );
                    items.push(...page.items);
                    deletedIds.push(...page.deletedIds);
                }
                // The poll is complete only after the last page, so its `serverTime` is the
                // `since` of the next poll.
                page = { items, deletedIds, serverTime: page.serverTime, nextCursor: null };
            }
            const result = page;
            runtime.print(result, () => {
                const parts = [itemsTable(result.items)];
                if (result.deletedIds.length) {
                    parts.push(`Deleted: ${result.deletedIds.join(' ')}\n`);
                }
                parts.push(`serverTime: ${result.serverTime}\n`);
                return parts.join('');
            });
            pageHint(runtime, result.nextCursor);
        }
    );

    action(
        withRepeatOptions(
            items
                .command('create')
                .description('Create a note, task or link')
                .addOption(
                    new Option('--type <type>', 'item type').choices(TYPES).makeOptionMandatory()
                )
                .option('--title <title>', 'title')
                .option('--content <markdown>', 'body in Markdown; `-` reads it from stdin')
                .option('--url <url>', 'link address')
                .option('--workspace <id>', 'workspace ID (default: the configured one)')
                .option('--category-id <id>', 'category ID')
                .option('--priority <p>', '0-3 or none, low, medium, high', parsePriority)
                .option('--due-date <date>', 'due date, YYYY-MM-DD')
                .option('--due-time <time>', 'due time, HH:MM (needs --due-date)')
                .option('--subtask <text>', 'checklist entry; repeat for more', collect)
                .option(
                    '--reminder <minutes>',
                    'remind N minutes before the due time; repeat for more',
                    parseReminder
                )
        ).option(
            '--idempotency-key <key>',
            'repeat-safe key: the same key never creates a second item (default: random per call)'
        ),
        runtime,
        async (_args, options) => {
            const api = await runtime.api();
            const workspaceId = await runtime.workspace(options.workspace as string | undefined);
            const content = await contentOption(runtime, options.content);
            const repeat = repeatRule(options);
            const body: CreateItem = {
                type: options.type as CreateItem['type'],
                ...(workspaceId ? { workspaceId } : {}),
                ...(options.title !== undefined ? { title: options.title as string } : {}),
                ...(content !== undefined ? { content } : {}),
                ...(options.url !== undefined ? { url: options.url as string } : {}),
                ...(options.categoryId ? { categoryId: options.categoryId as string } : {}),
                ...(options.priority !== undefined
                    ? { priority: options.priority as CreateItem['priority'] }
                    : {}),
                ...(options.dueDate ? { dueDate: options.dueDate as string } : {}),
                ...(options.dueTime ? { dueTime: options.dueTime as string } : {}),
                ...(options.subtask
                    ? { subtasks: (options.subtask as string[]).map(text => ({ text })) }
                    : {}),
                ...(options.reminder ? { reminders: reminders(options.reminder) } : {}),
                ...(repeat ? { repeat } : {}),
            };
            const item = await call(
                api.POST('/v1/items', {
                    params: {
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
        withRepeatOptions(
            items
                .command('update')
                .description('Change only the given fields of an item')
                .argument('<id>', 'item ID')
                .option('--title <title>', 'new title')
                .option('--no-title', 'remove the title')
                .option('--content <markdown>', 'new body in Markdown; `-` reads it from stdin')
                .option('--url <url>', 'new link address')
                .option('--no-url', 'remove the link address')
                .addOption(new Option('--status <status>', 'new status').choices(STATUSES))
                .option('--category-id <id>', 'move to this category')
                .option('--no-category-id', 'remove the category')
                .option('--priority <p>', '0-3 or none, low, medium, high', parsePriority)
                .option('--due-date <date>', 'new due date, YYYY-MM-DD')
                .option('--no-due-date', 'remove the due date')
                .option('--due-time <time>', 'new due time, HH:MM')
                .option('--no-due-time', 'remove the due time')
                .option(
                    '--reminder <minutes>',
                    'replace reminders: N minutes before the due time; repeat for more',
                    parseReminder
                )
                .option('--no-reminders', 'remove all reminders')
        )
            .option('--no-repeat', 'stop repeating')
            .option(
                '--if-version <n>',
                'apply only if the item is still at this version (else exit code 2)',
                parsePositiveInt
            ),
        runtime,
        async ([id], options) => {
            const api = await runtime.api();
            const content = await contentOption(runtime, options.content);
            const nullable = (value: unknown) => (value === false ? null : (value as string));
            const body: UpdateItem = {};
            if (options.title !== undefined) body.title = nullable(options.title);
            if (content !== undefined) body.content = content;
            if (options.url !== undefined) body.url = nullable(options.url);
            if (options.status) body.status = options.status as UpdateItem['status'];
            if (options.categoryId !== undefined) body.categoryId = nullable(options.categoryId);
            if (options.priority !== undefined) {
                body.priority = options.priority as UpdateItem['priority'];
            }
            if (options.dueDate !== undefined) body.dueDate = nullable(options.dueDate);
            if (options.dueTime !== undefined) body.dueTime = nullable(options.dueTime);
            if (options.reminder) body.reminders = reminders(options.reminder);
            if (options.reminders === false) body.reminders = [];
            if (options.repeat === false) body.repeat = null;
            else {
                const repeat = repeatRule(options);
                if (repeat) body.repeat = repeat;
            }
            if (options.ifVersion !== undefined) body.version = options.ifVersion as number;
            if (Object.keys(body).filter(key => key !== 'version').length === 0) {
                throw usageError('Nothing to change: pass at least one field option.');
            }
            const item = await call(
                api.PATCH('/v1/items/{id}', { params: { path: { id: id! } }, body })
            );
            runtime.print(item, () => itemDetails(item));
        }
    );

    action(
        items
            .command('delete')
            .description('Move an item to the Trash (it can be restored in the app)')
            .argument('<id>', 'item ID'),
        runtime,
        async ([id]) => {
            const api = await runtime.api();
            await call(api.DELETE('/v1/items/{id}', { params: { path: { id: id! } } }));
            runtime.done(`Moved ${id} to the Trash.`);
        }
    );

    const toggles = [
        ['pin', 'PUT', '/v1/items/{id}/pin', 'Pin an item', 'Pinned'],
        ['unpin', 'DELETE', '/v1/items/{id}/pin', 'Unpin an item', 'Unpinned'],
        ['hide', 'PUT', '/v1/items/{id}/feed-hide', 'Hide an item from the Feed', 'Hid'],
        ['unhide', 'DELETE', '/v1/items/{id}/feed-hide', 'Return an item to the Feed', 'Returned'],
    ] as const;
    for (const [name, method, path, description, verb] of toggles) {
        action(
            items.command(name).description(description).argument('<id>', 'item ID'),
            runtime,
            async ([id]) => {
                const api = await runtime.api();
                const init = { params: { path: { id: id! } } };
                await call(method === 'PUT' ? api.PUT(path, init) : api.DELETE(path, init));
                runtime.done(`${verb} ${id}.`);
            }
        );
    }

    action(items.command('pins').description('List pinned items'), runtime, async () => {
        const result = await call((await runtime.api()).GET('/v1/pins'));
        runtime.print(
            result,
            () =>
                table(
                    ['ITEM ID', 'PINNED AT'],
                    result.pins.map(pin => [pin.itemId, pin.pinnedAt])
                ) || 'No pinned items.\n'
        );
    });

    action(
        items.command('hidden').description('List items hidden from the Feed'),
        runtime,
        async () => {
            const result = await call((await runtime.api()).GET('/v1/feed-hidden'));
            runtime.print(
                result,
                () =>
                    table(
                        ['ITEM ID', 'HIDDEN AT'],
                        result.items.map(item => [item.itemId, item.feedHiddenAt])
                    ) || 'No hidden items.\n'
            );
        }
    );
}
