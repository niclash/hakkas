/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * The map of retained values (05 §2.4, graphs/retain.h): which block each
 * ring of the store belongs to, <datadir>/retained.json.
 *
 * The form: {"rings": [{"process": "<id>", "block": ["<name>", ...],
 * "ring": <number>}, ...]}. "block" is the block's name, after those of the
 * composite instances it is in.
 *
 * It is read at startup, before any process is loaded. A file that is
 * missing keeps nothing; one that is not of this form is logged as a warning
 * and keeps nothing; a wrong entry is logged and skipped. Nothing here ever
 * refuses startup.
 *
 * Threading: engine-thread only.
 */
#ifndef HAKKAS_APP_RETAINED_FILE_H
#define HAKKAS_APP_RETAINED_FILE_H

#include "app/graph_files.h"

/* The file's name in datadir. */
#define RETAINED_FILE_NAME "retained.json"

/* The largest map that is read, in bytes: 512 entries with names of a usual
 * length. A port's build may define it. */
#ifndef HAKKAS_RETAINED_FILE_MAX
#define HAKKAS_RETAINED_FILE_MAX (128 * 1024)
#endif

/* Read the map into the runtime's retained values, and each value from the
 * store. */
void retained_file_load(const GraphFiles *gf);

/* Write the map, or remove the file if no saved process retains a value.
 * GRAPH_FILES_ERR_* (logged) on failure. */
enum graph_files_status retained_file_save(const GraphFiles *gf);

#endif
