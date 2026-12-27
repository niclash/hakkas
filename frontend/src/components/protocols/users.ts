// SPDX-License-Identifier: GPL-2.0-only
import {Connection} from "@/components/protocols/websocket";
import {wrapPassword} from "@/components/protocols/scram";

export const ROLES = ["viewer", "operator", "programmer", "admin"] as const;

export interface User {
    user: string;
    role: string;
}

// The users of the engine (02 §3.9). list and remove, and set for others, are an admin's.
export class UsersProtocol {
    private connection: Connection;
    listeners: {
        onUsers: ((users: User[]) => void)[],
        onSet: ((user: User) => void)[],
        onRemove: ((user: string) => void)[],
    } = {onUsers: [], onSet: [], onRemove: []};

    constructor(connection: Connection) {
        this.connection = connection;
    }

    execute(command: string, payload: any) {
        switch (command) {
            case "users": this.listeners.onUsers.forEach(l => l(payload.users)); break;
            case "set": this.listeners.onSet.forEach(l => l({user: payload.user, role: payload.role})); break;
            case "remove": this.listeners.onRemove.forEach(l => l(payload.user)); break;
        }
    }

    request_list() {
        this.connection.send({protocol: "users", command: "list", payload: {}});
    }

    request_remove(user: string) {
        this.connection.send({protocol: "users", command: "remove", payload: {user}});
    }

    request_role(user: string, role: string) {
        this.connection.send({protocol: "users", command: "set", payload: {user, role}});
    }

    // A new password, and for a new user the role. The password itself is never sent.
    async request_password(user: string, password: string, role?: string) {
        const key = this.connection.sessionKey, secret = this.connection.currentSecret;
        if (key === undefined || secret === undefined)
            throw new Error("Not logged in");
        const credentials = await wrapPassword(key, secret, user, role ?? "", password);
        this.connection.send({protocol: "users", command: "set",
            payload: role !== undefined ? {user, role, credentials} : {user, credentials}});
    }
}
