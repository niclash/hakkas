// SPDX-License-Identifier: GPL-2.0-only
// The device window's model (06 §4.15, plan task 78): what is drawn where on the carrier's
// picture, and every channel's live value (environment:watch, 02 §3.7), while the window is open.

import {reactive} from "vue";
import type {EnvDescription, EnvModule, EnvPicture, EnvPort, EnvRect, EnvValue} from "@/components/protocols/environment";
import {Connection} from "@/components/protocols/websocket";

export const device = reactive({
    open: false,
    popped: false,                      // in a window of its own
    // The live values by channel (valueKey); a channel without one has none yet: a sensor no
    // value came for, an actuator never written (not driven).
    values: {} as Record<string, number | boolean | null>,
});

export function valueKey(env: string, index?: number): string {
    return `${env}[${index ?? 0}]`;
}

let watching: Connection | undefined;
// Who wants the values (environment:watch, 02 §3.7): the device window ("device"), and "watch
// all" in a process with bound ports ("ports", 06 §4.7). One watch serves them all.
const wanted = new Set<string>();
// The connection whose engine has described an environment: watching waits for it.
let described: Connection | undefined;

// Feeds the values from a connection's environment:values; called once per connection.
export function attachDevice(conn: Connection) {
    device.values = {};
    watching = undefined;
    described = undefined;
    conn.proto.environment.addListener("onValues", (p: { values?: EnvValue[] }) => {
        for (const v of p.values ?? [])
            if (typeof v?.env === "string")
                device.values[valueKey(v.env, v.index)] = v.value;
    });
}

// Watches while anyone wants the values and conn's engine has an environment: every channel
// with a value, then each change; unwatches when nobody does.
function sync(conn: Connection | undefined) {
    if (wanted.size > 0 && conn !== undefined && conn === described && watching !== conn) {
        device.values = {};
        conn.proto.environment.request_watch();
        watching = conn;
    } else if (wanted.size === 0 && watching !== undefined) {
        watching.proto.environment.request_unwatch();
        watching = undefined;
    }
}

export function watchEnvironment(conn: Connection | undefined, who: string, on: boolean) {
    if (on)
        wanted.add(who);
    else
        wanted.delete(who);
    sync(conn);
}

// The engine on conn has described its environment (also again after a reconnect).
export function environmentDescribed(conn: Connection) {
    described = conn;
    sync(conn);
}

// Watching while the device window is open (06 §4.15).
export function watchDevice(conn: Connection | undefined, on: boolean) {
    watchEnvironment(conn, "device", on);
}

// ---- Layout -----------------------------------------------------------------------------

// A point on the carrier's picture as shown, in fractions of it.
export interface Badge {
    env: string;
    index?: number;
    port: EnvPort;
    sensor: boolean;
    x: number;
    y: number;
    stack: number;                      // how many badges came before it at the same point
}

export interface Part {
    key: string;
    kind: "module" | "comm" | "mcu";
    rect: EnvRect;                      // on the carrier's picture, in fractions of it
    picture?: EnvPicture;
    label: string;                      // its name, else its type
    title: string;                      // the tooltip
    documentation?: string;
}

export interface Layout {
    parts: Part[];
    badges: Badge[];
    // The channels with no point on the picture, by module (slot order), then those of no module.
    others: { label: string, channels: { env: string, index?: number, port: EnvPort, sensor: boolean }[] }[];
}

const fraction = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 1;
const rectOk = (r: EnvRect | undefined): r is EnvRect =>
    r !== undefined && [r.x, r.y, r.w, r.h].every(fraction) && r.w > 0 && r.h > 0;

function portOf(d: EnvDescription, id: string): { port: EnvPort, sensor: boolean } | undefined {
    const out = d.outPorts.find(p => p.id === id);
    if (out !== undefined)
        return {port: out, sensor: true};
    const inp = d.inPorts.find(p => p.id === id);
    return inp !== undefined ? {port: inp, sensor: false} : undefined;
}

// The channels of a port: 1..count, or one without an index.
function channelsOf(port: EnvPort): (number | undefined)[] {
    return port.addressable ? Array.from({length: port.count ?? 0}, (_, i) => i + 1) : [undefined];
}

const tooltip = (m: { name?: string, type?: string, vendor?: string, revision?: string, serial?: string }) =>
    [m.name ?? m.type, m.name !== undefined ? m.type : undefined, m.vendor, m.revision && "rev. " + m.revision,
        m.serial && "serial " + m.serial].filter(s => s).join(" · ");

