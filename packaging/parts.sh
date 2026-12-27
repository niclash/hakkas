# SPDX-License-Identifier: GPL-2.0-only
# For the systems' build.sh, which source it with $root (the repository) and $system (linux,
# darwin or win, as in Node.js' file names) set: builds the editor, the emulator and its page, fetches
# Node.js, and runs the launcher's tests. Sets $version, $parts, $build and $out.
build="$root/build/package" out="$root/build/packages" cache="$root/build/downloads"
parts="$build/parts"

case "$(uname -m)" in
x86_64) arch=x64 ;;
aarch64 | arm64) arch=arm64 ;;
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
archive="$(sed -nE "s/^[0-9a-f]+  (node-.*-$system-$arch\.(tar\.xz|zip))$/\1/p" packaging/node.sha256)"
node="${archive%.tar.xz}" node="${node%.zip}"
if [ ! -f "$cache/$archive" ]; then
	curl -fsSL --retry 3 -o "$cache/$archive.part" "https://nodejs.org/dist/$(cut -d- -f2 <<<"$node")/$archive"
	mv "$cache/$archive.part" "$cache/$archive"
fi
sha256=sha256sum
[ $system != darwin ] || sha256="shasum -a 256"      # its sha256sum has other options
(cd "$cache" && grep "  $archive\$" "$root/packaging/node.sha256" | $sha256 --check >/dev/null)
if [ $system = win ]; then
	tar="$SYSTEMROOT/System32/tar.exe"      # Windows' own reads zip files
	"$tar" -xf "$cache/$archive" -C "$parts" --strip-components=1 "$node/node.exe"
	"$tar" -xOf "$cache/$archive" "$node/LICENSE" >"$parts/LICENSE.nodejs"
else
	tar -xJf "$cache/$archive" -C "$parts" --strip-components=2 "$node/bin/node"
	tar -xJOf "$cache/$archive" "$node/LICENSE" >"$parts/LICENSE.nodejs"
fi
"$parts/node" packaging/desktop/notices.mjs "$root" >"$parts/THIRD-PARTY-NOTICES.txt"
"$parts/node" --test packaging/desktop/hakkas-desktop.test.mjs
