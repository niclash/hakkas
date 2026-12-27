# Building Hakkas

Which build, and where it is described in full:

| To | Do | More |
|---|---|---|
| work on Hakkas on this computer | "Desktop, for development" below | [README](../README.md) |
| make the installable desktop packages | `packaging/linux/build.sh`, `packaging/macos/build.sh` on a Mac, `packaging/windows/build.sh` on Windows | [packaging](../packaging/README.md) |
| make a Colibri's firmware, with Hakkas and Lua | "Firmware" below | `colibri-manifest/CLAUDE.md`, `colibri-runtime/README.md` |

## Firmware: Zephyr with Hakkas and Lua

The firmware is `colibri-runtime`, in the west workspace this repository is part of. It always
contains both: Hakkas as a Zephyr module (`CONFIG_HAKKAS`), Lua from its own sources. From the
workspace's root, for the bench (an MCU6 on a Colibri 8 without the carrier's flash):

```sh
source .venv/bin/activate
west build -p -b colibri_mcu6 --shield "colibri_carrier colibri_carrier_noflash colibri_comm_ethernet" colibri-runtime
west flash -r stm32cubeprogrammer
```

The other MCU modules are the boards `colibri_mcu2` and `colibri_mcu7/rp2350a/m33`.

The editor is not in the firmware: it is files in the board's flash. This builds and uploads it
(in `colibri-runtime/`; the board's address is in the script's options):

```sh
python tools/provision.py --build frontend
```

Flash and upload together when the editor needs something new in the firmware. Flashing restarts
the board, and unsaved processes are lost.

## Desktop, for development: Hakkas and the emulator

Needs CMake 3.25, Ninja, gcc and Node.js 24. In this repository:

```sh
./build-debug.sh                           # Hakkas and its editor, into dist-debug/
(cd emulators && ./build-debug.sh)         # the Colibri emulator and its page
(cd emulators && ./run-debug.sh)           # the emulator first: it prints its socket's path
./dist-debug/run-debug.sh                  # Hakkas, in another terminal
```

Put the line the emulator prints into `dist-debug/conf/hakkas.json`. The User's Manual's
Appendix D goes on from there. The tests are in the [README](../README.md).
