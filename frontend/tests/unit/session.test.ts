// SPDX-License-Identifier: GPL-2.0-only
import {describe, expect, it} from "vitest";
import {forgetSession, keepSession, keptSession, reconnectDelay, sessionKey, sessionKeyFor} from "@/session";

// 06 §2: what resumes a session, kept in the browser.

function memory() {
    const items = new Map<string, string>();
    return {
        items,
        getItem: (k: string) => items.get(k) ?? null,
        setItem: (k: string, v: string) => { items.set(k, v); },
        removeItem: (k: string) => { items.delete(k); },
    };
}

describe("kept session", () => {
    const key = new Uint8Array(32).map((_, i) => i);

    it("keeps, reads back and forgets the user, id and key", () => {
        const s = memory();
        expect(keptSession(s)).toBeUndefined();
        keepSession({user: "alice", id: "aWQx", key}, s);
        const kept = keptSession(s);
        expect(kept?.user).toBe("alice");
        expect(kept?.id).toBe("aWQx");
        expect(Array.from(kept!.key)).toEqual(Array.from(key));
        forgetSession(s);
        expect(s.items.size).toBe(0);
    });

    it("one for each directory a page is served from", () => {
        expect(sessionKey).toBe("hakkas.session");
        expect(sessionKeyFor("/demo/i/1/")).not.toBe(sessionKeyFor("/demo/i/2/"));
    });

    it("ignores anything else stored, and storage that fails", () => {
        const s = memory();
        for (const text of ["", "null", "{}", "[1]", "{\"user\":\"a\",\"id\":\"b\",\"key\":\"AAAA\"}",
                            "{\"user\":\"a\",\"id\":1,\"key\":\"\"}", "{\"user\":\"a\",\"id\":\"b\",\"key\":\"%%\"}"]) {
            s.items.set(sessionKey, text);
            expect(keptSession(s)).toBeUndefined();
        }
        const failing = {
            getItem: () => { throw new Error("denied"); },
            setItem: () => { throw new Error("denied"); },
            removeItem: () => { throw new Error("denied"); },
        };
        expect(keptSession(failing)).toBeUndefined();
        keepSession({user: "alice", id: "aWQx", key}, failing);
        forgetSession(failing);
        // No localStorage at all (Node): nothing kept, nothing thrown.
        expect(keptSession()).toBeUndefined();
    });
});

describe("reconnecting", () => {
    it("backs off from a second to half a minute", () => {
        expect([1, 2, 3, 4, 5, 6, 7, 20].map(reconnectDelay)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
    });
});
