import type { components } from './generated/v1.js';

export type Item = components['schemas']['Item'];

/** Plain-text table: columns padded to the widest cell, the last column left free. */
export function table(headers: string[], rows: string[][]): string {
    if (rows.length === 0) return '';
    const widths = headers.map((header, index) =>
        Math.max(header.length, ...rows.map(row => (row[index] ?? '').length))
    );
    const line = (cells: string[]) =>
        cells
            .map((cell, index) => (index === cells.length - 1 ? cell : cell.padEnd(widths[index]!)))
            .join('  ')
            .trimEnd();
    return [line(headers), ...rows.map(line)].join('\n') + '\n';
}

function truncate(text: string, max: number): string {
    return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

/** What a person would call the item: its title, else the first line of the body, else the URL. */
export function itemLabel(item: Item): string {
    const firstLine = item.content
        ?.split('\n')
        .find(line => line.trim())
        ?.trim();
    return truncate(item.title || firstLine || item.url || '(untitled)', 70);
}

function due(item: Item): string {
    if (!item.dueDate) return '';
    return item.dueTime ? `${item.dueDate} ${item.dueTime}` : item.dueDate;
}

export function itemsTable(items: Item[]): string {
    return table(
        ['ID', 'TYPE', 'STATUS', 'DUE', 'TITLE'],
        items.map(item => [item.id, item.type, item.status, due(item), itemLabel(item)])
    );
}

const PRIORITY = ['none', 'low', 'medium', 'high'];

export function itemDetails(item: Item): string {
    const lines: string[] = [itemLabel(item), ''];
    const field = (name: string, value: string | null | undefined) => {
        if (value) lines.push(`${(name + ':').padEnd(11)} ${value}`);
    };
    field('ID', item.id);
    field('Type', item.type);
    field('Status', item.status);
    field('Workspace', item.workspaceId);
    field('Category', item.categoryId);
    if (item.priority) field('Priority', PRIORITY[item.priority]);
    field('Due', due(item));
    if (item.repeat && item.repeat.freq !== 'none') {
        const { freq, interval, byday, until } = item.repeat;
        const days = byday?.length ? ` on ${byday.join(',')}` : '';
        const end = until ? ` until ${until}` : '';
        field('Repeat', `every ${interval} ${freq}${days}${end}`);
    }
    if (item.reminders?.length) {
        field('Reminders', item.reminders.map(r => `${r.offsetMinutes} min before`).join(', '));
    }
    field('URL', item.url);
    // A shared task is read-only through the API: say so before the user tries to change it.
    if (item.shared) field('Shared', 'yes (read-only here, change it in the app)');
    field('Version', String(item.version));
    field('Updated', item.updatedAt);
    if (item.subtasks?.length) {
        lines.push('', 'Checklist:');
        for (const subtask of item.subtasks) {
            lines.push(`  [${subtask.done ? 'x' : ' '}] ${subtask.text}  (${subtask.id})`);
        }
    }
    if (item.content) lines.push('', item.content);
    return lines.join('\n') + '\n';
}
