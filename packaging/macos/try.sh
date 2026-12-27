#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Installs the built package on this Mac and tries it: the commands, then the app as a user opens
# it, with the thermostat running on the emulator. For GitHub's machines (.github/workflows/):
# it makes a user with a known password, and removes Hakkas Desktop's files of this user first.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ "${CI:-}" = true ] || { echo "only for a machine that is thrown away (CI=true)" >&2; exit 1; }
conf="$HOME/.config/hakkas-desktop" data="$HOME/.local/share/hakkas-desktop"
rm -rf "$conf" "$data"

sudo installer -pkg build/packages/hakkas-desktop-*.pkg -target /
hakkas --version
colibri-emulator --version
hakkas-desktop --help >/dev/null
[ "$(otool -L "$(readlink /usr/local/bin/hakkas)" | grep -cv -e : -e /usr/lib/)" = 0 ]      # only the system's libraries

# The user first, as there is no one to ask.
mkdir -p "$conf"
expect <<-'END'
	spawn hakkas --confdir $env(HOME)/.config/hakkas-desktop user add admin --role admin
	set timeout 20
	expect -re {[Pp]assword.*: } { sleep 1; send "only-for-this-machine\r" }
	expect -re {:\s*$} { sleep 1; send "only-for-this-machine\r" }
	expect eof
	exit [lindex [wait] 3]
END
[ "$(hakkas --confdir "$conf" user list)" = "admin admin" ]

open "/Applications/Hakkas Desktop.app"
for _ in $(seq 60); do
	[ -f "$conf/running.json" ] && break
	sleep 1
done
cat "$conf/running.json"
grep -v secret "$conf/hakkas.json"
curl -fsS http://127.0.0.1:8080/ | grep -q '<div id="app"'
curl -fsS http://127.0.0.1:8090/ >/dev/null
ls "$data/graphs"

# It stops as it does with Ctrl+C.
pid="$(plutil -extract pid raw -o - "$conf/running.json")"
kill -INT "$pid"
for _ in $(seq 20); do
	kill -0 "$pid" 2>/dev/null || break
	sleep 1
done
! pgrep -x hakkas
[ ! -f "$conf/running.json" ]
echo "Hakkas Desktop works on $(sw_vers -productVersion), $(uname -m)"
