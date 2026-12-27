// SPDX-License-Identifier: GPL-2.0-only
import {NodeEditor} from 'rete';

import {Area2D, AreaExtensions, AreaPlugin} from 'rete-area-plugin';
import {ConnectionPlugin, Presets as ConnectionPresets, SocketData} from 'rete-connection-plugin';

import {Presets as VuePresets, VueArea2D, VuePlugin} from 'rete-vue-plugin';

import {MinimapExtra, MinimapPlugin} from 'rete-minimap-plugin';
import {RerouteExtensions, RerouteExtra, ReroutePlugin,} from 'rete-connection-reroute-plugin';
import {can, isPortNode, isValueNode, PrimitiveNode, Schemes, vueModel} from "@/components/model";
import PortNodeView from "@/components/floweditor/PortNodeView.vue";
import ValueNodeView from "@/components/floweditor/ValueNodeView.vue";
import ConnectionView from "@/components/floweditor/ConnectionView.vue";
import SocketView from "@/components/floweditor/SocketView.vue";
import {Position} from "rete-area-plugin/_types/types";
import {arrangeBlocks} from "@/components/floweditor/arrange";
import {VALUE_GAP} from "@/components/floweditor/value-position";
import {socketOffset} from "@/components/floweditor/values";
import {setupBlockSelection} from "@/components/floweditor/selection/editor";

type AreaExtra =
    | Area2D<Schemes>
    | VueArea2D<Schemes>
    | MinimapExtra
    | RerouteExtra;

export class FlowEditor extends NodeEditor<Schemes> {
    area: AreaPlugin<Schemes, AreaExtra>;
    blockSelection: ReturnType<typeof setupBlockSelection> | undefined;
    // A connection is being picked up to be dragged elsewhere (until it is removed).
    picking = false;
    // A line was dropped: on nothing (`socket` null) or on a socket; `created` when that made a
    // connection. `initial` is the socket it was drawn from (06 §4.3).
    onDrop: ((initial: SocketData, socket: SocketData | null, created: boolean) => void) | undefined;
    // The menu key (or Shift+F10) was pressed (06 §4.4).
    onMenuKey: (() => void) | undefined;
    // Where "Arrange blocks" would put each block, by the editor's node id (06 §4.4,
    // arrange.ts); applied by the engine.
    arrangement: (() => Map<string, Position>) | undefined;

    constructor(area: AreaPlugin<Schemes, AreaExtra>) {
        super();
        this.area = area;
    }

    // A point on the screen in the editor's coordinates (where a block put there goes).
    pointAt(clientX: number, clientY: number): Position {
        const box = this.area.container.getBoundingClientRect();
        const {x, y, k} = this.area.area.transform;
        return {x: (clientX - box.left - x) / k, y: (clientY - box.top - y) / k};
    }

    // The middle of what the editor shows, in its coordinates.
    viewCenter(): Position {
        const box = this.area.container.getBoundingClientRect();
        return this.pointAt(box.left + box.width / 2, box.top + box.height / 2);
    }

    setPosition(id: string, {x, y}: Position): Promise<boolean | undefined> {
        let xy: Position = {x, y};
        return this.area.translate(id, xy);
    }
}

export let editor: FlowEditor;

