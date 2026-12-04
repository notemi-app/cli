import { run } from './cli.js';
import { processContext } from './context.js';

// `notemi items list | head` closes the pipe early; that is the reader's choice, not a failure.
for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', error => {
        if ((error as NodeJS.ErrnoException).code === 'EPIPE') process.exit(process.exitCode ?? 0);
        throw error;
    });
}

process.exitCode = await run(process.argv.slice(2), processContext());
