// The process map (06 §4.17, plan task 79): its state, fed by one connection's link:links,
// link:add/remove, process port events (system-wide, 02 §4.1) and new and deleted processes;
// opening and closing it; and the map's own undo history (06 §4.13). The view is MapView.vue.

import {reactive, ref, shallowRef} from "vue";
import {Connection} from "@/components/protocols/websocket";
import type {LinkEnd, LinkValue, ProcessLink, ProcessPorts} from "@/components/protocols/link";
import {can, openGraph, vueModel} from "@/components/model";
import {environment, refreshBindings} from "@/components/environment";
import {watchEnvironment} from "@/components/device";
import {
    addLink, addPort, addProcess, emptyMap, loadLinks, MapLine, MapStep, Pass, removeLink, removePort, removeProcess, renamePort,
    stepHolds
} from "./state";

// The map's state; `version` changes with every applied message, for the view to follow.
export const processMap = reactive({state: emptyMap(), version: 0, loaded: false});
export const mapOpen = ref(false);
// The environment's channels that are bound to nothing are shown too (06 §4.17).
export const allChannels = ref(false);
// How the drawn lines get past the boxes between their ends, by the connection's id.
export const lineRoutes = shallowRef(new Map<string, Pass[]>());
// The connection to the engine is lost: the channels' values are not current.
export const mapOffline = ref(false);

const changed = () => processMap.version++;

// The links' live values, by their outport (endKey), while the map is shown; `stale` once the
// connection to the engine is lost.
export const linkValues = reactive(new Map<string, { value: LinkValue["value"], stale: boolean }>());
export const endKey = (e: LinkEnd) => JSON.stringify([e.graph, e.port]);

let watching: Connection | undefined;

// Called while the map is shown (MapView.vue), for the connection it is shown on.
export function watchLinks(on: boolean) {
    const conn = vueModel.connection.value;
    watchEnvironment(conn, "map", on);      // the bound channels' values
    if (on) {
        linkValues.clear();
        watching = conn;
        conn?.proto.link.request_watch();
    } else {
        if (watching !== undefined && watching === conn)
            conn.proto.link.request_unwatch();
        watching = undefined;
        linkValues.clear();
    }
}

// Feeds the map from a connection (called for every connection, before its login).
export function attachMap(conn: Connection) {
    processMap.state = emptyMap();
    processMap.loaded = false;
    linkValues.clear();
    mapOffline.value = false;
    changed();
    const link = conn.proto.link, graph = conn.proto.graph, runtime = conn.proto.runtime;
    link.addListener("onLinks", (p: { links: ProcessLink[], processes: ProcessPorts[] }) => {
        loadLinks(processMap.state, p.links ?? [], p.processes ?? []);
        processMap.loaded = true;
        changed();
    });
    link.addListener("onAdd", (l: ProcessLink) => {
        addLink(processMap.state, l);
        changed();
        settled();
    });
    link.addListener("onRemove", (l: ProcessLink) => {
        removeLink(processMap.state, l);
        if (!processMap.state.links.some(x => endKey(x.src) === endKey(l.src)))
            linkValues.delete(endKey(l.src));
        changed();
        settled();
    });
    link.addListener("onValues", (p: { values?: LinkValue[] }) => {
        if (watching === conn)
            for (const v of p.values ?? [])
                linkValues.set(endKey(v.src), {value: v.value, stale: false});
    });
    conn.addClosedListener(() => {
        if (conn === vueModel.connection.value)
            mapOffline.value = true;
        if (watching === conn)
            linkValues.forEach((v, key) => linkValues.set(key, {...v, stale: true}));
    });
    // The links are shown in the process editor too (06 §4.18): read once the login's long reply is
    // in, before a process's snapshot is asked for (App.vue attaches the map first), so that the
    // answer never has to fit behind either in an MCU's outgoing buffer (02 §0).
    conn.proto.component.addListener("onComponentsReady", () => link.request_list());
    // The port events of every process (system-wide since plan task 79, 02 §4.1).
    const port = (apply: (p: any) => void) => (p: any) => {
        apply(p);
        changed();
    };
    graph.addListener("onGraphAddInport", port(p => addPort(processMap.state, p.graph, "in", p.name)));
    graph.addListener("onGraphAddOutport", port(p => addPort(processMap.state, p.graph, "out", p.name)));
    // A binding made or ended is told only to the process's subscribers (02 §4.1), and the map
    // follows no one process: read again where something says that bindings may have changed.
    const reread = () => {
        if (mapOpen.value && environment.description !== undefined)
            void refreshBindings(conn);
    };
    graph.addListener("onGraphRemoveInport", port(p => removePort(processMap.state, p.graph, "in", p.name)));
    graph.addListener("onGraphRemoveOutport", port(p => removePort(processMap.state, p.graph, "out", p.name)));
    graph.addListener("onGraphRemoveInport", reread);
    graph.addListener("onGraphRemoveOutport", reread);
    conn.proto.network.addListener("onNetworkStatus", reread);      // e.g. become unsaved
    graph.addListener("onGraphRenameInport", port(p => renamePort(processMap.state, p.graph, "in", p.from, p.to)));
    graph.addListener("onGraphRenameOutport", port(p => renamePort(processMap.state, p.graph, "out", p.from, p.to)));
    runtime.addListener("onNewGraphPacket", (p: { graph: string }) => {
        addProcess(processMap.state, p.graph);
        changed();
    });
    runtime.addListener("onDeleteGraphPacket", (p: { graph: string }) => {
        removeProcess(processMap.state, p.graph);
        changed();
    });
    // Opening a process leaves the map.
    graph.addListener("onGraphClear", () => {
        mapOpen.value = false;
    });
}