// What the description puts where (04 §1 "Pictures"): every module in a slot with a place, the
// communication modules and the MCU module, and each channel with a usable position. A
// position naming no channel, or outside the picture, is skipped (hakkas does not check them).
export function layout(d: EnvDescription): Layout {
    const places = d.carrier?.places;
    const parts: Part[] = [];
    const badges: Badge[] = [];
    const placed = new Set<string>();
    const slotRect = (slot: number | undefined) => places?.slots?.find(s => s.slot === slot);

    const place = (m: EnvModule, rect: EnvRect | undefined) => {
        for (const p of m.positions ?? []) {
            const at = portOf(d, p.port);
            if (at === undefined || !fraction(p.x) || !fraction(p.y) || !channelsOf(at.port).includes(p.index ?? undefined))
                continue;
            const key = valueKey(p.port, p.index);
            if (placed.has(key))
                continue;
            placed.add(key);
            // A built-in module's positions are on the carrier's picture; another's on its own,
            // drawn into its slot.
            const r = rect ?? {x: 0, y: 0, w: 1, h: 1};
            const x = r.x + p.x * r.w, y = r.y + p.y * r.h;
            const stack = badges.filter(b => b.x === x && b.y === y).length;
            badges.push({env: p.port, index: p.index, ...at, x, y, stack});
        }
    };

    d.modules.forEach((m, i) => {
        const rect = slotRect(m.slot);
        if (m.builtin) {
            place(m, undefined);
        } else if (rectOk(rect)) {
            parts.push({key: "m" + i, kind: "module", rect, picture: m.picture, label: m.name ?? m.type ?? "module",
                title: (m.slot !== undefined ? `IO${m.slot}: ` : "") + tooltip(m), documentation: m.documentation});
            place(m, rect);
        }
    });
    for (const c of d.carrier?.comm ?? []) {
        const rect = places?.comm?.find(s => s.slot === c.slot);
        if (rectOk(rect))
            parts.push({key: "c" + c.slot, kind: "comm", rect, picture: c.picture, label: c.name ?? c.type ?? "comm",
                title: `Comm ${c.slot}: ` + tooltip(c)});
    }
    const mcu = d.carrier?.mcu;
    if (mcu !== undefined && rectOk(places?.mcu))
        parts.push({key: "mcu", kind: "mcu", rect: places!.mcu!, picture: mcu.picture, label: mcu.name ?? mcu.type ?? "MCU",
            title: "MCU: " + tooltip(mcu), documentation: mcu.documentation});

    const others: Layout["others"] = [];
    const listed = new Set<string>();
    const unplaced = (ports: string[]) => ports.flatMap(id => {
        listed.add(id);
        const at = portOf(d, id);
        return at === undefined ? [] : channelsOf(at.port).filter(i => !placed.has(valueKey(id, i)))
            .map(index => ({env: id, index, ...at}));
    });
    for (const m of d.modules) {
        const channels = unplaced(m.ports);
        if (channels.length > 0)
            others.push({label: (m.slot !== undefined ? `IO${m.slot}: ` : "") + (m.name ?? m.type ?? "module"), channels});
    }
    const rest = unplaced([...d.outPorts, ...d.inPorts].map(p => p.id).filter(id => !listed.has(id)));
    if (rest.length > 0)
        others.push({label: d.modules.length > 0 ? "Other ports" : "Ports", channels: rest});
    return {parts, badges, others};
}

// A number as a badge on the picture shows it, where room is short: four digits and the decimal
// point (5.012, 21.37, 230.0), whole from 1000 on, no unit. Never longer than BADGE_CHARS, which
// is every number badge's width, so that its border stands still while the value changes.
export const BADGE_CHARS = 6;     // a sign, four digits and the point

export function badgeText(v: number | boolean | null | undefined): string {
    if (typeof v !== "number")
        return valueText(v);
    const size = Math.abs(v);
    if (Number.isNaN(v))
        return "NaN";
    for (let decimals = 3; decimals > 0; decimals--) {
        const text = size.toFixed(decimals);
        if (text.length <= 5)       // four digits and the point
            return (v < 0 && Number(text) !== 0 ? "-" : "") + text;
    }
    const whole = String(Math.round(v));
    return whole.length <= BADGE_CHARS ? whole : v.toExponential(v < 0 ? 0 : 1).replace("+", "");
}

// The number badges' size on the picture, in its units (the picture is 1000 wide).
export const BADGE_WIDTH = 40;
export const BADGE_HEIGHT = 16;

// Where the number badges are drawn: at their points, but moved apart sideways, equally, where two
// beside each other would overlap (a Pt1000's terminals are closer than two badges are wide).
export function spread(points: {x: number, y: number}[]): number[] {
    const at = points.map(p => p.x);
    const pitch = BADGE_WIDTH + 2;      // and the border
    points.forEach((p, i) => {
        for (let j = 0; j < i; j++) {
            const apart = Math.abs(at[i]! - at[j]!);
            if (Math.abs(p.y - points[j]!.y) >= BADGE_HEIGHT || apart >= pitch || apart === 0)
                continue;
            const move = (pitch - apart) / 2 * Math.sign(at[i]! - at[j]!);
            at[i]! += move;
            at[j]! -= move;
        }
    });
    return at;
}

// A value as the window shows it: a number with up to three decimals and its unit, on/off.
export function valueText(v: number | boolean | null | undefined, unit?: string): string {
    if (v === undefined)
        return "–";
    if (v === null)
        return "NaN";
    if (typeof v === "boolean")
        return v ? "on" : "off";
    const text = Number.isInteger(v) ? String(v) : String(Number(v.toFixed(3)));
    return unit ? `${text} ${unit}` : text;
}
