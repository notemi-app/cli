import { homedir } from 'node:os';
import { configPath } from './config.js';

/**
 * Everything a command touches outside its own code. `index.ts` wires the real process; tests
 * pass fakes, so commands run without a network, a terminal or the user's config.
 */
export interface Context {
    env: NodeJS.ProcessEnv;
    stdout: (text: string) => void;
    stderr: (text: string) => void;
    stdinIsTTY: boolean;
    readStdin: () => Promise<string>;
    promptHidden: (question: string) => Promise<string>;
    fetch: (input: Request, init?: RequestInit) => Promise<Response>;
    configPath: string;
}

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
}

/** Reads a line from the terminal without echoing it, so a token stays out of the scrollback. */
function promptHidden(question: string): Promise<string> {
    const { stdin, stderr } = process;
    return new Promise((resolve, reject) => {
        stderr.write(question);
        let value = '';
        stdin.setRawMode(true);
        stdin.resume();
        stdin.setEncoding('utf8');
        const done = (error?: Error) => {
            stdin.setRawMode(false);
            stdin.pause();
            stdin.off('data', onData);
            stderr.write('\n');
            if (error) reject(error);
            else resolve(value);
        };
        const onData = (chunk: string) => {
            for (const char of chunk) {
                if (char === '\r' || char === '\n' || char === '\u0004') return done();
                if (char === '\u0003') return done(new Error('Cancelled'));
                if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
                else value += char;
            }
        };
        stdin.on('data', onData);
    });
}

export function processContext(): Context {
    return {
        env: process.env,
        stdout: text => process.stdout.write(text),
        stderr: text => process.stderr.write(text),
        stdinIsTTY: Boolean(process.stdin.isTTY),
        readStdin: () => readAll(process.stdin),
        promptHidden,
        fetch: (input, init) => fetch(input, init),
        configPath: configPath(process.env, process.platform, homedir()),
    };
}
