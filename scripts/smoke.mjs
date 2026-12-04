// Smoke run of the built CLI against a live API: the chain a script would use, end to end.
// Creates and deletes one task, so it needs an explicit NOTEMI_API_URL (a local stand) and a
// personal token with write access in NOTEMI_SMOKE_TOKEN. Run `pnpm build` first.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const apiUrl = process.env.NOTEMI_API_URL;
const token = process.env.NOTEMI_SMOKE_TOKEN;
if (!apiUrl || !token) {
    console.error('Set NOTEMI_API_URL (e.g. http://localhost:3010) and NOTEMI_SMOKE_TOKEN.');
    process.exit(2);
}

const bin = new URL('../dist/index.js', import.meta.url).pathname;
const configHome = mkdtempSync(join(tmpdir(), 'notemi-smoke-'));
const env = { ...process.env, NOTEMI_API_URL: apiUrl, XDG_CONFIG_HOME: configHome };
delete env.NOTEMI_TOKEN;

function notemi(args, { input, expect = 0 } = {}) {
    const result = spawnSync(process.execPath, [bin, ...args], { env, input, encoding: 'utf8' });
    if (result.status !== expect) {
        throw new Error(
            `notemi ${args.join(' ')} exited ${result.status}, expected ${expect}\n${result.stderr}`
        );
    }
    return result.stdout ? JSON.parse(result.stdout) : null;
}

function check(condition, message) {
    if (!condition) throw new Error(message);
    console.error(`ok  ${message}`);
}

let id;
try {
    notemi(['auth', 'token', '--json'], { input: `${token}\n` });
    check(notemi(['me', '--json']).token.scope === 'write', 'auth token saved a write token');

    const body = `# Smoke\n\nfrom stdin ${Date.now()}\n`;
    const created = notemi(
        ['items', 'create', '--type', 'task', '--title', 'CLI smoke', '--content', '-', '--json'],
        { input: body }
    );
    id = created.id;
    check(created.content === body, 'items create --content - kept the body');

    const list = notemi(['items', 'list', '--type', 'task', '--all', '--json']);
    check(
        list.items.some(item => item.id === id),
        'items list shows the new task'
    );

    const updated = notemi(['items', 'update', id, '--title', 'CLI smoke, renamed', '--json']);
    check(updated.title === 'CLI smoke, renamed', 'items update changed the title');

    const withSubtask = notemi(['subtasks', 'add', id, 'First step', '--json']);
    check(withSubtask.subtasks.length === 1, 'subtasks add added one entry');

    check(notemi(['items', 'delete', id, '--json']).ok === true, 'items delete');
    id = undefined;
    notemi(['items', 'get', created.id, '--json'], { expect: 4 });
    check(true, 'the deleted task is gone (exit 4)');
} catch (error) {
    console.error(`FAIL ${error.message}`);
    if (id) spawnSync(process.execPath, [bin, 'items', 'delete', id], { env });
    process.exitCode = 1;
} finally {
    rmSync(configHome, { recursive: true, force: true });
}
