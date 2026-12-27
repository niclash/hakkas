# Packages: Hakkas Desktop

One package with everything to write and try programs without a controller: hakkas, its editor, the
Colibri emulator and the Node.js the emulator runs on. *Hakkas Desktop* in the menu (or
`hakkas-desktop`) starts them, connects them and opens the browser.

| System | State |
|---|---|
| Debian, Ubuntu (`.deb`) and Fedora, RHEL (`.rpm`), x86_64 | `packaging/linux/build.sh` |
| the same on arm64 | the same script, on an arm64 computer (not tried yet) |
| macOS, Windows | to do (`docs/plan.md`, tasks 98 and 99) |

## Building

```sh
packaging/linux/build.sh           # into build/packages/
```

It needs what the development builds need (`docs/building.md`), and `dpkg-dev`, `rpm` and `curl`.
It makes both packages for the computer's own architecture.

- **Node.js** is the official build, fetched once from nodejs.org into `build/downloads/` and
  checked against `node.sha256`. To update it, put the new release's lines there.
- **The version** is the project's (`CMakeLists.txt`) when the commit has its tag (`v0.1.0`), else
  `0.1.0~<commits>.g<commit>`, which any package manager takes as older than `0.1.0`.
- **Older systems**: the packages need glibc 2.34 (Debian 12, Ubuntu 22.04, RHEL 9) wherever they
  are built (`linux/glibc_compat.h`); the script stops if hakkas needs a later one.
- **Licences**: `THIRD-PARTY-NOTICES.txt` is made from what is in the package
  (`desktop/notices.mjs`). Hakkas' own is GPL-2.0-only: whoever gets a package must be able to get
  its source too.
- The packages are not signed yet (`docs/plan.md`, task 106).

## Installing

```sh
sudo apt install ./build/packages/hakkas-desktop_*.deb        # Debian, Ubuntu
sudo dnf install ./build/packages/hakkas-desktop-*.rpm        # Fedora, RHEL
```

## What is where

| Path | What |
|---|---|
| `/usr/bin/hakkas-desktop`, `hakkas`, `colibri-emulator` | the commands |
| `/usr/share/hakkas/web` | the editor |
| `/usr/lib/hakkas-desktop/` | the launcher (`desktop/hakkas-desktop.mjs`), Node.js, the emulator, the examples |
| `~/.config/hakkas-desktop/` | the user's `hakkas.json` and `users.json` |
| `~/.local/share/hakkas-desktop/` | the user's processes |
| `~/.local/share/colibri-emulator/` | the emulated controllers, shared with an emulator started by hand |

The first start asks for a user, since no password comes with the package, and puts the thermostat
example in place. Only this computer can reach it, unless `host` in `hakkas.json` is changed.

The launcher finds everything from its own place, so the unpacked package runs anywhere. Its tests:
`node --test packaging/desktop/hakkas-desktop.test.mjs` (the build runs them).
