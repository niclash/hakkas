/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Retained values (05 §2.4): the one value (a number or a bool) a block of a
 * type with a retain input keeps over a stop and a power cut.
 *
 * A block's compute asks for it (block_ctx_retain, graphs/block_type.h); the
 * block runtime passes the request on (retain_note), which only updates RAM.
 * The engine loop writes what is due (retain_run), each value at most once
 * per interval. The kept value is given to the block's START compute
 * (retain_kept).
 *
 * The store (hakkas_retain.h) is divided into rings of RETAIN_RING_SIZE
 * bytes, one per value, each with RETAIN_RECORDS records written in turn, so
 * that a value that changes all the time does not wear out one place, and a
 * write cut short by a power cut leaves the previous record. A record:
 *
 *   0-7    the value, little-endian: an f64, or 0/1 for a bool
 *   8      sequence number, modulo 256
 *   9      kind: 1 number, 2 bool
 *   10-11  CRC-16 (CCITT, initial 0xFFFF) of bytes 0-9 and the ring's number
 *          (u16), little-endian
 *
 * Which block a ring belongs to is the map, <datadir>/retained.json
 * (app/retained_file.h). It describes the saved processes: an entry has the
 * names (process id, block path) its block had when its process was last
 * saved. An entry of a block that was never saved is only in RAM, and so is
 * its value. retain_commit brings a process's entries up to date when it is
 * saved; it frees those whose block is gone or no longer retains. A ring is
 * overwritten, and the store flushed, before the map names its new owner.
 *
 * A live entry follows its block by pointer, so a rename or a change of the
 * process needs no action here.
 *
 * Naming: functions are prefixed retain_. (The "retained" connections and
 * ports of a graph, graph_retained.c, are something else: 05 §2.2.)
 *
 * Every function taking a Retain * accepts NULL (a runtime without retained
 * values: tests, the command line's topology) and does nothing.
 *
 * Threading: engine-thread only (01 §3.2), no locking.
 */
#ifndef HAKKAS_GRAPHS_RETAIN_H
#define HAKKAS_GRAPHS_RETAIN_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "graphs/linkable.h"
#include "hakkas_retain.h"

#define RETAIN_RING_SIZE 64
#define RETAIN_RECORD_SIZE 12
#define RETAIN_RECORDS 5

/* retain_timeout_ms when nothing is waiting to be written. */
#define RETAIN_NO_TIMEOUT UINT64_MAX

typedef struct Block Block;
typedef struct Graph Graph;
typedef struct Retain Retain;

typedef struct RetainEntry RetainEntry;
struct RetainEntry {
	RetainEntry *next;
	uint32_t ring;
	Block *block; /* the live block, or NULL */
	/* The names in the map, owned; process NULL: not saved yet. path is
	 * depth names, each with its NUL, one after the other: the block's,
	 * after those of the composite instances it is in. */
	char *process;
	char *path;
	size_t path_len;
	uint32_t depth;
	Linkable value; /* a bool or an f64, or unset: none */
	Linkable stored; /* the newest record's, or unset */
	uint8_t seq;	/* the newest record's sequence number */
	uint8_t record; /* the record to write next */
	bool dropped;	/* the block no longer retains */
	bool written;	/* written since the start: last_write counts */
	bool now;	/* write without waiting for the interval */
	uint64_t last_write;
};

/* A new Retain on store (copied; NULL: no store, then nothing is kept and
 * the first block that wants it is warned about), writing each value at most
 * once per interval_ms. NULL if memory runs out. */
Retain *retain_create(const HakkasRetainStore *store, uint64_t interval_ms);

/* Free r. No graph with a retained block may be left. */
void retain_destroy(Retain *r);

/* ---- The block runtime ------------------------------------------------------- */

/* The kept value for b's START compute, or NULL. */
const Linkable *retain_kept(const Block *b);

/* b's compute retains value (a bool, or a number, kept as an f64; any other
 * is ignored). Out of rings or memory, or without a store: not kept, with
 * one warning per run of the block. */
void retain_note(Block *b, const Linkable *value);

/* b's compute no longer retains. */
void retain_drop(Block *b);

/* b is about to be freed. */
void retain_block_gone(Block *b);

/* g was stopped: its changed values are due at once. */
void retain_graph_stopped(const Graph *g);

/* ---- The engine loop ------------------------------------------------------------ */

/* Write the values that are due. A write the store refuses is logged and
 * tried again after the interval. */
void retain_run(Retain *r, uint64_t now_ms);

/* The ms from now_ms until retain_run has something to do. */
uint64_t retain_timeout_ms(const Retain *r, uint64_t now_ms);

/* Write every changed value now and wait for the store (shutdown). */
void retain_flush(Retain *r, uint64_t now_ms);

/* ---- The map (app/retained_file.h) ---------------------------------------------- */

/* Add an entry of the map, reading its value from the store. Before any
 * process is loaded. False if the ring is out of range or taken, the names
 * are taken, or memory runs out (nothing added). path is as in RetainEntry. */
bool retain_restore(Retain *r, uint32_t ring, const char *process, const char *path,
		    size_t path_len, uint32_t depth);

/* g was loaded from its file: its entries find their blocks. */
void retain_bind(const Graph *g);

/* g was saved: its entries become what g has now (see above). False if
 * the store failed or memory ran out (logged); such values are not in the
 * map. */
bool retain_commit(const Graph *g);

/* The process called id was deleted: free its entries. True if the map had
 * any. */
bool retain_forget(Retain *r, const char *id);

/* The entries, in creation order; the map's are those with a process. */
const RetainEntry *retain_entries(const Retain *r);

#endif
