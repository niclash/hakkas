#!/bin/sh
# The Colibri emulator alone, with the Node.js of the package.
lib="$(dirname "$(readlink -f "$0")")/../lib/hakkas-desktop"
exec "$lib/node" "$lib/emulators/colibri/dist/main.js" "$@"
