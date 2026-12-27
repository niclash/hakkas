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
root="$PWD" build="$PWD/build/package" out="$PWD/build/packages" cache="$PWD/build/downloads"
parts="$build/parts"

case "$(uname -m)" in
x86_64) arch=x64 ;;
aarch64) arch=arm64 ;;
*) echo "No Node.js listed for $(uname -m) (packaging/node.sha256)" >&2; exit 1 ;;
esac

# The version: the project's when HEAD is its tag (v0.1.0), else one before it that grows with
# every commit.
version="$(sed -nE 's/^project\(hakkas VERSION ([0-9.]+).*/\1/p' CMakeLists.txt)"
if [ "$(git describe --tags --exact-match --dirty 2>/dev/null)" != "v$version" ]; then
	version="$version~$(git rev-list --count HEAD).g$(git rev-parse --short HEAD)"
	[ -z "$(git status --porcelain)" ] || version="$version.dirty"
fi

npm_build() {
	cd "$root/$1"
	if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
		npm ci --no-audit --no-fund
	fi
	npm run build
}
for project in frontend emulators/colibri emulators/ui; do
	(npm_build "$project")
done

mkdir -p "$parts" "$cache" "$out"
tarball="$(sed -nE "s/^[0-9a-f]+  (node-.*-linux-$arch\.tar\.xz)$/\1/p" packaging/node.sha256)"
node="${tarball%.tar.xz}"
if [ ! -f "$cache/$tarball" ]; then
	curl -fL --retry 3 -o "$cache/$tarball.part" "https://nodejs.org/dist/$(cut -d- -f2 <<<"$node")/$tarball"
	mv "$cache/$tarball.part" "$cache/$tarball"
fi
(cd "$cache" && grep "  $tarball\$" "$root/packaging/node.sha256" | sha256sum --check --quiet)
tar -xJf "$cache/$tarball" -C "$parts" --strip-components=2 "$node/bin/node"
tar -xJOf "$cache/$tarball" "$node/LICENSE" >"$parts/LICENSE.nodejs"
"$parts/node" packaging/desktop/notices.mjs "$root" >"$parts/THIRD-PARTY-NOTICES.txt"
"$parts/node" --test packaging/desktop/hakkas-desktop.test.mjs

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
