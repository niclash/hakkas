# SPDX-License-Identifier: GPL-2.0-only
# Copyright CurrentMakers
#
# The Zephyr build of Hakkas: the same core sources as the POSIX build
# (cmake/HakkasSources.cmake) with the Zephyr PAL, as one Zephyr library.

if(CONFIG_HAKKAS)
  set(HAKKAS_ROOT ${CMAKE_CURRENT_LIST_DIR}/..)
  include(${HAKKAS_ROOT}/cmake/HakkasSources.cmake)

  # hakkas_version.h, as cmake/HakkasVersion.cmake makes it: the project
  # version from the top-level CMakeLists.txt plus `git describe`.
  file(STRINGS ${HAKKAS_ROOT}/CMakeLists.txt _hakkas_project REGEX "^project\\(hakkas VERSION")
  string(REGEX REPLACE ".*VERSION ([0-9.]+).*" "\\1" HAKKAS_VERSION_STRING "${_hakkas_project}")
  find_package(Git QUIET)
  if(GIT_FOUND)
    execute_process(
      COMMAND ${GIT_EXECUTABLE} describe --always --dirty
      WORKING_DIRECTORY ${HAKKAS_ROOT}
      OUTPUT_VARIABLE _hakkas_git_describe
      OUTPUT_STRIP_TRAILING_WHITESPACE
      ERROR_QUIET
      RESULT_VARIABLE _hakkas_git_result)
    if(_hakkas_git_result EQUAL 0 AND _hakkas_git_describe)
      string(APPEND HAKKAS_VERSION_STRING "+${_hakkas_git_describe}")
    endif()
  endif()
  set(HAKKAS_GENERATED_DIR ${CMAKE_CURRENT_BINARY_DIR}/generated)
  configure_file(${HAKKAS_ROOT}/cmake/hakkas_version.h.in
                 ${HAKKAS_GENERATED_DIR}/hakkas_version.h @ONLY)

  zephyr_library_named(hakkas)
  zephyr_library_sources(
    ${HAKKAS_CORE_SOURCES}
    ${HAKKAS_THIRD_PARTY_SOURCES}
    ${HAKKAS_ZEPHYR_PAL_SOURCES}
  )
  # The application includes hakkas.h and system/config.h (src/ on the path);
  # the third-party headers stay private to the library, so hakkas' mbedTLS
  # subset never meets Zephyr's own.
  zephyr_include_directories(${HAKKAS_SOURCE_ROOT})
  zephyr_library_include_directories(${HAKKAS_THIRD_PARTY_INCLUDE_DIRS} ${HAKKAS_GENERATED_DIR})
  # The queue capacity sets a struct size in a public header (graphs/
  # work_queue.h), so every translation unit must agree on it.
  zephyr_compile_definitions(HAKKAS_QUEUE_CAPACITY=${CONFIG_HAKKAS_QUEUE_CAPACITY})
  zephyr_library_compile_definitions(
    ${HAKKAS_THIRD_PARTY_DEFINITIONS}
    WS_OUT_BUFFER_SIZE=${CONFIG_HAKKAS_WS_OUT_BUFFER_SIZE}
    HTTP_HEAD_MAX=${CONFIG_HAKKAS_HTTP_HEAD_MAX}
    WEB_OUT_CAP=${CONFIG_HAKKAS_WEB_OUT_CAP}
    PAL_HANDOFF_CAPACITY=${CONFIG_HAKKAS_HANDOFF_CAPACITY}
  )
endif()
