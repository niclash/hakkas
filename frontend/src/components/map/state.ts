// The process map's model (06 §4.17, plan task 79): every process's ports and every link
// between processes, fed only by the engine's messages (02 §1.1). Kept free of Vue and Rete so
// that it can be unit tested. Applying a message is idempotent: a link or port that is already
// there (or already gone) changes nothing.

import {Channel, channelsOfPort} from "@/components/bindings";
import type {Binding, EnvDescription} from "@/components/protocols/environment";
import type {ProcessLink, ProcessPorts} from "@/components/protocols/link";

export interface MapState {
    processes: Map<string, { inports: string[], outports: string[] }>;
    links: ProcessLink[];
}

export const emptyMap = (): MapState => ({processes: new Map(), links: []});

export const sameLink = (a: ProcessLink, b: ProcessLink) =>
    a.src.graph === b.src.graph && a.src.port === b.src.port && a.tgt.graph === b.tgt.graph && a.tgt.port === b.tgt.port;

// A link as a key, for the view's connection ids.
export const linkKey = (l: ProcessLink) => JSON.stringify([l.src.graph, l.src.port, l.tgt.graph, l.tgt.port]);

// link:links: everything, replacing what was there.
export function loadLinks(s: MapState, links: ProcessLink[], processes: ProcessPorts[]) {
    s.processes = new Map(processes.map(p => [p.graph, {inports: [...p.inports], outports: [...p.outports]}]));
    s.links = links.map(l => ({src: {...l.src}, tgt: {...l.tgt}}));
}

export function addLink(s: MapState, l: ProcessLink) {
    if (!s.links.some(x => sameLink(x, l)))
        s.links.push({src: {...l.src}, tgt: {...l.tgt}});
}

export function removeLink(s: MapState, l: ProcessLink) {
    s.links = s.links.filter(x => !sameLink(x, l));
}

// A new process has no ports yet.
export function addProcess(s: MapState, graph: string) {
    if (!s.processes.has(graph))
        s.processes.set(graph, {inports: [], outports: []});
}

// A deleted process: the engine reports its links' removal first, but a link to it can go too.
export function removeProcess(s: MapState, graph: string) {
    s.processes.delete(graph);
    s.links = s.links.filter(l => l.src.graph !== graph && l.tgt.graph !== graph);
}

const listOf = (s: MapState, graph: string, dir: "in" | "out") => {
    const p = s.processes.get(graph);
    return p === undefined ? undefined : dir === "in" ? p.inports : p.outports;
};

// A port event of a process the map knows (a component graph's are not processes').
export function addPort(s: MapState, graph: string, dir: "in" | "out", name: string) {
    const list = listOf(s, graph, dir);
    if (list !== undefined && !list.includes(name))
        list.push(name);
}

export function removePort(s: MapState, graph: string, dir: "in" | "out", name: string) {
    const list = listOf(s, graph, dir);
    const i = list?.indexOf(name) ?? -1;
    if (i >= 0)
        list!.splice(i, 1);
}

export function renamePort(s: MapState, graph: string, dir: "in" | "out", from: string, to: string) {
    const list = listOf(s, graph, dir);
    const i = list?.indexOf(from) ?? -1;
    if (i >= 0 && !list!.includes(to))
        list![i] = to;
}

// ---- Undo (06 §4.13, §4.17): the map's own steps ----------------------------------------------

// What a line on the map stands for: a link between processes, or a process port's binding to
// the environment.
export type MapLine = { link: ProcessLink } | { binding: Binding };

// A step: a line made (add) or removed by this tab.
export type MapStep = { add: boolean } & MapLine;

export const sameBinding = (a: Binding, b: Binding) =>
    a.graph === b.graph && a.port === b.port && a.env === b.env && (a.index ?? 0) === (b.index ?? 0);

// Whether the map still is as the step left it (the line there after an add, gone after a
// remove), so that undoing it is this tab's own change; redo the reverse.
export const stepHolds = (s: MapState, bindings: Binding[], step: MapStep, undoing: boolean) =>
    ("link" in step ? s.links.some(l => sameLink(l, step.link)) : bindings.some(b => sameBinding(b, step.binding)))
        === (step.add === undoing);

// ---- The environment (06 §4.17): its modules beside the processes -------------------------------

// A box of an I/O module's sensors, or of its actuators; one with both has two boxes.
export interface EnvBox {
    key: string;
    title: string;
    sensor: boolean;
    channels: Channel[];
}

// The bindings the map can draw: those whose process has the port (a removed port's binding ends
// with an event that only the process's subscribers get, 02 §4.1).
export const drawnBindings = (s: MapState, bindings: Binding[], sensor: (env: string) => boolean | undefined) =>
    bindings.filter(b => {
        const p = s.processes.get(b.graph), isSensor = sensor(b.env);
        return p !== undefined && isSensor !== undefined && (isSensor ? p.inports : p.outports).includes(b.port);
    });

