import createClient, { type Client } from 'openapi-fetch';
import type { paths } from './generated/v1.js';
import { apiError, CliError, EXIT } from './errors.js';
import { CLIENT_BUILD, CLIENT_HEADER, VERSION } from './version.js';

export type Api = Client<paths>;

export const DEFAULT_API_URL = 'https://api.notemi.app';

export function apiBaseUrl(env: NodeJS.ProcessEnv): string {
    return (env.NOTEMI_API_URL?.trim() || DEFAULT_API_URL).replace(/\/+$/, '');
}

type FetchFn = (input: Request, init?: RequestInit) => Promise<Response>;

/**
 * One retry after a network failure (the request may or may not have reached the server), and
 * only where repeating is harmless: reads and creations carrying an `Idempotency-Key`, which the
 * API deduplicates. A `PATCH`, `PUT` or `DELETE` is not repeated — the script decides.
 *
 * The retry lives in the `fetch` option, not in an `onError` middleware: the body of a request
 * that was already sent cannot be read again, so the copy is cloned before the first attempt.
 */
export function retryingFetch(base: FetchFn): FetchFn {
    return async (input, init) => {
        const safe = input.method === 'GET' || input.headers.has('Idempotency-Key');
        const spare = safe ? input.clone() : null;
        try {
            return await base(input, init);
        } catch (error) {
            if (!spare) throw error;
            return base(spare, init);
        }
    };
}

export function createApi(options: { baseUrl: string; token: string; fetch: FetchFn }): Api {
    const client = createClient<paths>({
        baseUrl: options.baseUrl,
        fetch: retryingFetch(options.fetch),
    });
    client.use({
        onRequest({ request }) {
            request.headers.set('Authorization', `Bearer ${options.token}`);
            request.headers.set(CLIENT_HEADER, `cli/${CLIENT_BUILD}`);
            request.headers.set('User-Agent', `notemi-cli/${VERSION}`);
            return request;
        },
    });
    return client;
}

interface ApiResult<T> {
    data?: T;
    error?: unknown;
    response: Response;
}

/**
 * Unwraps an `openapi-fetch` result: the success body, or a `CliError` carrying the exit code.
 * A network failure surfaces as a thrown `TypeError` and becomes exit code 1.
 */
export async function call<T>(request: Promise<ApiResult<T>>): Promise<T> {
    let result: ApiResult<T>;
    try {
        result = await request;
    } catch (error) {
        const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
        const detail = cause instanceof Error ? cause.message : String(cause);
        throw new CliError(
            `Could not reach the Notemi API: ${detail}`,
            EXIT.error,
            'NETWORK_ERROR'
        );
    }
    if (!result.response.ok) {
        throw apiError(result.response.status, result.error, result.response.headers);
    }
    return result.data as T;
}
