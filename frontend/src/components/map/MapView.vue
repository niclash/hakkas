<template>
  <!-- The process map (06 §4.17): the processes, the links between them, and the I/O they are
       bound to. -->
  <div class="hk-editor-pane hk-map-pane">
    <main id="hk-map" class="rete" ref="container" data-testid="map" :data-settled="settled"
          @pointerdown="menu = undefined"></main>
    <p v-if="processMap.loaded && processMap.state.processes.size === 0" class="hk-map-empty" data-testid="map-empty">
      No processes
    </p>
    <button v-if="environment.description" class="hk-button small hk-map-all" type="button" data-testid="map-all-channels"
            :aria-pressed="allChannels" title="Show the channels that are bound to nothing too"
            @click="allChannels = !allChannels">All channels</button>
    <div v-if="notice" class="hk-notice" role="status" data-testid="map-notice">{{ notice }}</div>
    <ContextMenu v-if="menu" :items="menu.items" :x="menu.x" :y="menu.y" :types="[]"
                 @action="act" @close="menu = undefined"/>
  </div>
</template>

<script lang="ts" setup>
import {computed, nextTick, onMounted, onUnmounted, ref, watch} from "vue";
import {NodeEditor} from "rete";
import {Area2D, AreaExtensions, AreaPlugin} from "rete-area-plugin";
import {canMakeConnection, ClassicFlow, ConnectionPlugin} from "rete-connection-plugin";
import {Presets as VuePresets, VueArea2D, VuePlugin} from "rete-vue-plugin";
import {can} from "@/components/model";
import {environment} from "@/components/environment";
import ContextMenu from "@/components/floweditor/ContextMenu.vue";
import {mapMenuFor, MenuAction, MenuItem} from "@/components/floweditor/menus";
import {channelLabel, isSensor, parseChannel} from "@/components/bindings";
import {allChannels, changeLine, lineRoutes, openProcess, processMap, redoLink, setMapNotice, undoLink, watchLinks} from "./map";
import {EnvNode, LinkConnection, MapSchemes, ProcessNode} from "./nodes";
import {drawnBindings, envBoxes, layoutMap, layoutSides, MapLine, routeLines} from "./state";
import MapNodeView from "./MapNodeView.vue";
import MapEnvView from "./MapEnvView.vue";
import MapSocketView from "./MapSocketView.vue";
import MapLinkView from "./MapLinkView.vue";

type AreaExtra = Area2D<MapSchemes> | VueArea2D<MapSchemes>;

const container = ref<HTMLElement | null>(null);
// The layout is done and the view fitted (as the editor's data-settled, for the tests).
const settled = ref(false);
const notice = ref("");
const menu = ref<{ items: MenuItem[], x: number, y: number, line?: MapLine, graph?: string } | undefined>();

let editor: NodeEditor<MapSchemes> | undefined;
let area: AreaPlugin<MapSchemes, AreaExtra> | undefined;
// The map is being drawn from the state: its own changes, not the user's.
let drawing = false;

let noticeTimer: ReturnType<typeof setTimeout> | undefined;
const showNotice = (text: string) => {
  notice.value = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.value = "", 3000);
};

// What a drawn line stands for; undefined for one from a sensor to an actuator (never drawn).
const lineOf = (c: { source: string, sourceOutput: string | number | symbol, target: string, targetInput: string | number | symbol }): MapLine | undefined => {
  const src = editor?.getNode(c.source), tgt = editor?.getNode(c.target);
  const from = String(c.sourceOutput), to = String(c.targetInput);
  if (src instanceof ProcessNode && tgt instanceof ProcessNode)
    return {link: {src: {graph: src.graph, port: from}, tgt: {graph: tgt.graph, port: to}}};
  if (src instanceof EnvNode && tgt instanceof ProcessNode)
    return {binding: {graph: tgt.graph, port: to, ...parseChannel(from)}};
  if (src instanceof ProcessNode && tgt instanceof EnvNode)
    return {binding: {graph: src.graph, port: from, ...parseChannel(to)}};
  return undefined;
};

// The bindings and the I/O modules' boxes as they are drawn.
const bindings = computed(() => {
  void processMap.version;
  const d = environment.description;
  return d === undefined ? [] : drawnBindings(processMap.state, environment.bindings, env => isSensor(d, env));
});
const boxes = computed(() => environment.description === undefined ? []
    : envBoxes(environment.description, bindings.value, allChannels.value));

