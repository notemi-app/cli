/** Exit codes are part of the public contract: scripts branch on them. */
export const EXIT = {
    ok: 0,
    error: 1,
    usage: 2,
    auth: 3,
    notFound: 4,
    rateLimited: 5,
    upgradeRequired: 6,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export interface ValidationIssue {
    path: (string | number)[];
    message: string;
}

export class CliError extends Error {
    constructor(
        message: string,
        readonly exitCode: ExitCode,
        readonly code: string,
        readonly details: {
            status?: number;
            issues?: ValidationIssue[];
            retryAfter?: number;
            hint?: string;
        } = {}
    ) {
        super(message);
    }
}

export const UPGRADE_COMMAND = 'npm install -g @notemi/cli@latest';

export const TOKEN_HINT =
    'Create a personal API token in Notemi (Settings → Integrations → API tokens), then run ' +
    '`notemi auth token` or set NOTEMI_TOKEN.';

/**
 * The API's `message` is written in Russian for integration developers, so the CLI prints its
 * own English text, chosen by the machine-readable `code`.
 */
const CODE_MESSAGES: Record<string, string> = {
    API_TOKEN_INVALID: 'The API token is missing, unknown, revoked or expired.',
    API_TOKEN_SCOPE: 'This token is read-only. Changes need a token with write access.',
    ACCOUNT_BLOCKED: 'The Notemi account is blocked.',
    FORBIDDEN: 'Access is denied for this account.',
    SHARED_READ_ONLY:
        'This task is shared with other people, so the API can only read it. Nothing was applied: change it in the Notemi app.',
    PLAN_REQUIRED: 'This needs a Notemi Pro subscription.',
    NOT_FOUND: 'Not found: it does not exist, belongs to someone else or was deleted.',
    VALIDATION_FAILED: 'The request did not pass validation.',
    VERSION_CONFLICT:
        'The item has changed since that version. Nothing was applied: read the item again and retry.',
    CONFLICT: 'The state changed during the request. Nothing was applied.',
    CURSOR_EXPIRED:
        'The --since time is older than the change history keeps (90 days). Do a full sync with `notemi items list --all`.',
    RATE_LIMITED: 'Too many requests for this token.',
    CLIENT_UPGRADE_REQUIRED: 'This version of the Notemi CLI is no longer supported.',
};

function statusMessage(status: number): string {
    if (status === 400) return 'The request was rejected as invalid.';
    if (status === 401) return 'Not authorized.';
    if (status === 403) return 'Access denied.';
    if (status === 404) return 'Not found.';
    if (status === 409) return 'The request conflicts with the current state.';
    if (status === 410) return 'The requested data is no longer available.';
    if (status === 426) return CODE_MESSAGES.CLIENT_UPGRADE_REQUIRED!;
    if (status === 429) return CODE_MESSAGES.RATE_LIMITED!;
    if (status >= 500) return `The Notemi API failed (HTTP ${status}). Try again later.`;
    return `Unexpected response from the Notemi API (HTTP ${status}).`;
}

export function exitCodeForStatus(status: number): ExitCode {
    if (status === 400 || status === 409) return EXIT.usage;
    if (status === 401 || status === 403) return EXIT.auth;
    if (status === 404 || status === 410) return EXIT.notFound;
    if (status === 429) return EXIT.rateLimited;
    if (status === 426) return EXIT.upgradeRequired;
    return EXIT.error;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

/** An API error response (`{ statusCode, code, message, issues? }`) as a CLI error. */
export function apiError(status: number, body: unknown, headers: Headers): CliError {
    const code = isRecord(body) && typeof body.code === 'string' ? body.code : `HTTP_${status}`;
    const issues =
        isRecord(body) && Array.isArray(body.issues)
            ? (body.issues as ValidationIssue[])
            : undefined;
    const retryHeader = headers.get('Retry-After');
    const retryAfter =
        retryHeader !== null && /^\d+$/.test(retryHeader.trim()) ? Number(retryHeader) : undefined;

    let hint: string | undefined;
    if (status === 426 || code === 'CLIENT_UPGRADE_REQUIRED') hint = `Update: ${UPGRADE_COMMAND}`;
    else if (code === 'API_TOKEN_INVALID' || status === 401) hint = TOKEN_HINT;
    else if (status === 429 && retryAfter !== undefined) hint = `Retry in ${retryAfter} s.`;

    return new CliError(
        CODE_MESSAGES[code] ?? statusMessage(status),
        exitCodeForStatus(status),
        code,
        {
            status,
            ...(issues ? { issues } : {}),
            ...(retryAfter !== undefined ? { retryAfter } : {}),
            ...(hint ? { hint } : {}),
        }
    );
}

export function usageError(message: string): CliError {
    return new CliError(message, EXIT.usage, 'USAGE');
}

/** Human form for stderr: text, code, then one line per invalid field and a hint. */
export function formatError(error: CliError): string {
    const lines = [`Error: ${error.message} [${error.code}]`];
    for (const issue of error.details.issues ?? []) {
        const field = issue.path.length ? issue.path.join('.') : '(request)';
        lines.push(`  - ${field}: ${issue.message}`);
    }
    if (error.details.hint) lines.push(error.details.hint);
    return lines.join('\n') + '\n';
}

/** Machine form for stderr in `--json` mode. */
export function formatErrorJson(error: CliError): string {
    const { status, issues, retryAfter } = error.details;
    return (
        JSON.stringify({
            code: error.code,
            message: error.message,
            ...(status !== undefined ? { status } : {}),
            ...(issues ? { issues } : {}),
            ...(retryAfter !== undefined ? { retryAfter } : {}),
            ...(error.details.hint ? { hint: error.details.hint } : {}),
        }) + '\n'
    );
}
