#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Builds the Hakkas Desktop installer for this Mac's processor (packaging/README.md):
#
#   packaging/macos/build.sh          build/packages/hakkas-desktop-<version>-{arm64,x86_64}.pkg
#
# Needs the Xcode command line tools, CMake, Ninja and Node.js 24. The Node.js in the package is
# fetched from nodejs.org once and checked against packaging/node.sha256.
set -euo pipefail
cd "$(dirname "$0")/../.."
root="$PWD" system=darwin
. packaging/parts.sh

minimum=13.5      # the oldest macOS that this Node.js runs on
app="/Applications/Hakkas Desktop.app"
id=com.currentmakers.hakkas-desktop
stage="$build/root"

cmake -S . -B "$build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_DEPLOYMENT_TARGET=$minimum \
	-DCMAKE_INSTALL_PREFIX="$app/Contents/Resources" \
	-DHAKKAS_BUILD_TESTS=OFF -DHAKKAS_PACKAGE=ON -DHAKKAS_DESKTOP=ON \
	-DHAKKAS_DESKTOP_PARTS="$parts" -DHAKKAS_DESKTOP_VERSION="$version"
cmake --build "$build"

# The app holds everything; the commands in /usr/local/bin are links into it.
rm -rf "$stage" "$out"/hakkas-desktop*.pkg
umask 022
DESTDIR="$stage" cmake --install "$build" >/dev/null
contents="$stage$app/Contents"
mkdir -p "$contents/MacOS" "$stage/usr/local/bin"
sed -e "s/@VERSION@/${version%%~*}/" -e "s/@BUILD@/$(git rev-list --count HEAD)/" -e "s/@MINIMUM@/$minimum/" \
	-e "s/@ARCH@/$(uname -m)/" packaging/macos/Info.plist >"$contents/Info.plist"
plutil -lint -s "$contents/Info.plist"
install -m 755 packaging/macos/app.sh "$contents/MacOS/hakkas-desktop"
install -m 644 packaging/macos/hakkas-desktop.icns "$contents/Resources/"
for command in hakkas hakkas-desktop colibri-emulator; do
	ln -s "$app/Contents/Resources/bin/$command" "$stage/usr/local/bin/$command"
done

# Not relocatable: the links and the editor's place in hakkas name the app's.
pkgbuild --analyze --root "$stage" "$build/components.plist" >/dev/null
plutil -replace 0.BundleIsRelocatable -bool NO "$build/components.plist"
pkgbuild --root "$stage" --component-plist "$build/components.plist" --identifier "$id" \
	--version "$version" --install-location / "$build/hakkas-desktop.pkg"
sed -e "s/@VERSION@/$version/" -e "s/@MINIMUM@/$minimum/" -e "s/@ARCH@/$(uname -m)/" \
	packaging/macos/distribution.xml >"$build/distribution.xml"
productbuild --distribution "$build/distribution.xml" --package-path "$build" \
	"$out/hakkas-desktop-$version-$(uname -m).pkg"
ls -l "$out"
