#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Installs the built .deb on this computer and tries it: the commands, then Hakkas Desktop with the
# thermostat running on the emulator; and the .rpm in a Fedora container, its commands only. For
# GitHub's machines (.github/workflows/linux.yml): it makes a user with a known password.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ "${CI:-}" = true ] || { echo "only for a machine that is thrown away (CI=true)" >&2; exit 1; }
conf="$HOME/.config/hakkas-desktop" data="$HOME/.local/share/hakkas-desktop"

sudo apt-get install -y ./build/packages/hakkas-desktop_*.deb >/dev/null
hakkas --version
colibri-emulator --version
hakkas-desktop --help >/dev/null

mkdir -p "$conf"
echo only-for-this-machine | hakkas --confdir "$conf" user add admin --role admin
[ "$(hakkas --confdir "$conf" user list)" = "admin admin" ]

hakkas-desktop --no-browser & pid=$!
for _ in $(seq 60); do
	[ -f "$conf/running.json" ] && break
	sleep 1
done
cat "$conf/running.json"
curl -fsS http://127.0.0.1:8080/ | grep -q '<div id="app"'
curl -fsS http://127.0.0.1:8090/ >/dev/null
ls "$data/graphs"
kill -TERM "$pid"
wait "$pid"
! pgrep -x hakkas
[ ! -f "$conf/running.json" ]
sudo apt-get remove -y hakkas-desktop >/dev/null
[ ! -e /usr/bin/hakkas ] && [ -f "$conf/users.json" ]

docker run --rm -v "$PWD/build/packages:/packages:ro" fedora:latest sh -ec \
	'dnf -y -q install /packages/*.rpm; hakkas --version; colibri-emulator --version; hakkas-desktop --help >/dev/null'
echo "Hakkas Desktop works on $(. /etc/os-release; echo "$PRETTY_NAME"), $(uname -m)"
