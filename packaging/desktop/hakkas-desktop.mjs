// SPDX-License-Identifier: GPL-2.0-only
// Hakkas Desktop (packaging/README.md): starts the Colibri emulator and hakkas, connects them,
// opens the browser, and stops both. Run by the Node.js that is in the package. The first start
// makes the user's configuration, asks for a user, and puts the thermostat example in place.
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const USAGE = `usage: hakkas-desktop [options] [<environment>]

Starts hakkas with the Colibri emulator, and opens the editor and the emulator's page.
<environment> is the emulated controller, one of the emulator's library (default: the last one).

  --port <n>      the editor's port; the next one is used too (default 8080, or the next free)
  --no-browser    do not open the browser
  --info          log more
  --help, -h      print this help
`;
const FIRST = 'thermostat';     // the example the first start runs

// ---- Where things are --------------------------------------------------------------------------

// The package's files, from this one's place: <prefix>/lib/hakkas-desktop/hakkas-desktop.mjs.
export function installed(here = path.dirname(fileURLToPath(import.meta.url))) {
    const prefix = path.resolve(here, '..', '..');
    return {
        hakkas: path.join(prefix, 'bin', 'hakkas'),
        web: path.join(prefix, 'share', 'hakkas', 'web'),
        emulator: path.join(here, 'emulators', 'colibri', 'dist', 'main.js'),
        examples: path.join(here, 'examples'),
    };
}

// The user's files. The emulator's library is its own default, so both ways of starting it share it.
export function userDirs(env = process.env, home = os.homedir()) {
    const data = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
    return {
        conf: path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'hakkas-desktop'),
        data: path.join(data, 'hakkas-desktop'),
        library: path.join(data, 'colibri-emulator'),
    };
}

// ---- The first start ---------------------------------------------------------------------------

// The computer's time zone as a POSIX TZ string (05 §1.1): the last line of its zone file.
export function timeZone(file = '/etc/localtime') {
    try {
        const lines = readFileSync(file, 'latin1').split('\n');
        const tz = lines[lines.length - 2] ?? '';
        return /^[\x21-\x7e]+$/.test(tz) ? tz : 'UTC0';
    } catch {
        return 'UTC0';
    }
}

const json = value => JSON.stringify(value, null, 2) + '\n';

// Makes what is missing; true if this is the first start. Nothing that is there is changed.
export function prepare(dirs, examples, tz = timeZone()) {
    const config = path.join(dirs.conf, 'hakkas.json');
    const first = !existsSync(config);
    const environments = path.join(dirs.library, 'environments');
    mkdirSync(dirs.conf, {recursive: true, mode: 0o700});
    mkdirSync(environments, {recursive: true});
    if (!first)
        return false;
    for (const name of readdirSync(examples, {recursive: true}).filter(f => !f.endsWith('.process.json') && f.endsWith('.json'))) {
        const to = path.join(environments, path.basename(name));
        if (!existsSync(to))
            copyFileSync(path.join(examples, name), to);
    }
    if (!existsSync(path.join(dirs.data, 'graphs')))
        for (const p of JSON.parse(readFileSync(path.join(examples, 'thermostat', 'Thermostat.process.json'), 'utf8')).processes)
            for (const [dir, content] of [['graphs', p.graph], ['bindings', p.bindings]]) {
                mkdirSync(path.join(dirs.data, dir), {recursive: true});
                writeFileSync(path.join(dirs.data, dir, p.graph.id + '.json'), json(content));
            }
    // Last, and whole or not at all: it is what says that the first start is done. Only this
    // computer reaches hakkas, unless the user changes `host`.
    writeFileSync(config + '.new', json({
        label: 'Hakkas Desktop', host: '127.0.0.1', time_zone: tz,
        environment: {socket: 'environment.sock', pictures: path.join(dirs.data, 'pictures')},
    }), {mode: 0o600});
    renameSync(config + '.new', config);
    return true;
}

// A user to log in with: there is none in the package (02 §2.2). False if none was made.
async function ensureUser(files, conf) {
    const list = () => spawnSync(files.hakkas, ['--confdir', conf, 'user', 'list'], {encoding: 'utf8'});
    if ((list().stdout ?? '').trim() !== '')
        return true;
    if (!process.stdin.isTTY) {
        console.error(`No users yet: run  hakkas --confdir "${conf}" user add <name> --role admin`);
        return false;
    }
    console.log('Welcome to Hakkas Desktop. Choose the name and password you will log in with.');
    const ask = readline.createInterface({input: process.stdin, output: process.stdout});
    const name = (await ask.question('User name [admin]: ')).trim() || 'admin';
    ask.close();
    return spawnSync(files.hakkas, ['--confdir', conf, 'user', 'add', name, '--role', 'admin'], {stdio: 'inherit'}).status === 0;
}

// ---- Ports and the browser ---------------------------------------------------------------------

const isFree = (port, host) => new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({port, host, exclusive: true}, () => server.close(() => resolve(true)));
});

// The first port from `from` where `count` in a row are free.
export async function freePort(from, count, host = '127.0.0.1') {
    for (let port = from; port < from + 200; port += count) {
        const free = await Promise.all(Array.from({length: count}, (_, i) => isFree(port + i, host)));
        if (free.every(Boolean))
            return port;
    }
    throw new Error(`no free port from ${from}`);
}

