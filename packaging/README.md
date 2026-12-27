# Packages: Hakkas Desktop

One package with everything to write and try programs without a controller: hakkas, its editor, the
Colibri emulator and the Node.js the emulator runs on. *Hakkas Desktop* in the menu (or
`hakkas-desktop`) starts them, connects them and opens the browser.

| System | State |
|---|---|
| Debian, Ubuntu (`.deb`) and Fedora, RHEL (`.rpm`), x86_64 | `packaging/linux/build.sh` |
| the same on arm64 | the same script, on an arm64 computer |
| macOS 13.5 or later (`.pkg`), Apple silicon and Intel | `packaging/macos/build.sh` |
| Windows 10 (1903) or later (`.exe`), x86_64 | `packaging/windows/build.sh` |

**The newest of each** is on the page [Alpha](https://github.com/niclash/hakkas/releases/tag/alpha) of the
repository, for anyone. Every push to `main` that changes the code makes GitHub build, test, install
and try them all (`.github/workflows/packages.yml`); when all of them pass, they replace the ones on
that page (`.github/release-alpha.sh`), and its tag `alpha` moves to their commit.

## Building

```sh
packaging/linux/build.sh           # into build/packages/; on the others, macos/ and windows/build.sh
```

It needs what the development builds need (`docs/building.md`), and on Linux `dpkg-dev`, `rpm` and
`curl`, on a Mac the Xcode command line tools, on
Windows Git Bash, Inno Setup 6 and MinGW-w64 (UCRT). It makes the packages for the computer's own
architecture. `parts.sh` is what the scripts share.

A run's own packages, also when another system failed, are under *Actions* → *Packages* → the run →
*Artifacts*, for anyone logged in to GitHub, for 90 days.

- **Node.js** is the official build, fetched once from nodejs.org into `build/downloads/` and
  checked against `node.sha256`. To update it, put the new release's lines there.
- **The version** is the project's (`CMakeLists.txt`) when the commit has its tag (`v0.1.0`), else
  `0.1.0~<commits>.g<commit>`, which any package manager takes as older than `0.1.0`.
- **Older systems**: the packages need glibc 2.34 (Debian 12, Ubuntu 22.04, RHEL 9) wherever they
  are built (`linux/glibc_compat.h`); the script stops if hakkas needs a later one.
- **Licences**: `THIRD-PARTY-NOTICES.txt` is made from what is in the package
  (`desktop/notices.mjs`). Hakkas' own is GPL-2.0-only: whoever gets a package must be able to get
  its source too.
- The packages are not signed yet (`docs/plan.md`, tasks 106 to 108).

## Installing

```sh
sudo apt install ./build/packages/hakkas-desktop_*.deb        # Debian, Ubuntu
sudo dnf install ./build/packages/hakkas-desktop-*.rpm        # Fedora, RHEL
```

**macOS**: open the `.pkg`. It is not signed, so macOS refuses it the first time: then choose
*System Settings* → *Privacy & Security* → *Open Anyway*. Or in Terminal, without that question:
`sudo installer -pkg hakkas-desktop-….pkg -target /`. To remove it:

```sh
sudo rm -r "/Applications/Hakkas Desktop.app" /usr/local/bin/{hakkas,hakkas-desktop,colibri-emulator}
sudo pkgutil --forget com.currentmakers.hakkas-desktop
```

**Windows**: run the `.exe`. It is not signed, so Windows warns first: *More info* → *Run anyway*. It
installs for the user, without administrator's rights, unless told otherwise. Remove it under
*Settings* → *Apps*. The user's files stay, in all cases.

## What is where

| Path | What |
|---|---|
| `/usr/bin/hakkas-desktop`, `hakkas`, `colibri-emulator` | the commands |
| `/usr/share/hakkas/web` | the editor |
| `/usr/lib/hakkas-desktop/` | the launcher (`desktop/hakkas-desktop.mjs`), Node.js, the emulator, the examples |
| macOS: `/Applications/Hakkas Desktop.app` | all of the above, in `Contents/Resources/{bin,share,lib}`; the commands are links in `/usr/local/bin` |
| Windows: `%LOCALAPPDATA%\Programs\Hakkas Desktop` | the same, in `bin`, `share` and `lib`; `bin` is added to the PATH |
| `~/.config/hakkas-desktop/` | the user's `hakkas.json` and `users.json` |
| `~/.local/share/hakkas-desktop/` | the user's processes |
| `~/.local/share/colibri-emulator/` | the emulated controllers, shared with an emulator started by hand |
| Windows: `%APPDATA%\hakkas-desktop`, `%LOCALAPPDATA%\hakkas-desktop`, `%LOCALAPPDATA%\colibri-emulator` | these three |

The first start asks for a user, since no password comes with the package, and puts the thermostat
example in place. Only this computer can reach it, unless `host` in `hakkas.json` is changed.

The launcher finds everything from its own place, so the unpacked package runs anywhere. Its tests:
`node --test packaging/desktop/hakkas-desktop.test.mjs` (the build runs them).
