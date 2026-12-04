import pkg from '../package.json' with { type: 'json' };

export const VERSION: string = pkg.version;

export const CLIENT_HEADER = 'X-Notemi-Client';

/**
 * Build number sent in `X-Notemi-Client: cli/<build>`: `major·10000 + minor·100 + patch`
 * (0.1.0 → 100). The Notemi API compares it with its minimum supported CLI build and answers
 * `426` to builds that are too old, so the formula must stay monotonic: minor and patch above
 * 99 would collapse different versions into one number.
 */
export function buildNumberFromVersion(version: string): number {
    const parts = version.split('.');
    if (parts.length !== 3 || parts.some(part => !/^\d+$/.test(part))) {
        throw new Error(`version "${version}" is not a plain major.minor.patch`);
    }
    const [major, minor, patch] = parts.map(Number) as [number, number, number];
    if (minor > 99 || patch > 99) {
        throw new Error(`version "${version}": minor and patch must be below 100`);
    }
    const build = major * 10000 + minor * 100 + patch;
    if (build < 1) throw new Error(`version "${version}" gives build number 0`);
    return build;
}

export const CLIENT_BUILD = buildNumberFromVersion(VERSION);
