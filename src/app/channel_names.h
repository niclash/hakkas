/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * The user's names of the environment's channels (04 §1 "Channel names",
 * 02 §3.7, plan task 69): what is connected to a channel, e.g. "Boiler
 * temperature" for io1-ai[2]. For display only: nothing the engine does
 * depends on them.
 *
 * They are kept in <datadir>/channel_names.json, written at every change:
 * {"names": [{"env": "<port id>", "index": <1..>, "name": "<name>"}, ...]},
 * index only for an addressable port's channel.
 *
 * A name belongs to the port id and index, whatever module is there: one
 * whose channel the environment does not have now is kept, and shows again
 * when the channel is back.
 *
 * Threading: engine thread only.
 */
#ifndef HAKKAS_APP_CHANNEL_NAMES_H
#define HAKKAS_APP_CHANNEL_NAMES_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "app/graph_files.h"

/* The file's name in datadir. */
#define CHANNEL_NAMES_FILE_NAME "channel_names.json"

/* The longest name, in bytes. */
#define CHANNEL_NAME_MAX 64

/* The largest file that is read, in bytes. A port's build may define it. */
#ifndef HAKKAS_CHANNEL_NAMES_FILE_MAX
#define HAKKAS_CHANNEL_NAMES_FILE_MAX (64 * 1024)
#endif

typedef struct {
	char *env; /* the environment port's id, owned */
	uint32_t index; /* 0 for a port that is not addressable */
	char *name; /* never empty, owned */
} ChannelName;

typedef struct {
	ChannelName *names; /* in the order they were first given */
	size_t count;
} ChannelNames;

/* Whether name may be a channel's: at most CHANNEL_NAME_MAX bytes and no
 * control characters. "" (no name) may. */
bool channel_name_valid(const char *name);

/* Read the file into names, which must be empty. A missing file is no names;
 * one not of the form is logged as a warning and gives none; a wrong entry is
 * logged and skipped. */
void channel_names_load(ChannelNames *names, const GraphFiles *gf);

/* Write the file, or remove it without names. GRAPH_FILES_ERR_* (logged) on
 * failure. */
enum graph_files_status channel_names_save(const ChannelNames *names, const GraphFiles *gf);

/* Name channel index of port env (a valid name); "" removes its name. False
 * without memory: nothing changed. */
bool channel_names_set(ChannelNames *names, const char *env, uint32_t index, const char *name);

/* The channel's name, or NULL. */
const char *channel_names_get(const ChannelNames *names, const char *env, uint32_t index);

void channel_names_free(ChannelNames *names);

#endif