const answers = async url => {
    try {
        // By its address: a computer need not know the name `localhost`.
        return (await fetch(url.replace('localhost', '127.0.0.1'), {signal: AbortSignal.timeout(2000)})).ok;
    } catch {
        return false;
    }
};

function openBrowser(url) {
    const [command, ...args] = process.platform === 'darwin' ? ['open', url]
        : process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url] : ['xdg-open', url];
    spawn(command, args, {detached: true, stdio: 'ignore'}).on('error', () => {}).unref();
}

// ---- Running -----------------------------------------------------------------------------------

// The one that is running already, if any: {pid, editor, emulator}.
async function running(file) {
    try {
        const r = JSON.parse(readFileSync(file, 'utf8'));
        process.kill(r.pid, 0);
        return await answers(r.editor) ? r : undefined;
    } catch {
        return undefined;
    }
}

const ended = child => child.exitCode !== null || child.signalCode !== null;

async function stop(child) {
    if (child === undefined || ended(child))
        return;
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    const kill = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exit;
    clearTimeout(kill);
}

export async function main(argv) {
    let args;
    try {
        args = parseArgs({args: argv, allowPositionals: true, options: {
            'port': {type: 'string'}, 'no-browser': {type: 'boolean'}, 'info': {type: 'boolean'}, 'help': {type: 'boolean', short: 'h'},
        }});
        if (args.positionals.length > 1 || !/^([1-9]\d{0,4})?$/.test(args.values.port ?? ''))
            throw new Error('wrong arguments');
    } catch (e) {
        console.error(`hakkas-desktop: ${e.message}\n${USAGE}`);
        return 2;
    }
    if (args.values.help) {
        console.log(USAGE);
        return 0;
    }
    const open = url => args.values['no-browser'] || openBrowser(url);
    const files = installed(), dirs = userDirs(), state = path.join(dirs.conf, 'running.json');

    const other = await running(state);
    if (other !== undefined) {
        console.log(`Hakkas Desktop is running already: ${other.editor}`);
        open(other.editor);
        return 0;
    }

    const first = prepare(dirs, files.examples);
    if (!await ensureUser(files, dirs.conf))
        return 1;

    const config = JSON.parse(readFileSync(path.join(dirs.conf, 'hakkas.json'), 'utf8'));
    const host = config.host ?? '0.0.0.0', wanted = args.values.port ?? config.port;
    const port = wanted !== undefined ? Number(wanted) : await freePort(8080, 2, host);
    const editor = `http://localhost:${port}/`;
    const level = args.values.info ? 'info' : 'warn';

    const stopping = new AbortController();
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
        process.on(signal, () => stopping.abort());
    // In sessions of their own: Ctrl-C and a closed terminal reach this program only, which stops
    // them in order.
    const start = (command, argv) => spawn(command, argv, {detached: process.platform !== 'win32', stdio: ['ignore', 'inherit', 'inherit']});
    const children = [];
    let failed = false;
    try {
        // Without an environment in the configuration, hakkas runs alone.
        let page;
        if (config.environment?.socket !== undefined) {
            const http = await freePort(8090, 1);
            page = `http://localhost:${http}/`;
            const environment = args.positionals[0] ?? (first ? FIRST : undefined);
            children.push(start(process.execPath, [files.emulator, '--log-level', level, '--library', dirs.library,
                '--socket', path.resolve(dirs.conf, config.environment.socket), '--http', String(http),
                ...(config.environment.pictures !== undefined ? ['--pictures', config.environment.pictures] : []),
                ...(environment !== undefined ? [environment] : [])]));
            while (!await answers(page) && !ended(children[0]) && !stopping.signal.aborted)
                await new Promise(resolve => setTimeout(resolve, 100));
        }
        if (!children.some(ended) && !stopping.signal.aborted)
            children.push(start(files.hakkas, ['--' + level, '--confdir', dirs.conf, '--basedir', dirs.data,
                'run', '--webdir', files.web, '--port', String(port)]));
        while (!await answers(editor) && !children.some(ended) && !stopping.signal.aborted)
            await new Promise(resolve => setTimeout(resolve, 100));
        if (!children.some(ended) && !stopping.signal.aborted) {
            writeFileSync(state, json({pid: process.pid, editor, emulator: page}));
            console.log(`\nThe editor:       ${editor}` + (page !== undefined ? `\nThe emulator:     ${page}` : '')
                + `\nYour processes:   ${dirs.data}\n\nPress Ctrl+C, or close this window, to stop.\n`);
            if (page !== undefined)
                open(page);
            open(editor);           // last, so that it is in front
            await Promise.race([...children.map(c => once(c, 'exit')),
                once(stopping.signal, 'abort')]);
        }
        failed = !stopping.signal.aborted;
        if (failed)
            console.error('hakkas-desktop: a part of it stopped (its message is above); stopping the rest');
    } finally {
        for (const child of children.reverse())       // hakkas before its environment
            await stop(child);
        rmSync(state, {force: true});
    }
    return failed ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
    process.exitCode = await main(process.argv.slice(2));
