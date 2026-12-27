# The live demo

Hakkas on the web, for visitors of currentmakers.com: plan phase 16. Two levels:

1. **The shared controller**: a Colibri 8 with analog and digital inputs and outputs and three processes (`example/`).
   Everybody logs in as `demo` / `hakkas-demo`, with the role *programmer*. It starts afresh every two hours, when nobody
   has used it for half an hour, and by its *Start afresh* button when only one visitor is there.
2. **One's own controller**: the visitor puts modules in the slots of a Colibri 8, and gets it with no processes, as its
   administrator. Its address cannot be guessed, and only the visitor's browser knows it. It is kept for a week. Without
   visitors for half an hour it is stopped, and started again from what was saved when its visitor returns.

Accounts with permanent controllers (level 3, task 104) are for later.

## Trying it here

With hakkas (debug), the editor and both parts of the emulator built, and `bubblewrap` installed:

    node demo/gateway.mjs demo/dev.json         # http://127.0.0.1:8300/demo/
    node --test demo/demo.test.mjs              # about 20 s; HAKKAS_DEMO_SANDBOX=0 without bubblewrap

## How it works

    browser ── https ── Apache ── gateway.mjs ─┬─ Unix sockets ─ sandbox: instance.mjs (the emulator) + hakkas
                                               ├─ …                       one for each controller in use
                                               └─ …

- `gateway.mjs` serves the pages, the editor and the emulator's page itself, and passes only the two WebSockets on: the
  editor's (`i/<id>/editor/ws`) and the emulator's (`i/<id>/emulator/control`).
- `instances.mjs` makes, starts, stops, resets and removes the controllers, in `<state>/instances/<id>/`.
- `instance.mjs` runs inside the sandbox.
- The editor is the released one. It connects to its page's port + 1 (spec 02), which visitors cannot reach, so the gateway
  adds a few lines to its page that send the WebSocket to `ws` beside the page. The messages are unchanged.

## What keeps it safe

- Each controller runs in **bubblewrap**: no network, no other processes, no privileges, the system read only, and only its
  own files writable.
- As a service, each has a **control group**: 220 MB of memory, 30 % of a CPU, 60 processes. Files are at most 2 MB each and
  10 MB together.
- The shared controller's configuration is **read only**: nobody can change the password or the users.
- **Limits for each address** (for IPv6, each /64 network): 2 controllers at a time, 6 a day, 12 connections. In all, 60
  controllers, 20 of them running; an idle one makes room. The address itself is never stored, only a keyed hash of it,
  for as long as the controller exists.
- hakkas' own limits on failed logins work for each visitor: the gateway connects from a loopback address made from theirs.
- WebSockets and changes are taken from the site's own pages only (`origins`), and a Content-Security-Policy keeps foreign
  scripts out.

What it does not prevent: on the shared controller, visitors can spoil each other's work, and someone who stays connected
keeps *Start afresh* from the others until its two hours are over. `systemctl restart hakkas-demo` resets it at once.

## On the server

Debian 12 or newer, with Apache 2.4.47 or newer. The Ansible role `hakkas_demo` in the `infra` repository does this:

1. Install `bubblewrap` and the `hakkas-desktop` package from the release page Alpha.
2. Copy this directory to `/usr/lib/hakkas-demo`, `hakkas-demo.json` to `/etc`, and `hakkas-demo.service` to
   `/etc/systemd/system`; make the system user `hakkas-demo`; enable and start the service.
3. Put `apache.conf`'s line into the site.

The settings, with their defaults, are at the top of `gateway.mjs`; `/etc/hakkas-demo.json` holds those that differ.
