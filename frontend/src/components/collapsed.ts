// SPDX-License-Identifier: GPL-2.0-only
import {ref, type Ref} from "vue";

// Whether a side panel is collapsed (06 §4.6, §4.14): the viewer's choice, kept by the browser
// under hakkas.<panel>.collapsed. Without storage it lasts as long as the page.
export function useCollapsed(panel: string, initially: boolean): { collapsed: Ref<boolean>, toggle: () => void } {
    const key = "hakkas." + panel + ".collapsed";
    let stored: string | null = null;
    try {
        stored = localStorage.getItem(key);
    } catch {
        // no storage
    }
    const collapsed = ref(stored === null ? initially : stored === "true");
    const toggle = () => {
        collapsed.value = !collapsed.value;
        try {
            localStorage.setItem(key, String(collapsed.value));
        } catch {
            // no storage
        }
    };
    return {collapsed, toggle};
}
