#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Builds the Hakkas Desktop packages for this computer's architecture (packaging/README.md):
#
#   packaging/linux/build.sh          build/packages/hakkas-desktop{_…deb,-….rpm}
#
# Needs what ./build-debug.sh and emulators/build-debug.sh need, and dpkg-dev, rpm and curl.
# Node.js is fetched from nodejs.org once and checked against packaging/node.sha256.
set -euo pipefail
cd "$(dirname "$0")/../.."
root="$PWD" system=linux
. packaging/parts.sh

cmake -S . -B "$build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/usr -DCMAKE_EXE_LINKER_FLAGS=-s \
	-DHAKKAS_BUILD_TESTS=OFF -DHAKKAS_PACKAGE=ON -DHAKKAS_DESKTOP=ON \
	-DHAKKAS_DESKTOP_PARTS="$parts" -DHAKKAS_DESKTOP_VERSION="$version"
cmake --build "$build"

# What an older system lacks would stop hakkas from starting there (glibc_compat.h).
newest="$(objdump -T "$build/hakkas" | grep -oE 'GLIBC_[0-9.]+' | sort -Vu | tail -1)"
if [ "$(printf '%s\n' GLIBC_2.34 "$newest" | sort -V | tail -1)" != GLIBC_2.34 ]; then
	echo "hakkas needs $newest, later than 2.34: extend packaging/linux/glibc_compat.h" >&2
	exit 1
fi

rm -f "$out"/hakkas-desktop*
umask 022
pack() { cpack -G "$1" --config "$build/CPackConfig.cmake" -B "$build/$1" && mv "$build/$1"/hakkas-desktop[-_]* "$out"; }
pack DEB & deb=$!
pack RPM
wait $deb
ls -l "$out"
