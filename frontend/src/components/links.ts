// SPDX-License-Identifier: GPL-2.0-only
// The links between processes as the process editor shows them (06 §4.18): what a process port is
// linked to, read from the process map's state (map/map.ts), which the engine's events feed.

import type {LinkEnd, ProcessLink} from "@/components/protocols/link";
import {processMap} from "@/components/map/map";
import {vueModel} from "@/components/model";
import {linkKey} from "@/components/map/state";

// The links of a process port: an inport has at most one, an outport may feed several inports.
export function linksAt(graph: string, direction: "in" | "out", port: string): ProcessLink[] {
    void processMap.version;
    return processMap.state.links.filter(l => {
        const own = direction === "in" ? l.tgt : l.src;
        return own.graph === graph && own.port === port;
    });
}

export const otherEnd = (l: ProcessLink, direction: "in" | "out"): LinkEnd => direction === "in" ? l.src : l.tgt;

// A link's end for people: "Pump control.level".
export function endText(e: LinkEnd): string {
    return (vueModel.graphs.value.get(e.graph)?.name ?? e.graph) + "." + e.port;
}

export function isLinked(l: ProcessLink): boolean {
    return processMap.state.links.some(x => linkKey(x) === linkKey(l));
}