// The modules' boxes in the description's order (the slots'), then one of the ports no module
// lists: the channels in use, or all of them. A box without channels is left out.
export function envBoxes(d: EnvDescription, bindings: Binding[], all: boolean): EnvBox[] {
    const used = (c: Channel) => all || bindings.some(b => b.env === c.env && (b.index ?? 0) === (c.index ?? 0));
    const listed = new Set(d.modules.flatMap(m => m.ports));
    const rest = [...d.outPorts, ...d.inPorts].map(p => p.id).filter(id => !listed.has(id));
    const parts = d.modules.map(m => ({
        title: (m.slot !== undefined ? `IO${m.slot}: ` : "") + (m.name ?? m.type ?? "module"), ports: m.ports,
    }));
    parts.push({title: d.modules.length > 0 ? "Other ports" : d.name, ports: rest});
    return parts.flatMap(({title, ports}, i) => {
        const channels = ports.flatMap(id => channelsOfPort(d, id)).filter(used);
        return [true, false].map(sensor => ({
            key: (sensor ? "sensors:" : "actuators:") + i, title, sensor,
            channels: channels.filter(c => c.sensor === sensor),
        })).filter(b => b.channels.length > 0);
    });
}

// ---- Layout (06 §4.17): columns by the links, left to right -----------------------------------

export interface Size {
    width: number;
    height: number;
}

const COLUMN_GAP = 160, ROW_GAP = 48;

// Where each process goes: a process fed by no other process in the first column, every other one
// right of the processes that feed it (the longest chain of links; a loop of links is cut where
// it closes); within a column in the processes' order, top to bottom. Columns are as wide as
// their widest process.
export function layoutMap(s: MapState, size: (graph: string) => Size): Map<string, { x: number, y: number }> {
    const graphs = [...s.processes.keys()];
    const feeders = new Map(graphs.map(g => [g, new Set<string>()]));
    for (const l of s.links)
        if (l.src.graph !== l.tgt.graph && feeders.has(l.src.graph))
            feeders.get(l.tgt.graph)?.add(l.src.graph);
    const column = new Map<string, number>();
    const visiting = new Set<string>();
    const columnOf = (g: string): number => {
        const known = column.get(g);
        if (known !== undefined)
            return known;
        if (visiting.has(g))
            return -1;                      // a loop: closes here
        visiting.add(g);
        let c = 0;
        for (const f of feeders.get(g) ?? [])
            c = Math.max(c, columnOf(f) + 1);
        visiting.delete(g);
        column.set(g, c);
        return c;
    };
    graphs.forEach(columnOf);
    const columns: string[][] = [];
    for (const g of graphs)
        (columns[column.get(g)!] ??= []).push(g);
    const at = new Map<string, { x: number, y: number }>();
    let x = 0;
    for (const members of columns) {
        if (members === undefined)
            continue;
        let y = 0, width = 0;
        for (const g of members) {
            const sz = size(g);
            at.set(g, {x, y});
            y += sz.height + ROW_GAP;
            width = Math.max(width, sz.width);
        }
        x += width + COLUMN_GAP;
    }
    return at;
}

// Where the environment's boxes go: the sensors' in a column left of the processes, the
// actuators' in one right of them. `processes` are the processes' places and sizes, `boxes` the
// boxes' in their order.
export function layoutSides(processes: { x: number, width: number }[], boxes: (Size & { key: string, sensor: boolean })[]) {
    const left = Math.min(0, ...processes.map(p => p.x));
    const right = Math.max(0, ...processes.map(p => p.x + p.width));
    const at = new Map<string, { x: number, y: number }>();
    for (const sensor of [true, false]) {
        const column = boxes.filter(b => b.sensor === sensor);
        const width = Math.max(0, ...column.map(b => b.width));
        let y = 0;
        for (const b of column) {
            at.set(b.key, {x: sensor ? left - COLUMN_GAP - width : right + COLUMN_GAP, y});
            y += b.height + ROW_GAP;
        }
    }
    return at;
}

// ---- Lines past boxes (06 §4.17) ----------------------------------------------------------------

export interface Box extends Size {
    x: number;
    y: number;
}

// A stretch a line runs level at, past the boxes between its ends.
export interface Pass {
    x1: number;
    x2: number;
    y: number;
}

const CLEAR = 14, LANE = 12;

type Point = { x: number, y: number };

// The curve between two ends as drawn, as points: the whole line of the editor when it passes
// nothing (its connection path), else a curve of routedPath.
function curvePoints(a: Point, b: Point, whole: boolean): Point[] {
    const dx = whole ? 0.3 * Math.max(Math.abs(b.y - a.y) / 2, Math.abs(b.x - a.x)) : (b.x - a.x) / 2;
    return Array.from({length: 65}, (_, i) => {
        const t = i / 64, u = 1 - t;
        const at = (p0: number, p1: number, p2: number, p3: number) =>
            u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
        return {x: at(a.x, a.x + dx, b.x - dx, b.x), y: at(a.y, a.y, b.y, b.y)};
    });
}

