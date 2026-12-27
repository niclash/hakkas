// SPDX-License-Identifier: GPL-2.0-only
// The users of the engine, as an admin sees them (06 §4.20), and changing the own password.

import {ref} from "vue";
import {Connection} from "@/components/protocols/websocket";
import type {OnLogin} from "@/components/protocols/auth";
import type {User} from "@/components/protocols/users";

export const users = ref<User[] | undefined>();

export const PASSWORD_MIN = 8;

// What is wrong with a new password typed twice; "" for nothing.
export function passwordProblem(password: string, again: string): string {
    if (password.length < PASSWORD_MIN)
        return `At least ${PASSWORD_MIN} characters`;
    return password === again ? "" : "The two are not the same";
}

// A name the engine takes (02 §2.2) that no user has.
export function nameProblem(name: string, others: User[]): string {
    const bytes = new TextEncoder().encode(name).length;
    if (bytes === 0)
        return "Give a name";
    if (bytes > 32 || /[\u0000-\u001f\u007f]/.test(name))
        return "At most 32 bytes, without control characters";
    return others.some(u => u.user === name) ? "There is a user of that name" : "";
}

export function attachUsers(conn: Connection) {
    users.value = undefined;
    conn.proto.users.listeners.onUsers.push(list => users.value = list);
    conn.proto.users.listeners.onSet.push(u => {
        const list = users.value;
        if (list === undefined)
            return;
        users.value = list.some(x => x.user === u.user) ? list.map(x => x.user === u.user ? u : x) : [...list, u];
    });
    conn.proto.users.listeners.onRemove.push(name => users.value = users.value?.filter(u => u.user !== name));
}

// Shown at the login after the own password changed: that ends every session of the user.
export const logoutReason = ref("");

// Changes the own password: a second connection logs in with the old one, which the engine
// requires (02 §3.9), and sets the new one. Resolves when the engine has it; rejects with what
// went wrong.
export function changeOwnPassword(user: string, old: string, password: string): Promise<void> {
    const conn = new Connection();
    return new Promise<void>((resolve, reject) => {
        let loggedIn = false;
        let settled = false;
        const fail = (message: string) => {
            if (settled)
                return;
            settled = true;
            logoutReason.value = "";
            reject(new Error(message));
            conn.close();
        };
        conn.proto.auth.addListener("onLogin", (_: Connection, login: OnLogin) => {
            loggedIn = true;
            conn.currentSecret = login.secret;
            // The engine ends the editor's session with the change.
            logoutReason.value = "Your password is changed: log in with the new one.";
            conn.proto.users.request_password(user, password).catch(e => fail(String(e)));
        });
        conn.proto.auth.addListener("onLoginFailed", (_: Connection, f: { message: string }) => fail(f.message));
        conn.messageListeners.push((protocol, command, payload) => {
            if (protocol === "users" && command === "set") {
                settled = true;
                resolve();
                conn.close();
            } else if (protocol === "network" && command === "error")
                fail(loggedIn ? String(payload?.message) : "The old password is not right");
        });
        conn.addClosedListener(() => fail("The connection to the engine was lost"));
        conn.addOpenedListener(() => conn.proto.auth.request_login(user, old));
        conn.open();
    });
}
