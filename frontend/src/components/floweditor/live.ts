// SPDX-License-Identifier: GPL-2.0-only
// Live values (06 §4.7): the open process's watched inputs, sent to the engine as network:edges,
// and the values its network:data brings. The views (connection labels, the inspector) read
// `live`; the graph event handlers keep the watches in step with the process.

import {reactive} from "vue";
import {NodeEditor} from "rete";
import {isPortNode, PrimitiveNode, Schemes, vueModel} from "@/components/model";
import {OutputWatch, Point, pointKey, Watch, Watches} from "@/components/watches";
import {watchEnvironment} from "@/components/device";

export const live = reactive({
    // The latest value of each watched input, by pointKey(tgt); `stale` once the connection to
    // the engine is lost.
    values: new Map<string, { data: string, stale: boolean }>(),
    // The inputs in the set last sent, by pointKey(tgt).
    watched: new Set<string>(),
    all: false,
    // The value of each process outport's block output, by pointKey(src), with "watch all" (02
    // §4.2: an edge without tgt).
    outputs: new Map<string, { data: string, stale: boolean }>(),
    watchedOutputs: new Set<string>(),
    // The inputs whose value a process port's line shows (06 §4.7), by pointKey: those exposed
    // as an inport, without a connection or a fixed value (their own line shows it).
    exposed: new Set<string>(),
    // Incremented when a block is renamed: the views look up their input's value by the
    // block's id, which is not reactive.
    version: 0,
});

const watches = new Watches();
let graph = "";
let editor: NodeEditor<Schemes> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

export function attachLive(e: NodeEditor<Schemes>) {
    editor = e;
}

// The process's connections (not the value nodes' lines) as watches.
function connections(): Watch[] {
    if (editor === undefined)
        return [];
    const e = editor;
    return e.getConnections().flatMap(c => {
        const source = e.getNode(c.source);
        const target = e.getNode(c.target);
        if (!(source instanceof PrimitiveNode) || !(target instanceof PrimitiveNode))
            return [];
        return [{src: {node: source.label, port: c.sourceOutput}, tgt: {node: target.label, port: c.targetInput}}];
    });
}

// The inputs fed only through a process inport, as watches.
function exposedInputs(): Watch[] {
    if (editor === undefined)
        return [];
    const e = editor;
    const exposed = new Map<string, Watch>(), fed = new Set<string>();
    for (const c of e.getConnections()) {
        const target = e.getNode(c.target);
        if (!(target instanceof PrimitiveNode))
            continue;
        const tgt = {node: target.label, port: c.targetInput};
        if (isPortNode(e.getNode(c.source)))
            exposed.set(pointKey(tgt), {src: tgt, tgt});
        else
            fed.add(pointKey(tgt));
    }
    return [...exposed].filter(([key]) => !fed.has(key)).map(([, w]) => w);
}

// The block outputs exposed as process outports.
function exposedOutputs(): OutputWatch[] {
    if (editor === undefined)
        return [];
    const e = editor;
    const outputs = new Map<string, OutputWatch>();
    for (const c of e.getConnections()) {
        const source = e.getNode(c.source);
        if (source instanceof PrimitiveNode && isPortNode(e.getNode(c.target))) {
            const src = {node: source.label, port: c.sourceOutput};
            outputs.set(pointKey(src), {src});
        }
    }
    return [...outputs.values()];
}

function send() {
    clearTimeout(timer);
    timer = undefined;
    const exposed = exposedInputs();
    live.exposed = new Set(exposed.map(w => pointKey(w.tgt)));
    const list = graph === "" ? [] : watches.request([...connections(), ...exposed]);
    live.watched = new Set(list.map(w => pointKey(w.tgt)));
    live.all = watches.all;
    const outputs = graph !== "" && watches.all ? exposedOutputs() : [];
    live.watchedOutputs = new Set(outputs.map(w => pointKey(w.src)));
    for (const key of [...live.outputs.keys()]) {
        if (!live.watchedOutputs.has(key))
            live.outputs.delete(key);
    }
    for (const key of [...live.values.keys()]) {
        if (!live.watched.has(key))
            live.values.delete(key);
    }
    vueModel.connection.value?.proto.network.request_edges([...list, ...outputs] as never);
    // "Watch all" also shows the bound process ports' channels (06 §4.7), from the environment's
    // values (environment:watch, shared with the device window).
    watchEnvironment(vueModel.connection.value, "ports", watches.all && graph !== "");
}

// Sends the set once the events of a burst (e.g. a snapshot) have been applied.
function schedule() {
    if (timer === undefined)
        timer = setTimeout(send, 50);
}

// What feeds an input now: its connection's output, or the input itself.
function watchOf(tgt: Point): Watch {
    return connections().find(c => pointKey(c.tgt) === pointKey(tgt)) ?? {src: tgt, tgt};
}

export function isWatched(tgt: Point): boolean {
    return live.watched.has(pointKey(tgt));
}

export function watch(tgts: Point[]) {
    tgts.forEach(t => watches.add(watchOf(t)));
    send();
}

// An input watched only through "watch all" is unwatched by turning that off.
export function unwatch(tgts: Point[]) {
    if (watches.all && tgts.some(t => !watches.has(t) && isWatched(t)))
        watches.all = false;
    tgts.forEach(t => watches.remove(t));
    send();
}

export function watchAll(on: boolean) {
    watches.all = on;
    send();
}

// A block's inputs, as points.
export function inputsOf(block: PrimitiveNode): Point[] {
    return Object.keys(block.inputs).map(port => ({node: block.label, port}));
}

export function liveValue(tgt: Point): { data: string, stale: boolean } | undefined {
    return live.values.get(pointKey(tgt));
}

export function outputValue(src: Point): { data: string, stale: boolean } | undefined {
    return live.outputs.get(pointKey(src));
}

// --- From the events -------------------------------------------------------------------------

// graph:clear: another process clears the watches (the engine's set is replaced by an empty
// one); the same process again (reopened, or after a reconnect) gets them sent again.
export function processOpened(id: string) {
    live.values.clear();
    live.outputs.clear();
    if (id !== graph) {
        const had = live.watched.size > 0 || watches.all;
        watches.clear();
        graph = id;
        if (had)
            send();
        return;
    }
    schedule();
}

export function blockRenamed(from: string, to: string) {
    watches.renameBlock(from, to);
    live.version++;
    schedule();
}

export function blockRemoved(id: string) {
    watches.removeBlock(id);
    schedule();
}

// A connection, a fixed value or a process port added or removed: "watch all" and the watched inputs follow it.
export function connectionsChanged() {
    if (watches.all || live.watched.size > 0)
        schedule();
}

export function dataArrived(payload: { graph: string, src: Point, tgt?: Point, data: unknown }) {
    if (payload.graph !== graph)
        return;
    if (payload.tgt === undefined) {
        const key = pointKey(payload.src);
        if (live.watchedOutputs.has(key))
            live.outputs.set(key, {data: String(payload.data), stale: false});
        return;
    }
    if (!isWatched(payload.tgt))
        return;
    live.values.set(pointKey(payload.tgt), {data: String(payload.data), stale: false});
}

// The connection to the engine is lost: the values shown are no longer current.
export function connectionLost() {
    for (const [key, value] of live.values)
        live.values.set(key, {...value, stale: true});
    for (const [key, value] of live.outputs)
        live.outputs.set(key, {...value, stale: true});
}