// ---- Drawing: the whole map again from the state, laid out and fitted ----------------------

// A box's size as drawn.
const size = (id: string) => {
  const node = editor?.getNode(id);
  const el = area?.nodeViews.get(id)?.element.firstElementChild as HTMLElement | null | undefined;
  return {width: el?.offsetWidth || node?.width || 340, height: el?.offsetHeight || node?.height || 100};
};

// The lines past the boxes between their ends, where the boxes are now.
function route() {
  const nodes = editor?.getNodes() ?? [];
  const boxes = nodes.map(n => ({...area?.nodeViews.get(n.id)?.position ?? {x: 0, y: 0}, ...size(n.id)}));
  // A port's height: the title, then its row (MapNodeView's sizes).
  const height = (i: number, ports: object, port: string) => boxes[i].y + 65 + 34 * Object.keys(ports).indexOf(port);
  lineRoutes.value = routeLines(boxes, (editor?.getConnections() ?? []).map(c => {
    const from = nodes.findIndex(n => n.id === c.source), to = nodes.findIndex(n => n.id === c.target);
    return {id: c.id, from, to, y1: height(from, nodes[from].outputs, String(c.sourceOutput)),
      y2: height(to, nodes[to].inputs, String(c.targetInput))};
  }));
}

// Columns along the links, between the sensors and the actuators (state.ts layoutMap,
// layoutSides), each box measured as drawn.
async function layout() {
  const e = editor, a = area;
  if (e === undefined || a === undefined)
    return;
  await nextTick();
  const at = layoutMap(processMap.state, graph => size("process:" + graph));
  for (const [graph, p] of at)
    await a.translate("process:" + graph, p);
  const env = e.getNodes().filter(n => n instanceof EnvNode);
  const sides = layoutSides([...at].map(([graph, p]) => ({x: p.x, width: size("process:" + graph).width})),
      env.map(n => ({key: n.id, sensor: n.box.sensor, ...size(n.id)})));
  for (const [id, p] of sides)
    await a.translate(id, p);
  route();
}

let drawQueue: Promise<void> = Promise.resolve();
let drawTimer: ReturnType<typeof setTimeout> | undefined;
// Drawn after a pause in the messages (a deletion comes as several).
const scheduleDraw = () => {
  settled.value = false;
  clearTimeout(drawTimer);
  drawTimer = setTimeout(() => drawQueue = drawQueue.then(draw).catch(e => console.log("Map drawing failed:", e)), 50);
};

async function draw() {
  const e = editor, a = area;
  if (e === undefined || a === undefined)
    return;
  drawing = true;
  try {
    await e.clear();
    const nodes = new Map<string, ProcessNode>();
    for (const [graph, ports] of processMap.state.processes) {
      const node = new ProcessNode(graph, ports.inports, ports.outports);
      nodes.set(graph, node);
      await e.addNode(node);
    }
    for (const l of processMap.state.links) {
      const s = nodes.get(l.src.graph), t = nodes.get(l.tgt.graph);
      if (s !== undefined && t !== undefined && s.hasOutput(l.src.port) && t.hasInput(l.tgt.port))
        await e.addConnection(new LinkConnection(s, l.src.port as never, t, l.tgt.port as never));
    }
    const channels = new Map<string, EnvNode>();
    for (const box of boxes.value) {
      const node = new EnvNode(box);
      box.channels.forEach(c => channels.set(c.label, node));
      await e.addNode(node);
    }
    for (const b of bindings.value) {
      const label = channelLabel(b.env, b.index), env = channels.get(label), process = nodes.get(b.graph);
      if (env === undefined || process === undefined)
        continue;
      if (env.box.sensor && process.hasInput(b.port))
        await e.addConnection(new LinkConnection(env, label as never, process, b.port as never));
      else if (!env.box.sensor && process.hasOutput(b.port))
        await e.addConnection(new LinkConnection(process, b.port as never, env, label as never));
    }
    await layout();
    await AreaExtensions.zoomAt(a, e.getNodes());
  } finally {
    drawing = false;
  }
  settled.value = true;
}

