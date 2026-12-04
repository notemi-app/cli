import { Command, CommanderError } from 'commander';
import { registerAccount } from './commands/account.js';
import { registerItems } from './commands/items.js';
import { registerLists } from './commands/lists.js';
import type { Context } from './context.js';
import { CliError, EXIT, formatError, formatErrorJson, usageError } from './errors.js';
import { Runtime } from './runtime.js';
import { VERSION } from './version.js';

export function buildProgram(runtime: Runtime, jsonErrors: boolean): Command {
    const { ctx } = runtime;
    const program = new Command('notemi');
    // Output and exit handling first: commander copies them into subcommands on creation.
    program
        .exitOverride()
        .configureOutput({
            writeOut: ctx.stdout,
            writeErr: ctx.stderr,
            outputError: (text, write) =>
                write(
                    jsonErrors
                        ? formatErrorJson(usageError(text.replace(/^error: /, '').trim()))
                        : text
                ),
        })
        // In `--json` mode stderr must stay a single JSON document.
        .showHelpAfterError(jsonErrors ? false : '(add --help for usage)')
        .description('Notemi from the terminal: notes, tasks and links over the public API.')
        .version(VERSION, '-v, --version', 'print the CLI version')
        .helpOption('-h, --help', 'show help')
        .addHelpText(
            'after',
            '\nToken: NOTEMI_TOKEN or `notemi auth token`. API: NOTEMI_API_URL (default https://api.notemi.app).\n' +
                'Exit codes: 0 ok, 1 error, 2 invalid call or data, 3 auth, 4 not found, 5 rate limited, 6 CLI too old.\n'
        );

    registerAccount(program, runtime);
    registerItems(program, runtime);
    registerLists(program, runtime);
    return program;
}

/** Runs one invocation and returns the exit code instead of exiting, so tests can call it. */
export async function run(argv: string[], ctx: Context): Promise<number> {
    const runtime = new Runtime(ctx);
    const jsonErrors = argv.includes('--json');
    const program = buildProgram(runtime, jsonErrors);
    try {
        await program.parseAsync(argv, { from: 'user' });
        return EXIT.ok;
    } catch (error) {
        if (error instanceof CommanderError) {
            // Help and version end through the same path with exit code 0; everything else
            // commander rejects is an invalid call. It has already printed the reason.
            return error.exitCode === 0 ? EXIT.ok : EXIT.usage;
        }
        const failure =
            error instanceof CliError
                ? error
                : new CliError(
                      error instanceof Error ? error.message : String(error),
                      EXIT.error,
                      'UNEXPECTED'
                  );
        ctx.stderr(jsonErrors || runtime.json ? formatErrorJson(failure) : formatError(failure));
        return failure.exitCode;
    }
}
