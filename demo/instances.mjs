// SPDX-License-Identifier: GPL-2.0-only
// The live demo's instances (demo/README.md): their files, their sandboxes, and when they start,
// stop, reset and end.
import {spawn, spawnSync} from 'node:child_process';
import {createHmac, randomBytes} from 'node:crypto';
import {
    existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOUR = 3600_000, DAY = 24 * HOUR;
export const SHARED = 'shared';
export const LOGIN = {user: 'demo', password: 'hakkas-demo'};       // on the page: not a secret
export const ENVIRONMENT = 'live-demo';

export class Refused extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

const json = v => JSON.stringify(v, null, 2) + '\n';
const readJson = f => JSON.parse(readFileSync(f, 'utf8'));

// The bytes under a directory, each file at least a disk block.
function size(dir) {
    let n = 0;
    for (const e of readdirSync(dir, {withFileTypes: true})) {
        const f = path.join(dir, e.name);
        try {
            n += e.isDirectory() ? 4096 + size(f) : Math.max(4096, lstatSync(f).size);
        } catch {
            // Gone meanwhile.
        }
    }
    return n;
}

// Limits on memory, CPU and processes for each instance, by a control group of its own below the
// service's (its unit has Delegate=yes). None where that is not possible.
class Groups {
    constructor(limits, log) {
        this.limits = limits;
        // Only as the service itself: elsewhere the group and its other processes are somebody else's.
        if (process.env.SYSTEMD_EXEC_PID !== String(process.pid))
            return log('not a service: no limits on each instance\'s memory and CPU');
        try {
            const own = /^0::(.*)$/m.exec(readFileSync('/proc/self/cgroup', 'utf8'))[1];
            const root = path.join('/sys/fs/cgroup', own);
            // A group with processes of its own cannot give controllers to others below it.
            mkdirSync(path.join(root, 'gateway'), {recursive: true});
            for (const pid of readFileSync(path.join(root, 'cgroup.procs'), 'utf8').split('\n').filter(Boolean))
                writeFileSync(path.join(root, 'gateway', 'cgroup.procs'), pid);
            writeFileSync(path.join(root, 'cgroup.subtree_control'), '+cpu +memory +pids');
            this.root = root;
        } catch (e) {
            log(`no limits on each instance's memory and CPU: ${e.message}`);
        }
    }

    // The new group's directory, or undefined.
    make(id) {
        if (this.root === undefined)
            return undefined;
        const dir = path.join(this.root, `i-${id}`);
        mkdirSync(dir, {recursive: true});
        const set = (k, v) => writeFileSync(path.join(dir, k), String(v));
        set('memory.max', this.limits.memoryMB * 1048576);
        set('memory.swap.max', 0);
        set('cpu.max', `${this.limits.cpuPercent * 1000} 100000`);
        set('pids.max', 60);
        return dir;
    }

    remove(dir) {
        try {
            if (dir !== undefined)
                rmdirSync(dir);
        } catch {
            // Used again by the same id, or gone.
        }
    }
}

export class Instances {
    constructor(config, log) {
        this.config = config;
        this.log = log;
        this.dir = path.join(config.state, 'instances');
        this.gates = path.join(config.state, 'gates');
        mkdirSync(this.dir, {recursive: true, mode: 0o700});
        rmSync(this.gates, {recursive: true, force: true});
        mkdirSync(this.gates, {mode: 0o700});
        const salt = path.join(config.state, 'address-key');
        if (!existsSync(salt))
            writeFileSync(salt, randomBytes(32).toString('hex'), {mode: 0o600});
        this.addressKey = readFileSync(salt, 'utf8');
        this.groups = new Groups(config.limits, log);
        this.all = new Map();
        this.created = [];          // {who, at}: each dedicated instance made in the last day
        for (const id of readdirSync(this.dir))
            try {
                const kept = readJson(path.join(this.dir, id, 'instance.json'));
                // The shared one's time has passed unseen: it begins afresh.
                if (id === SHARED || kept.ends <= Date.now())
                    throw new Error('over');
                this.all.set(id, this.known(id, kept));
                if (kept.created > Date.now() - DAY)
                    this.created.push({who: kept.who, at: kept.created});
            } catch {
                rmSync(path.join(this.dir, id), {recursive: true, force: true});
            }
        this.timer = setInterval(() => void this.tick(), config.tickMs);
    }

    known(id, kept) {
        return {id, ...kept, visitors: new Map(), state: 'stopped', idleSince: Date.now()};
    }

    // Who an address is, for the limits: never the address itself.
    who(address) {
        return createHmac('sha256', this.addressKey).update(address).digest('base64url').slice(0, 22);
    }

    // ---- Making ----------------------------------------------------------------------------------

    files(id, environment, processes, role, frozenUsers) {
        const dir = path.join(this.dir, id), c = this.config;
        rmSync(dir, {recursive: true, force: true});
        for (const d of ['conf', 'data/graphs', 'data/bindings', 'library/environments'])
            mkdirSync(path.join(dir, d), {recursive: true, mode: 0o700});
        writeFileSync(path.join(dir, 'conf', 'hakkas.json'), json({
            label: 'Live demo', host: '127.0.0.1', time_zone: c.timeZone,
            max_connections: frozenUsers ? c.shared.visitors : c.own.visitors,
            auth: {server_secret: randomBytes(32).toString('base64')},
            environment: {socket: '/gate/environment.sock', pictures: '/tmp/pictures'},
        }));
        writeFileSync(path.join(dir, 'library', 'environments', `${ENVIRONMENT}.json`), json(environment));
        for (const p of processes) {
            writeFileSync(path.join(dir, 'data', 'graphs', `${p.graph.id}.json`), json(p.graph));
            writeFileSync(path.join(dir, 'data', 'bindings', `${p.graph.id}.json`), json(p.bindings));
        }
        const made = spawnSync(c.hakkas, ['--warn', '--confdir', path.join(dir, 'conf'), 'user', 'add', LOGIN.user, '--role', role],
            {input: LOGIN.password + '\n', encoding: 'utf8'});
        if (made.status !== 0)
            throw new Error(`no user: ${made.stderr}`);
        return dir;
    }

    keep(i) {
        const file = path.join(this.dir, i.id, 'instance.json');
        writeFileSync(file + '.new', json({kind: i.kind, who: i.who, created: i.created, ends: i.ends, modules: i.modules, full: i.full}));
        renameSync(file + '.new', file);
    }

    makeShared() {
        const example = n => readJson(path.join(HERE, 'example', n));
        const environment = example('live-demo.json');
        this.files(SHARED, environment, example('processes.json').processes, 'programmer', true);
        const now = Date.now(), old = this.all.get(SHARED);
        const i = {...this.known(SHARED, {kind: SHARED, who: '', created: now, ends: now + this.config.shared.hours * HOUR,
            modules: environment.modules.map(({slot, type}) => ({slot, type}))})};
        if (old !== undefined)
            i.visitors = old.visitors;
        this.keep(i);
        this.all.set(SHARED, i);
        return i;
    }

    // A visitor's own Colibri 8, with these modules and no processes.
    create(modules, address) {
        const c = this.config.own, who = this.who(address), now = Date.now();
        this.created = this.created.filter(x => x.at > now - DAY);
        const own = [...this.all.values()].filter(i => i.kind === 'own');
        if (own.filter(i => i.who === who).length >= c.perAddress)
            throw new Refused(429, `You have ${c.perAddress} controllers already. Delete one of them first.`);
        if (this.created.filter(x => x.who === who).length >= c.perDay)
            throw new Refused(429, 'That was a lot of controllers for one day. Please come back tomorrow.');
        if (own.length >= c.total)
            throw new Refused(503, 'All the demo\'s controllers are taken at the moment. Please try the shared one, or come back later.');
        const id = randomBytes(16).toString('base64url');
        this.files(id, {carrier: 'colibri_8', cycleMs: 20, queueSize: 10,
            modules: modules.map(m => ({...m, serial: `DEMO-${String(m.slot).padStart(4, '0')}`}))}, [], 'admin', false);
        const i = this.known(id, {kind: 'own', who, created: now, ends: now + c.days * DAY, modules});
        this.keep(i);
        this.all.set(id, i);
        this.created.push({who, at: now});
        this.log(`made ${id.slice(0, 6)}…: ${own.length + 1} of ${c.total}`);
        return i;
    }

    get(id) {
        return this.all.get(id) ?? (id === SHARED ? this.makeShared() : undefined);
    }

    // ---- Running ---------------------------------------------------------------------------------

    // Resolves when it runs; the same start for all who wait for it.
    start(i) {
        if (i.full)
            throw new Refused(507, 'This controller has stored more than the demo allows. Delete it and make a new one.');
        if (i.kind === SHARED && this.resetting !== undefined)
            return this.resetting.then(() => this.start(this.get(SHARED)));
        if (i.state === 'running')
            return Promise.resolve(i);
        if (i.state === 'stopping')
            return i.gone.then(() => {
                const now = this.get(i.id);
                if (now === undefined)
                    throw new Refused(404, 'This controller is gone.');
                return this.start(now);
            });
        return i.starting ??= this.launch(i).finally(() => i.starting = undefined);
    }

    async launch(i) {
        const running = [...this.all.values()].filter(x => x !== i && x.state !== 'stopped');
        if (running.length >= this.config.running) {
            const idle = running.filter(x => x.state === 'running' && x.visitors.size === 0).sort((a, b) => a.idleSince - b.idleSince)[0];
            if (idle === undefined)
                throw new Refused(503, 'The demo is full at the moment. Please try again in a while.');
            await this.stop(idle);
        }
        const c = this.config, dir = path.join(this.dir, i.id), gate = path.join(this.gates, i.id.slice(0, 12));
        rmSync(gate, {recursive: true, force: true});
        mkdirSync(gate, {mode: 0o700});
        const at = c.sandbox ? {gate: '/gate', conf: '/conf', data: '/data', library: '/library', pictures: '/tmp/pictures'}
            : {gate, conf: path.join(dir, 'conf'), data: path.join(dir, 'data'), library: path.join(dir, 'library'), pictures: path.join(gate, 'pictures')};
        if (!c.sandbox) {       // the sandbox's paths are not there
            const file = path.join(at.conf, 'hakkas.json'), v = readJson(file);
            v.environment = {socket: path.join(gate, 'environment.sock'), pictures: at.pictures};
            writeFileSync(file, json(v));
        }
        const command = [process.execPath, '--max-old-space-size=96', path.join(HERE, 'instance.mjs'),
            JSON.stringify({hakkas: c.hakkas, emulator: c.emulator, ...at})];
        const box = !c.sandbox ? [] : this.sandbox(dir, gate, i.kind === SHARED);
        const group = this.groups.make(i.id);
        const enter = group === undefined ? [] : ['/bin/sh', '-c', 'echo $$ >"$0/cgroup.procs" && exec "$@"', group];
        const limits = ['prlimit', `--fsize=${c.limits.fileMB * 1048576}`, '--core=0', '--nofile=512', '--'];
        const [first, ...rest] = [...enter, ...limits, ...box, ...command];
        const child = spawn(first, rest, {stdio: ['pipe', 'pipe', 'pipe'], env: {PATH: '/usr/bin:/bin'}});
        i.child = child;
        i.state = 'starting';
        if (i.kind === SHARED) {        // its time counts from its first visitor
            i.ends = Date.now() + c.shared.hours * HOUR;
            this.keep(i);
        }
        child.stdin.on('error', () => {});
        let said = '';
        const say = d => {      // the newest of what it logs, for a failed start; not a disk full of it
            said = (said + d).slice(-2000);
        };
        child.stderr.on('data', say);
        i.gone = new Promise(resolve => child.once('close', () => {
            i.state = 'stopped';
            i.child = undefined;
            for (const s of i.visitors.keys())
                s.destroy();
            this.groups.remove(group);
            resolve();
        }));
        const ports = await new Promise((resolve, reject) => {
            const late = setTimeout(() => reject(new Error('no answer in 20 s')), 20000);
            let out = '';
            child.stdout.on('data', d => {
                out = (out + d).slice(-2000);
                const m = /^ready (\d+) (\d+)$/m.exec(out);
                if (m) {
                    clearTimeout(late);
                    resolve(m);
                }
            });
            child.once('error', reject);
            i.gone.then(() => {
                clearTimeout(late);
                reject(new Error('it ended'));
            });
        }).catch(e => {
            child.kill('SIGKILL');
            this.log(`${i.id.slice(0, 6)}… did not start: ${e.message}: ${said.trim()}`);
            throw new Refused(500, 'It did not start. Please try again.');
        });
        Object.assign(i, {gate, editorPort: Number(ports[1]), emulatorPort: Number(ports[2]), state: 'running', idleSince: Date.now()});
        return i;
    }

    // What the instance sees: the system's programs and libraries and the demo's, read only, and its
    // own files. No network, no other process, no user's files. The shared one cannot change its
    // configuration, so nobody can change the password for everybody else.
    sandbox(dir, gate, frozen) {
        const c = this.config, read = [path.dirname(process.execPath), path.dirname(c.hakkas), c.emulator, HERE]
            .filter(p => !p.startsWith('/usr/'));
        const system = ['bin', 'lib', 'lib64'].filter(d => existsSync(`/usr/${d}`)).flatMap(d => ['--symlink', `usr/${d}`, `/${d}`]);
        return ['bwrap', '--unshare-all', '--unshare-user', '--die-with-parent', '--new-session', '--cap-drop', 'ALL', '--clearenv',
            '--uid', '65534', '--gid', '65534', '--hostname', 'demo',
            '--ro-bind', '/usr', '/usr', ...system, '--proc', '/proc', '--dev', '/dev', '--size', String(16 * 1048576), '--tmpfs', '/tmp',
            ...read.flatMap(p => ['--ro-bind', p, p]),
            frozen ? '--ro-bind' : '--bind', path.join(dir, 'conf'), '/conf',
            '--bind', path.join(dir, 'data'), '/data', '--bind', path.join(dir, 'library'), '/library', '--bind', gate, '/gate',
            '--chdir', '/tmp', '--'];
    }

    async stop(i) {
        if (i.starting !== undefined)
            await i.starting.catch(() => {});
        if (i.child === undefined)
            return;
        i.state = 'stopping';
        i.child.stdin.end();
        const kill = setTimeout(() => i.child?.kill('SIGKILL'), 5000);
        await i.gone;
        clearTimeout(kill);
    }

    // The shared one as it was at first. What visitors have open asks again and finds it.
    reset() {
        return this.resetting ??= (async () => {
            const i = this.all.get(SHARED);
            if (i !== undefined)
                await this.stop(i);
            this.log('the shared controller begins afresh');
            return this.makeShared();
        })().finally(() => this.resetting = undefined);
    }

    async remove(i) {
        await this.stop(i);
        this.all.delete(i.id);
        rmSync(path.join(this.dir, i.id), {recursive: true, force: true});
    }

    // ---- Visitors --------------------------------------------------------------------------------

    // A connection to the instance, held by this address; false if it has too many.
    enter(i, socket, address) {
        const c = i.kind === SHARED ? this.config.shared : this.config.own;
        const mine = [...i.visitors.values()].filter(a => a === address).length;
        if (mine >= this.config.limits.connectionsPerAddress || i.visitors.size >= 2 * c.visitors)
            return false;
        i.visitors.set(socket, address);
        socket.once('close', () => {
            i.visitors.delete(socket);
            i.idleSince = Date.now();
        });
        return true;
    }

    others(i, address) {
        return new Set([...i.visitors.values()].filter(a => a !== address)).size;
    }

    async tick() {
        const now = Date.now(), c = this.config;
        for (const i of [...this.all.values()])
            try {
                if (i.ends <= now) {
                    await (i.kind === 'own' ? this.remove(i) : this.reset());
                } else if (i.state === 'running' && i.visitors.size === 0 && i.idleSince + c.idleMinutes * 60_000 <= now) {
                    await (i.kind === 'own' ? this.stop(i) : this.reset());
                } else if (i.state === 'running' && size(path.join(this.dir, i.id)) > c.limits.diskMB * 1048576) {
                    this.log(`${i.id.slice(0, 6)}… stored too much`);
                    if (i.kind === 'own') {
                        await this.stop(i);
                        i.full = true;
                        this.keep(i);
                    } else {
                        await this.reset();
                    }
                }
            } catch (e) {
                this.log(`${i.id.slice(0, 6)}…: ${e.message}`);
            }
    }

    async close() {
        clearInterval(this.timer);
        await Promise.all([...this.all.values()].map(i => this.stop(i)));
    }
}
