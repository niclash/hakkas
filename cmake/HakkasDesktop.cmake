# SPDX-License-Identifier: GPL-2.0-only
# The Hakkas Desktop package (packaging/README.md): hakkas and its editor (installed by
# HAKKAS_PACKAGE), the Colibri emulator, the Node.js it runs on, and the launcher that starts them.
# packaging/<system>/build.sh builds the parts and passes HAKKAS_DESKTOP_PARTS, the directory with
# what is not in the source tree: node, LICENSE.nodejs, THIRD-PARTY-NOTICES.txt.

target_compile_options(hakkas_compile_options INTERFACE
  "-ffile-prefix-map=${PROJECT_SOURCE_DIR}/=")      # no path of the build computer in the program
if(NOT APPLE AND NOT WIN32)
  target_compile_options(hakkas_compile_options INTERFACE
    "SHELL:-include ${PROJECT_SOURCE_DIR}/packaging/linux/glibc_compat.h")
endif()

set(_desktop lib/hakkas-desktop)      # not lib64 or lib/<arch>: the launchers name it
set(_packaging ${PROJECT_SOURCE_DIR}/packaging)
set(_emulators ${PROJECT_SOURCE_DIR}/emulators)

install(PROGRAMS ${HAKKAS_DESKTOP_PARTS}/node${CMAKE_EXECUTABLE_SUFFIX} DESTINATION ${_desktop})
install(FILES ${_packaging}/desktop/hakkas-desktop.mjs DESTINATION ${_desktop})
install(DIRECTORY ${PROJECT_SOURCE_DIR}/examples/thermostat ${PROJECT_SOURCE_DIR}/examples/heating-circuit
  ${PROJECT_SOURCE_DIR}/examples/ahu DESTINATION ${_desktop}/examples)
install(FILES ${_emulators}/colibri/package.json DESTINATION ${_desktop}/emulators/colibri)
install(DIRECTORY ${_emulators}/colibri/dist ${_emulators}/colibri/data DESTINATION ${_desktop}/emulators/colibri)
install(DIRECTORY ${_emulators}/colibri/node_modules/ws DESTINATION ${_desktop}/emulators/colibri/node_modules)
install(DIRECTORY ${_emulators}/ui/dist DESTINATION ${_desktop}/emulators/ui)
if(WIN32)
  add_executable(hakkas-desktop ${_packaging}/windows/launch.c ${_packaging}/windows/launch.rc)
  target_compile_definitions(hakkas-desktop PRIVATE SCRIPT=L"hakkas-desktop.mjs")
  add_executable(colibri-emulator ${_packaging}/windows/launch.c ${_packaging}/windows/launch.rc)
  target_compile_definitions(colibri-emulator PRIVATE [[SCRIPT=L"emulators\\colibri\\dist\\main.js"]])
  foreach(_launcher hakkas-desktop colibri-emulator)
    target_link_libraries(${_launcher} PRIVATE hakkas_compile_options)
    install(TARGETS ${_launcher} RUNTIME DESTINATION bin)
  endforeach()
else()
  install(PROGRAMS ${_packaging}/desktop/hakkas-desktop.sh DESTINATION bin RENAME hakkas-desktop)
  install(PROGRAMS ${_packaging}/desktop/colibri-emulator.sh DESTINATION bin RENAME colibri-emulator)
endif()
install(FILES ${PROJECT_SOURCE_DIR}/LICENSE ${_packaging}/desktop/copyright ${HAKKAS_DESKTOP_PARTS}/LICENSE.nodejs
  ${HAKKAS_DESKTOP_PARTS}/THIRD-PARTY-NOTICES.txt DESTINATION share/doc/hakkas-desktop)

if(APPLE OR WIN32)
  return()      # packaging/<system>/build.sh makes the installer from these files
endif()

install(FILES ${_packaging}/linux/hakkas-desktop.desktop DESTINATION share/applications)
install(FILES ${PROJECT_SOURCE_DIR}/frontend/src/assets/logo.svg
  DESTINATION share/icons/hicolor/scalable/apps RENAME hakkas-desktop.svg)

set(CPACK_PACKAGE_NAME hakkas-desktop)
set(CPACK_PACKAGE_VENDOR CurrentMakers)
set(CPACK_PACKAGE_CONTACT CurrentMakers)
set(CPACK_PACKAGE_HOMEPAGE_URL https://currentmakers.com/)
set(CPACK_PACKAGE_VERSION ${HAKKAS_DESKTOP_VERSION})
set(CPACK_PACKAGE_DESCRIPTION_SUMMARY "Flow-based programming for Colibri controllers, with an emulator")
set(CPACK_PACKAGE_DESCRIPTION "Hakkas runs programs drawn as blocks and connections in the browser. This package has the
engine, its editor and the Colibri emulator, which stands in for a controller's inputs and outputs.")
set(CPACK_PACKAGING_INSTALL_PREFIX /usr)
set(CPACK_GENERATOR DEB RPM)

set(CPACK_DEBIAN_FILE_NAME DEB-DEFAULT)
set(CPACK_DEBIAN_PACKAGE_SECTION devel)
set(CPACK_DEBIAN_PACKAGE_SHLIBDEPS ON)
set(CPACK_DEBIAN_PACKAGE_RECOMMENDS xdg-utils)
set(CPACK_DEBIAN_COMPRESSION_TYPE xz)

set(CPACK_RPM_FILE_NAME RPM-DEFAULT)
set(CPACK_RPM_PACKAGE_LICENSE "GPL-2.0-only AND Apache-2.0 AND BSD-2-Clause AND BSD-3-Clause AND ISC AND MIT")
set(CPACK_RPM_PACKAGE_GROUP Development/Tools)
set(CPACK_RPM_PACKAGE_SUGGESTS xdg-utils)
# The files as they are: Node.js unstripped, no build-id links beside another package's; and not
# the build computer's name.
set(CPACK_RPM_SPEC_MORE_DEFINE "%define __os_install_post %{nil}\n%define debug_package %{nil}\n%define _build_id_links none\n%define _buildhost localhost")
set(CPACK_RPM_PACKAGE_DESCRIPTION "${CPACK_PACKAGE_DESCRIPTION}")
set(CPACK_RPM_EXCLUDE_FROM_AUTO_FILELIST_ADDITION /usr/share/applications /usr/share/icons /usr/share/icons/hicolor
  /usr/share/icons/hicolor/scalable /usr/share/icons/hicolor/scalable/apps /usr/share/doc)
include(CPack)
