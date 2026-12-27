// SPDX-License-Identifier: GPL-2.0-only
import {ref, type Ref} from "vue";

// The panes left and right of the canvas (06 §4.19): open, collapsed into the page's edge, or
// automatic (collapsed until the pointer is at the edge). Kept per window (sessionStorage), so that
// two windows side by side can differ over a reload; a new window starts as the one last changed
// (localStorage). Without storage it lasts as long as the page.
export type PaneMode = "open" | "collapsed" | "auto";

// How long the pointer is at the edge before the pane comes out (passing over the edge to the
// window beside it does not open it), and away from the pane before it goes in.
export const REVEAL_MS = 150;
export const HIDE_MS = 300;

const key = (pane: string) => "hakkas.pane." + pane;
const isMode = (v: unknown): v is PaneMode => v === "open" || v === "collapsed" || v === "auto";

function read(storage: () => Storage, pane: string): PaneMode | undefined {
    try {
        const v = storage().getItem(key(pane));
        return isMode(v) ? v : undefined;
    } catch {
        return undefined;   // no storage
    }
}

function write(storage: () => Storage, pane: string, mode: PaneMode) {
    try {
        storage().setItem(key(pane), mode);
    } catch {
        // no storage
    }
}

export function usePaneMode(pane: string): { mode: Ref<PaneMode>, setMode: (m: PaneMode) => void } {
    const mode = ref<PaneMode>(read(() => sessionStorage, pane) ?? read(() => localStorage, pane) ?? "open");
    const setMode = (m: PaneMode) => {
        mode.value = m;
        write(() => sessionStorage, pane, m);
        write(() => localStorage, pane, m);
    };
    return {mode, setMode};
}