// How each line gets past the boxes that stand between its two. One whose own curve is clear of
// them keeps it; one that would run into a box runs level there, through the gap between the boxes
// (or above or below them all) that is nearest its way; lines through the same gap side by side.
// `from` and `to` index `boxes`; y1 and y2 are the ends' heights. A line to the left or to a
// neighbour passes nothing.
export function routeLines(boxes: Box[], lines: { id: string, from: number, to: number, y1: number, y2: number }[]): Map<string, Pass[]> {
    const taken = new Map<string, number>();
    const routes = new Map<string, Pass[]>();
    for (const l of lines) {
        const left = boxes[l.from].x + boxes[l.from].width, right = boxes[l.to].x;
        const between = boxes.filter(b => b.x > left && b.x + b.width < right).sort((a, b) => a.x - b.x);
        // Boxes above one another are passed together.
        const columns: { x1: number, x2: number, boxes: Box[], pass?: Pass }[] = [];
        for (const b of between) {
            const last = columns[columns.length - 1];
            if (last === undefined || b.x > last.x2)
                columns.push({x1: b.x, x2: b.x + b.width, boxes: [b]});
            else {
                last.boxes.push(b);
                last.x2 = Math.max(last.x2, b.x + b.width);
            }
        }
        // Passing one column bends the line, so the others are looked at again.
        for (;;) {
            const stops = columns.filter(c => c.pass !== undefined).map(c => c.pass!);
            const starts = [{x: left, y: l.y1}, ...stops.map(p => ({x: p.x2, y: p.y}))];
            const ends = [...stops.map(p => ({x: p.x1, y: p.y})), {x: right, y: l.y2}];
            const points = starts.flatMap((p, i) => curvePoints(p, ends[i], stops.length === 0));
            const hit = columns.find(c => c.pass === undefined && c.boxes.some(b => points.some(p =>
                p.x >= b.x && p.x <= b.x + b.width && p.y > b.y - CLEAR && p.y < b.y + b.height + CLEAR)));
            if (hit === undefined)
                break;
            const middle = (hit.x1 + hit.x2) / 2;
            const wanted = points.reduce((a, b) => Math.abs(b.x - middle) < Math.abs(a.x - middle) ? b : a).y;
            hit.pass = passColumn(hit.boxes, hit.x1, hit.x2, wanted, taken);
        }
        const passes = columns.flatMap(c => c.pass ?? []);
        if (passes.length > 0)
            routes.set(l.id, passes);
    }
    return routes;
}

// The way past boxes above one another, nearest the height `wanted`.
function passColumn(column: Box[], x1: number, x2: number, wanted: number, taken: Map<string, number>): Pass {
    const sorted = [...column].sort((a, b) => a.y - b.y);
    // The free heights, from the top: above the first, between, below the last.
    const gaps: { at: number, side: number }[] = [{at: Math.min(sorted[0].y - 2 * CLEAR, wanted), side: -1}];
    let bottom = sorted[0].y + sorted[0].height;
    for (const b of sorted.slice(1)) {
        if (b.y - bottom >= 2 * CLEAR)
            gaps.push({at: (bottom + b.y) / 2, side: 0});
        bottom = Math.max(bottom, b.y + b.height);
    }
    gaps.push({at: Math.max(bottom + 2 * CLEAR, wanted), side: 1});
    const gap = gaps.reduce((a, b) => Math.abs(b.at - wanted) < Math.abs(a.at - wanted) ? b : a);
    const key = x1 + ":" + gap.at, n = taken.get(key) ?? 0;
    taken.set(key, n + 1);
    const lane = gap.side !== 0 ? gap.side * n : [0, 1, -1][n % 3];
    return {x1, x2, y: gap.at + lane * LANE};
}

// A line's drawing: curves between its ends and the passes, level at each end of a curve. `last`
// is the last curve alone, for the value on it.
export function routedPath(start: { x: number, y: number }, end: { x: number, y: number }, passes: Pass[]) {
    const curve = (a: { x: number, y: number }, b: { x: number, y: number }) => {
        const middle = (a.x + b.x) / 2;
        return `C ${middle} ${a.y} ${middle} ${b.y} ${b.x} ${b.y}`;
    };
    let at = start, path = `M ${start.x} ${start.y}`;
    for (const p of passes) {
        path += ` ${curve(at, {x: p.x1, y: p.y})} L ${p.x2} ${p.y}`;
        at = {x: p.x2, y: p.y};
    }
    return {path: `${path} ${curve(at, end)}`, last: `M ${at.x} ${at.y} ${curve(at, end)}`};
}