// Shows the map: its links and processes read again, and the bindings for the ports' channels.
export function openMap(conn: Connection | undefined = vueModel.connection.value) {
    mapOpen.value = true;
    if (conn === undefined)
        return;
    conn.proto.link.request_list();
    void refreshBindings(conn);
}

// ---- Making and removing links, and undoing it ----------------------------------------------

const STORAGE_KEY = "hakkas.undo.map";
const HISTORY_SIZE = 500;
let history: { undo: MapStep[], redo: MapStep[] } = load();
// A step sent and not yet seen applied: the next undo or redo waits for it (at most 3 s).
let waiting: ReturnType<typeof setTimeout> | undefined;
let tell: (text: string) => void = () => {};

function load() {
    try {
        const v = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}");
        return Array.isArray(v?.undo) && Array.isArray(v?.redo) ? v : {undo: [], redo: []};
    } catch {
        return {undo: [], redo: []};
    }
}

function save() {
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(history));
    } catch {
        // Storage full or unavailable: the history lives on in the page.
    }
}

function send(step: MapStep, forward: boolean) {
    const conn = vueModel.connection.value, add = step.add === forward;
    if (conn === undefined)
        return;
    if ("link" in step) {
        if (add)
            conn.proto.link.request_add(step.link);
        else
            conn.proto.link.request_remove(step.link);
        return;
    }
    if (add)
        conn.proto.environment.request_bind(step.binding);
    else
        conn.proto.environment.request_unbind(step.binding);
    // Its event may not come here (02 §4.1): what the engine made of it.
    void refreshBindings(conn).then(settled);
}

// A line made or removed by the user: sent, and recorded as a step.
export function changeLine(add: boolean, line: MapLine) {
    if (!can.value.edit)
        return;
    const step: MapStep = {add, ...line};
    history.undo.push(step);
    if (history.undo.length > HISTORY_SIZE)
        history.undo.shift();
    history.redo = [];
    save();
    send(step, true);
}

function settled() {
    clearTimeout(waiting);
    waiting = undefined;
}

function apply(undoing: boolean) {
    if (!can.value.edit || waiting !== undefined)
        return;
    const step = (undoing ? history.undo : history.redo).pop();
    if (step === undefined)
        return;
    if (!stepHolds(processMap.state, environment.bindings, step, undoing)) {
        save();
        tell(undoing ? "Not undone: changed since by someone else" : "Not redone: changed since by someone else");
        return;
    }
    (undoing ? history.redo : history.undo).push(step);
    save();
    waiting = setTimeout(settled, 3000);
    send(step, !undoing);
}

export const undoLink = () => apply(true);
export const redoLink = () => apply(false);

// Where the map's "Not undone" notices go.
export function setMapNotice(fn: (text: string) => void) {
    tell = fn;
}

// Opens a process from the map (a double-click, its menu): the map gives way to the editor.
export function openProcess(graph: string) {
    mapOpen.value = false;
    openGraph(vueModel.connection.value, graph);
}
