// SPDX-License-Identifier: GPL-2.0-only
// The open process or block type in the page's address (06 §2.1): "/?process=<id>" or
// "/?type=<name>", so that it can be bookmarked, a reload keeps it and the browser's back and
// forward buttons move between what was open. In the query rather than the path: the web
// server takes a path's "%2F" and "." as a file name's (05 §3), and graph ids may hold both (a
// type's name always has a "/").

// The process map (06 §4.17) is "/?map", with no id.
export interface Opened {
    kind: "process" | "type" | "map";
    id: string;
}

// `page`: the page's directory, "/" on a controller.
export function addressFor(opened: Opened | undefined, page: string = pageDirectory()): string {
    if (opened?.kind === "map")
        return page + "?map";
    return opened === undefined ? page : page + "?" + new URLSearchParams({[opened.kind]: opened.id}).toString();
}

// What the address's query names, if anything.
export function parseAddress(search: string): Opened | undefined {
    const q = new URLSearchParams(search);
    const process = q.get("process"), type = q.get("type");
    if (process)
        return {kind: "process", id: process};
    if (type)
        return {kind: "type", id: type};
    if (q.has("map"))
        return {kind: "map", id: ""};
    return undefined;
}

// The directory the page was served from, with its "/" at the end.
export function pageDirectory(): string {
    return typeof location === "undefined" ? "/" : location.pathname.replace(/[^/]*$/, "");
}

// The page's title: the product, and what is open.
export function titleFor(name: string | undefined): string {
    return name ? name + " — Hakkas" : "Hakkas";
}
