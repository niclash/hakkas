// SPDX-License-Identifier: GPL-2.0-only
// A dialog that gives a process port a counterpart (an environment channel, 06 §4.14, or another
// process's port, 06 §4.18). From a block port that no process port exposes it first makes one
// (its name asked, the block port's offered), then sends the command: one undo step, and the port
// removed again if the command is refused. The dialog stays open until `done` says the event is
// in; a refusal is shown in it.

import {computed, onUnmounted, ref, watch} from "vue";
import {errorClaims, PrimitiveNode, vueModel} from "@/components/model";
import {begin, cancelGroup, end, unrecorded} from "./history";
import {editor} from "./viewmodel/default";
import {onPortShown, processPortNodes} from "./ports";

// `port`: the process port; or `block` and `blockPort`: the block port to expose first.
export interface PortProps {
    direction: "in" | "out";
    port?: string;
    block?: string;
    blockPort?: string;
}

const portRefusal = /^(Port exists|Invalid id|Unknown port|Unknown node|Not permitted: graph:add(in|out)port)/;

// `request` sends the command for the process port; `done`: whether its event is in (reactive);
// `refusal`: what refuses it.
export function usePortFirst(props: PortProps, request: (port: string) => void, done: (port: string) => boolean,
                             refusal: RegExp, close: () => void) {
    const graphProto = () => vueModel.connection.value?.proto.graph;
    const taken = (n: string) => processPortNodes(editor).some(p => p.direction === props.direction && p.name === n);
    const name = ref(props.port ?? (props.blockPort !== undefined && taken(props.blockPort)
        ? `${props.block}_${props.blockPort}` : props.blockPort ?? ""));
    const nameProblem = computed(() => props.block === undefined ? ""
        : name.value === "" ? "A name is needed" : taken(name.value) ? "Port exists: " + name.value : "");
    const error = ref("");
    // What is under way: the port being made (`adding`), then the command, for the port `sent`.
    let adding = false;
    const sent = ref<string | undefined>();
    let stopWaiting: (() => void) | undefined;

    const send = (port: string) => {
        sent.value = port;
        request(port);
    };

    const start = () => {
        if (adding || sent.value !== undefined || nameProblem.value !== "")
            return;
        error.value = "";
        if (props.block === undefined) {
            send(props.port!);
            return;
        }
        // The port first; the command once its event is in. One step for undo (06 §4.13).
        const port = name.value;
        adding = true;
        begin();
        stopWaiting = onPortShown((direction, shown) => {
            if (direction !== props.direction || shown !== port || !adding)
                return;
            adding = false;
            stopWaiting?.();
            send(port);
        });
        graphProto()?.request_addport(props.direction, props.block, props.blockPort!, port);
    };

    const cancel = () => {
        if (adding || sent.value !== undefined)
            return;   // under way: its answer closes the dialog or shows the refusal
        close();
    };

    watch(() => sent.value !== undefined && done(sent.value), is => {
        if (!is)
            return;
        stopWaiting?.();
        if (props.block !== undefined)
            end();
        close();
    });

    const claim = (message: string): boolean => {
        if (adding && portRefusal.test(message)) {
            // The port was not made: nothing to undo.
            adding = false;
            stopWaiting?.();
            cancelGroup();
            error.value = message;
            return true;
        }
        if (sent.value === undefined || !refusal.test(message))
            return false;
        if (props.block !== undefined) {
            // The port made for it goes again, and the step with it.
            const port = sent.value;
            cancelGroup();
            unrecorded(() => graphProto()?.request_removeport(props.direction, port));
        }
        sent.value = undefined;
        error.value = message;
        return true;
    };
    errorClaims.push(claim);
    onUnmounted(() => {
        stopWaiting?.();
        errorClaims.splice(errorClaims.indexOf(claim), 1);
    });

    return {name, nameProblem, error, start, cancel};
}

// The block port behind it: "block.port" and its type.
export function innerPort(props: PortProps): { label: string, type: string } | undefined {
    const marker = props.block !== undefined ? undefined
        : processPortNodes(editor).find(p => p.direction === props.direction && p.name === props.port);
    const node = props.block !== undefined
        ? editor.getNodes().find(n => n instanceof PrimitiveNode && n.label === props.block)
        : marker && editor.getNode(marker.block);
    const port = props.blockPort ?? marker?.port;
    if (!(node instanceof PrimitiveNode) || port === undefined)
        return undefined;
    const type = props.direction === "in" ? node.inputType(port) : node.outports.find(p => p.id === port)?.type ?? "";
    return {label: node.label + "." + port, type};
}