watch(() => processMap.version, scheduleDraw);
// The bindings are read again now and then: drawn again only if they, or the channels, changed.
watch(() => JSON.stringify([bindings.value, boxes.value]), scheduleDraw);

// ---- Menus and keys ---------------------------------------------------------------------

function openMenu(event: MouseEvent, context: unknown) {
  event.preventDefault();
  const box = container.value!.getBoundingClientRect();
  const at = {x: event.clientX - box.left, y: event.clientY - box.top};
  if (context instanceof ProcessNode) {
    menu.value = {items: mapMenuFor({kind: "process"}), ...at, graph: context.graph};
  } else if (context !== null && typeof context === "object" && "source" in context) {
    // A connection's menu: the area hands over its data.
    const line = lineOf(context as LinkConnection);
    const items = line === undefined ? []
        : mapMenuFor({kind: "link" in line ? "link" : "binding", edit: can.value.edit});
    menu.value = items.length > 0 ? {items, ...at, line} : undefined;
  }
  // The canvas ("root") has no menu; its event also follows a process's or a link's.
}

function act(action: MenuAction) {
  const m = menu.value;
  menu.value = undefined;
  if (action === "open-process" && m?.graph !== undefined)
    openProcess(m.graph);
  else if ((action === "delete-link" || action === "delete-binding") && m?.line !== undefined)
    changeLine(false, m.line);
}

const typing = (event: Event) => {
  const target = event.target as HTMLElement | null;
  return target !== null && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
};
const onKey = (event: KeyboardEvent) => {
  if (typing(event) || !(event.ctrlKey || event.metaKey) || event.altKey)
    return;
  const key = event.key.toLowerCase();
  if (key === "z" && !event.shiftKey) {
    event.preventDefault();
    undoLink();
  } else if ((key === "z" && event.shiftKey) || key === "y") {
    event.preventDefault();
    redoLink();
  }
};

// ---- Setup ------------------------------------------------------------------------------

onMounted(async () => {
  const e = new NodeEditor<MapSchemes>();
  const a = new AreaPlugin<MapSchemes, AreaExtra>(container.value!);
  const connection = new ConnectionPlugin<MapSchemes, AreaExtra>();
  const render = new VuePlugin<MapSchemes, AreaExtra>();
  editor = e;
  area = a;
  e.use(a);
  a.use(render);
  a.use(connection);
  // A sensor cannot drive an actuator without a process between them.
  connection.addPreset(() => new ClassicFlow({
    canMakeConnection: (from, to) => {
      const env = [from, to].every(s => e.getNode(s.nodeId) instanceof EnvNode);
      if (env && from.side !== to.side) {
        showNotice("A sensor drives an actuator only through a process");
        queueMicrotask(() => connection.drop());    // the line in hand
      }
      return !env && canMakeConnection(from, to);
    },
  }));
  // Links are drawn and pulled only by who may edit (06 §4.11).
  connection.addPipe(context => context.type === "connectionpick" && !can.value.edit ? undefined : context);
  render.addPreset(VuePresets.classic.setup({
    customize: {
      node: ({payload}) => payload instanceof EnvNode ? MapEnvView : MapNodeView,
      socket: () => MapSocketView,
      connection: () => MapLinkView,
    },
  }));
  // A line drawn or pulled sends the command; the map changes with its event (02 §1.1).
  e.addPipe(ctx => {
    if (drawing)
      return ctx;
    if (ctx.type === "connectioncreate" || ctx.type === "connectionremove") {
      const line = lineOf(ctx.data);
      if (line !== undefined)
        changeLine(ctx.type === "connectioncreate", line);
      return undefined;
    }
    return ctx;
  });
  a.addPipe(context => {
    if (context.type === "contextmenu")
      openMenu(context.data.event, context.data.context);
    else if (context.type === "nodetranslated" && !drawing)
      route();                      // a box dragged aside
    return context;
  });
  setMapNotice(showNotice);
  document.addEventListener("keydown", onKey);
  scheduleDraw();
  watchLinks(true);
});

onUnmounted(() => {
  watchLinks(false);
  document.removeEventListener("keydown", onKey);
  clearTimeout(drawTimer);
  area?.destroy();
  editor = undefined;
  area = undefined;
});
</script>