export async function createEditor(container: HTMLElement) {
    const area = new AreaPlugin<Schemes, AreaExtra>(container);
    editor = new FlowEditor(area);
    const connection = new ConnectionPlugin<Schemes, AreaExtra>();
    const vueRender = new VuePlugin<Schemes, AreaExtra>();
    const minimap = new MinimapPlugin<Schemes>();
    const reroutePlugin = new ReroutePlugin<Schemes>();

    editor.use(area);

    // The arrangement is computed only: each block is moved by its changenode's event. Its top left
    // corner stays where the process's is.
    editor.arrangement = () => {
        const blocks = editor.getNodes().filter(n => n instanceof PrimitiveNode);
        const shown = new Map(blocks.map(n => [n.id, n]));
        const views = blocks.flatMap(n => area.nodeViews.get(n.id)?.position ?? []);
        const values = editor.getNodes().filter(isValueNode);
        const at = arrangeBlocks(blocks.map(n => ({
            id: n.id, width: n.width, height: n.height,
            left: Math.max(0, ...values.filter(v => v.block === n.id).map(v => v.width + VALUE_GAP)),
        })), editor.getConnections().flatMap(c => {
            const from = shown.get(c.source), to = shown.get(c.target);
            return from === undefined || to === undefined ? [] : [{from: from.id, to: to.id,
                fromY: socketOffset(editor, from, String(c.sourceOutput), "output"),
                toY: socketOffset(editor, to, String(c.targetInput), "input")}];
        }));
        const corner = (of: Position[]) => ({x: Math.min(...of.map(p => p.x)), y: Math.min(...of.map(p => p.y))});
        const was = corner(views), is = corner([...at.values()]);
        return new Map([...at].map(([id, p]) => [id, {x: p.x - is.x + was.x, y: p.y - is.y + was.y}]));
    };
    area.use(vueRender);
    area.use(connection);
    area.use(minimap);

    // Only the main button's presses reach the reroute plugin (which listens through the Vue
    // renderer): a right-click on a connection opens its menu (06 §4.4) instead of inserting a
    // pin under the pointer.
    vueRender.addPipe(context => {
        if (context.type === 'pointerdown' && (context.data as { event: PointerEvent }).event.button !== 0)
            return undefined;
        return context;
    });
    vueRender.use(reroutePlugin);

    // Only the main button draws a line from a socket: a right drag pans from there too (06 §4.0).
    const pick = connection.pick.bind(connection);
    connection.pick = async (event, type) => {
        if (type !== 'down' || event.button === 0)
            await pick(event, type);
    };
    connection.addPreset(ConnectionPresets.classic.setup());
    connection.addPipe(context => {
        if (context.type === 'connectionpick') {
            // Lines are drawn and pulled only by who may edit (06 §4.11).
            if (!can.value.edit)
                return undefined;
            editor.picking = true;
        } else if (context.type === 'connectiondrop') {
            editor.picking = false;
            editor.onDrop?.(context.data.initial, context.data.socket, context.data.created);
        }
        return context;
    });

    vueRender.addPreset(VuePresets.classic.setup({
        customize: {
            // Fixed values are drawn as value nodes (06 §4.3).
            node(context) {
                if (isValueNode(context.payload))
                    return ValueNodeView;
                return isPortNode(context.payload) ? PortNodeView : VuePresets.classic.Node;
            },
            // Sockets show their port's type (06 §4.5).
            socket() {
                return SocketView;
            },
            // Connections and value lines, with their live values (06 §4.7).
            connection() {
                return ConnectionView;
            },
        },
    }));
    vueRender.addPreset(VuePresets.minimap.setup());
    vueRender.addPreset(
        VuePresets.reroute.setup({
            contextMenu(id) {
                reroutePlugin.remove(id);
            },
            translate(id, dx, dy) {
                reroutePlugin.translate(id, dx, dy);
            },
            pointerdown(id) {
                reroutePlugin.unselect(id);
                reroutePlugin.select(id);
            },
        })
    );
    editor.blockSelection = setupBlockSelection(editor, area, {
        move: (id, position) => vueModel.connection.value?.proto.graph.request_changenode(id, position),
        remove: id => vueModel.connection.value?.proto.graph.request_removenode(id),
    });
    // Reroute pins are the view's own, not the engine's.
    RerouteExtensions.selectablePins(reroutePlugin, AreaExtensions.selector(), AreaExtensions.accumulateOnCtrl());
    return {
        destroy: () => {
            editor.blockSelection?.destroy();
            area.destroy();
        },
    };
}
