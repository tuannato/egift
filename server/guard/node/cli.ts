/*
 * The one file a host runs (`guard.mjs`, made by `scripts/guard-bundle.mjs`): with no word after it, the guard's
 * service (`main.ts`); with one, the command of that name. Anything else is told how it is used, and ends with 2.
 */
import { a10Main } from './a10';
import { backupMain } from './backup';
import { serveMain } from './main';
import { opsMain } from './ops';

/** The commands after the file's name, by their first word. A new command is one more entry here. */
const COMMANDS: Readonly<Record<string, (args: readonly string[]) => Promise<number>>> = {
    a10: args => a10Main(process.env, args),
    backup: args => backupMain(process.env.GUARD_DB, args),
    ops: args => opsMain(process.env, args),
};

const USAGE = 'usage: guard | guard backup <file> | guard ops soon <from> <to> | clears | salt-check | dump <dir> | guard a10 [--quick]\n';

async function main(args: readonly string[]): Promise<void> {
    const [first, ...rest] = args;
    if (first === undefined) {
        // The service keeps the process alive until it is told to stop; it ends here only when it could not start.
        const code = await serveMain(process.env);
        if (code !== 0) process.exit(code);
        return;
    }
    const command = Object.hasOwn(COMMANDS, first) ? COMMANDS[first] : undefined;
    if (command === undefined) {
        process.stderr.write(USAGE);
        process.exit(2);
    }
    process.exitCode = await command(rest);
}

void main(process.argv.slice(2)).catch(() => {
    process.stderr.write('guard: failed\n');
    process.exit(1);
});
