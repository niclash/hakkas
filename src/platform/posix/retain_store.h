/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * The POSIX store of retained values (05 §2.4, hakkas_retain.h): a file of
 * HAKKAS_RETAIN_AREA_SIZE bytes, written in place.
 */
#ifndef HAKKAS_PLATFORM_POSIX_RETAIN_STORE_H
#define HAKKAS_PLATFORM_POSIX_RETAIN_STORE_H

#include <stdbool.h>

#include "hakkas_retain.h"

/* The file's name in datadir. */
#define POSIX_RETAIN_FILE_NAME "retained.bin"

/* Open (create if missing) the file at path and make store use it. False
 * (logged) on failure. */
bool posix_retain_store_open(const char *path, HakkasRetainStore *store);

/* Close it, once the runtime is destroyed. */
void posix_retain_store_close(HakkasRetainStore *store);

#endif
