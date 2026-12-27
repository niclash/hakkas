/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Retained values (05 §2.4). See graphs/retain.h.
 */
#include "graphs/retain.h"

#include <stdlib.h>
#include <string.h>

#include "graphs/graph_internal.h"
#include "system/log.h"

_Static_assert(RETAIN_RECORDS * RETAIN_RECORD_SIZE <= RETAIN_RING_SIZE, "records exceed the ring");
_Static_assert(sizeof(double) == sizeof(uint64_t), "an f64 is 8 bytes");

enum { KIND_NUMBER = 1, KIND_BOOL = 2 };

struct Retain {
	HakkasRetainStore store;
	uint32_t rings; /* 0 without a store */
	uint8_t *used;	/* rings bits */
	uint64_t interval_ms;
	RetainEntry *entries;
	uint64_t next_due; /* no entry is due before; RETAIN_NO_TIMEOUT: none waits */
};

/* ---- Records --------------------------------------------------------------------- */

static uint16_t crc_byte(uint16_t crc, uint8_t byte)
{
	crc ^= (uint16_t)(byte << 8);
	for (int i = 0; i < 8; i++)
		crc = (uint16_t)((crc & 0x8000) != 0 ? (crc << 1) ^ 0x1021 : crc << 1);
	return crc;
}

static uint16_t record_crc(const uint8_t *rec, uint32_t ring)
{
	uint16_t crc = 0xFFFF;
	for (int i = 0; i < 10; i++)
		crc = crc_byte(crc, rec[i]);
	crc = crc_byte(crc, (uint8_t)ring);
	return crc_byte(crc, (uint8_t)(ring >> 8));
}

static void record_encode(uint8_t *rec, const Linkable *v, uint8_t seq, uint32_t ring)
{
	uint64_t bits = 0;
	if (v->type == LINKABLE_BOOL)
		bits = v->as.b ? 1 : 0;
	else
		memcpy(&bits, &v->as.f64, sizeof(bits));
	for (int i = 0; i < 8; i++)
		rec[i] = (uint8_t)(bits >> (8 * i));
	rec[8] = seq;
	rec[9] = v->type == LINKABLE_BOOL ? KIND_BOOL : KIND_NUMBER;
	uint16_t crc = record_crc(rec, ring);
	rec[10] = (uint8_t)crc;
	rec[11] = (uint8_t)(crc >> 8);
}

/* False if rec is not a whole record of this ring. */
static bool record_decode(const uint8_t *rec, uint32_t ring, Linkable *v, uint8_t *seq)
{
	uint16_t crc = record_crc(rec, ring);
	if (rec[10] != (uint8_t)crc || rec[11] != (uint8_t)(crc >> 8))
		return false;
	uint64_t bits = 0;
	for (int i = 0; i < 8; i++)
		bits |= (uint64_t)rec[i] << (8 * i);
	if (rec[9] == KIND_NUMBER) {
		double d;
		memcpy(&d, &bits, sizeof(d));
		*v = linkable_from_f64(d);
	} else if (rec[9] == KIND_BOOL && bits <= 1) {
		*v = linkable_from_bool(bits == 1);
	} else {
		return false;
	}
	*seq = rec[8];
	return true;
}

/* The same kept value, bit for bit (NaN is itself). */
static bool same(const Linkable *a, const Linkable *b)
{
	if (a->type != b->type)
		return false;
	if (a->type == LINKABLE_BOOL)
		return a->as.b == b->as.b;
	return a->type != LINKABLE_F64 || memcmp(&a->as.f64, &b->as.f64, sizeof(double)) == 0;
}

/* ---- Rings and entries -------------------------------------------------------------- */

static bool ring_used(const Retain *r, uint32_t ring)
{
	return (r->used[ring / 8] >> (ring % 8) & 1) != 0;
}

static void ring_mark(Retain *r, uint32_t ring, bool used)
{
	uint8_t bit = (uint8_t)(1u << (ring % 8));
	if (used)
		r->used[ring / 8] |= bit;
	else
		r->used[ring / 8] &= (uint8_t)~bit;
}

/* A new entry with ring at the end of the list, or NULL without memory. */
static RetainEntry *entry_add(Retain *r, uint32_t ring)
{
	RetainEntry *e = calloc(1, sizeof(*e));
	if (e == NULL)
		return NULL;
	e->ring = ring;
	ring_mark(r, ring, true);
	RetainEntry **pp = &r->entries;
	while (*pp != NULL)
		pp = &(*pp)->next;
	*pp = e;
	return e;
}

/* Free *pp's entry and its ring; *pp is then the next one. */
static void entry_remove(Retain *r, RetainEntry **pp)
{
	RetainEntry *e = *pp;
	*pp = e->next;
	if (e->block != NULL)
		e->block->retained = NULL;
	ring_mark(r, e->ring, false);
	free(e->process);
	free(e->path);
	free(e);
}

Retain *retain_create(const HakkasRetainStore *store, uint64_t interval_ms)
{
	Retain *r = calloc(1, sizeof(*r));
	if (r == NULL)
		return NULL;
	r->interval_ms = interval_ms;
	r->next_due = RETAIN_NO_TIMEOUT;
	if (store != NULL) {
		r->store = *store;
		r->rings = store->size / RETAIN_RING_SIZE;
		if (r->rings > UINT16_MAX)
			r->rings = UINT16_MAX;
		r->used = calloc((size_t)r->rings / 8 + 1, 1);
		if (r->used == NULL) {
			free(r);
			return NULL;
		}
	}
	return r;
}

void retain_destroy(Retain *r)
{
	if (r == NULL)
		return;
	while (r->entries != NULL)
		entry_remove(r, &r->entries);
	free(r->used);
	free(r);
}

/* ---- Writing ---------------------------------------------------------------------- */

static bool is_changed(const RetainEntry *e)
{
	return e->process != NULL && !e->dropped && e->value.type != LINKABLE_UNSET &&
	       !same(&e->value, &e->stored);
}

/* When e may be written: now, or an interval after its last write. */
static uint64_t due_ms(const Retain *r, const RetainEntry *e)
{
	if (e->now || !e->written)
		return 0;
	return e->last_write > UINT64_MAX - r->interval_ms ? UINT64_MAX
							    : e->last_write + r->interval_ms;
}

static void schedule(Retain *r, const RetainEntry *e)
{
	if (is_changed(e) && due_ms(r, e) < r->next_due)
		r->next_due = due_ms(r, e);
}

/* Write e's value as its next record. */
static bool entry_write(Retain *r, RetainEntry *e, uint64_t now_ms)
{
	uint8_t rec[RETAIN_RECORD_SIZE];
	uint8_t seq = (uint8_t)(e->seq + 1);
	record_encode(rec, &e->value, seq, e->ring);
	e->written = true;
	e->now = false;
	e->last_write = now_ms;
	uint32_t at = e->ring * RETAIN_RING_SIZE + e->record * RETAIN_RECORD_SIZE;
	if (r->store.write(r->store.ctx, at, rec, sizeof(rec)) != 0)
		return false;
	e->seq = seq;
	e->record = (uint8_t)((e->record + 1) % RETAIN_RECORDS);
	e->stored = e->value;
	return true;
}

void retain_run(Retain *r, uint64_t now_ms)
{
	if (r == NULL || now_ms < r->next_due)
		return;
	r->next_due = RETAIN_NO_TIMEOUT;
	uint32_t failed = 0;
	for (RetainEntry *e = r->entries; e != NULL; e = e->next) {
		if (is_changed(e) && due_ms(r, e) <= now_ms && !entry_write(r, e, now_ms))
			failed++;
		schedule(r, e);
	}
	if (failed > 0)
		log_error("cannot store %u retained value%s: trying again later", (unsigned)failed,
			  failed == 1 ? "" : "s");
}

uint64_t retain_timeout_ms(const Retain *r, uint64_t now_ms)
{
	if (r == NULL || r->next_due == RETAIN_NO_TIMEOUT)
		return RETAIN_NO_TIMEOUT;
	return r->next_due > now_ms ? r->next_due - now_ms : 0;
}

void retain_flush(Retain *r, uint64_t now_ms)
{
	if (r == NULL || r->rings == 0)
		return;
	for (RetainEntry *e = r->entries; e != NULL; e = e->next)
		e->now = true;
	r->next_due = 0;
	retain_run(r, now_ms);
	if (r->store.flush(r->store.ctx) != 0)
		log_error("cannot store the retained values");
}

/* ---- The block runtime --------------------------------------------------------------- */

const Linkable *retain_kept(const Block *b)
{
	const RetainEntry *e = b->retained;
	return e != NULL && !e->dropped && e->value.type != LINKABLE_UNSET ? &e->value : NULL;
}

/* A new entry for b, or NULL with a warning (one per run of the block). */
static RetainEntry *entry_for(Retain *r, Block *b)
{
	if (b->retain_refused)
		return NULL;
	uint32_t ring = 0;
	while (ring < r->rings && ring_used(r, ring))
		ring++;
	RetainEntry *e = ring < r->rings ? entry_add(r, ring) : NULL;
	if (e != NULL) {
		e->block = b;
		b->retained = e;
		return e;
	}
	b->retain_refused = true;
	const char *process = b->graph->id != NULL ? b->graph->id : "";
	if (r->rings == 0)
		log_warn("block %s of %s: its value is not retained: no store", b->name, process);
	else if (ring == r->rings)
		log_warn("block %s of %s: its value is not retained: all %u places are taken",
			 b->name, process, (unsigned)r->rings);
	else
		log_error("block %s of %s: its value is not retained: out of memory", b->name,
			  process);
	return NULL;
}

void retain_note(Block *b, const Linkable *value)
{
	Retain *r = b->graph->rt->retain;
	if (r == NULL)
		return;
	Linkable v;
	if (value->type == LINKABLE_BOOL || value->type == LINKABLE_F64)
		v = *value;
	else if (value->type == LINKABLE_I64)
		v = linkable_from_f64((double)value->as.i64);
	else
		return;
	RetainEntry *e = b->retained;
	if (e == NULL && (e = entry_for(r, b)) == NULL)
		return;
	e->dropped = false;
	e->value = v;
	schedule(r, e);
}

void retain_drop(Block *b)
{
	/* The ring stays the block's until its process is saved: until then
	 * the file still says that it retains. */
	if (b->retained != NULL)
		b->retained->dropped = true;
}

void retain_block_gone(Block *b)
{
	RetainEntry *e = b->retained;
	if (e == NULL)
		return;
	e->block = NULL;
	b->retained = NULL;
	if (e->process != NULL)
		return; /* its saved process still has the block */
	Retain *r = b->graph->rt->retain;
	RetainEntry **pp = &r->entries;
	while (*pp != e)
		pp = &(*pp)->next;
	entry_remove(r, pp);
}

void retain_graph_stopped(const Graph *g)
{
	Retain *r = g->rt->retain;
	if (r == NULL)
		return;
	for (RetainEntry *e = r->entries; e != NULL; e = e->next) {
		if (e->block != NULL && e->block->graph == g && is_changed(e)) {
			e->now = true;
			schedule(r, e);
		}
	}
}

/* ---- The map ----------------------------------------------------------------------- */

/* e's value from its ring: the newest whole record's. */
static void entry_read(const Retain *r, RetainEntry *e)
{
	uint8_t ring[RETAIN_RING_SIZE];
	if (r->store.read(r->store.ctx, e->ring * RETAIN_RING_SIZE, ring, sizeof(ring)) != 0) {
		log_warn("cannot read the retained value of %s in %s", e->path, e->process);
		return;
	}
	bool found = false;
	for (uint8_t k = 0; k < RETAIN_RECORDS; k++) {
		Linkable v;
		uint8_t seq;
		if (!record_decode(ring + k * RETAIN_RECORD_SIZE, e->ring, &v, &seq))
			continue;
		/* Newer modulo 256: a ring's records are at most
		 * RETAIN_RECORDS apart. */
		if (found && (uint8_t)(seq - e->seq) >= 128)
			continue;
		found = true;
		e->value = v;
		e->stored = v;
		e->seq = seq;
		e->record = (uint8_t)((k + 1) % RETAIN_RECORDS);
	}
	if (!found)
		log_warn("no valid retained value of %s in %s", e->path, e->process);
}

bool retain_restore(Retain *r, uint32_t ring, const char *process, const char *path,
		    size_t path_len, uint32_t depth)
{
	if (r == NULL || ring >= r->rings || ring_used(r, ring))
		return false;
	for (const RetainEntry *e = r->entries; e != NULL; e = e->next) {
		if (e->process != NULL && strcmp(e->process, process) == 0 &&
		    e->path_len == path_len && memcmp(e->path, path, path_len) == 0)
			return false;
	}
	char *names = malloc(path_len);
	char *id = graph_str_dup(process);
	RetainEntry *e = names != NULL && id != NULL ? entry_add(r, ring) : NULL;
	if (e == NULL) {
		free(names);
		free(id);
		return false;
	}
	memcpy(names, path, path_len);
	e->process = id;
	e->path = names;
	e->path_len = path_len;
	e->depth = depth;
	entry_read(r, e);
	return true;
}

/* The block of g that path names, or NULL. */
static Block *find_path(const Graph *g, const RetainEntry *e)
{
	const char *name = e->path;
	Block *b = graph_find_block(g, name);
	for (uint32_t d = 1; b != NULL && d < e->depth; d++) {
		name += strlen(name) + 1;
		Block *inner = NULL;
		for (uint32_t j = 0; j < b->inner_count && inner == NULL; j++) {
			if (strcmp(b->inner[j]->name, name) == 0)
				inner = b->inner[j];
		}
		b = inner;
	}
	return b;
}

void retain_bind(const Graph *g)
{
	Retain *r = g->rt->retain;
	if (r == NULL)
		return;
	for (RetainEntry *e = r->entries; e != NULL; e = e->next) {
		if (e->block != NULL || e->process == NULL || strcmp(e->process, g->id) != 0)
			continue;
		Block *b = find_path(g, e);
		if (b == NULL || b->retained != NULL)
			continue;
		e->block = b;
		b->retained = e;
	}
}

/* Give e the names its block has now. False without memory. */
static bool entry_name(RetainEntry *e)
{
	size_t len = 0;
	uint32_t depth = 0;
	for (const Block *b = e->block; b != NULL; b = b->parent) {
		len += strlen(b->name) + 1;
		depth++;
	}
	char *path = malloc(len);
	char *process = graph_str_dup(e->block->graph->id);
	if (path == NULL || process == NULL) {
		free(path);
		free(process);
		return false;
	}
	size_t at = len; /* from the innermost block outwards */
	for (const Block *b = e->block; b != NULL; b = b->parent) {
		size_t n = strlen(b->name) + 1;
		at -= n;
		memcpy(path + at, b->name, n);
	}
	free(e->process);
	free(e->path);
	e->process = process;
	e->path = path;
	e->path_len = len;
	e->depth = depth;
	return true;
}

/* Overwrite e's whole ring with one record, e's value: what an earlier owner
 * left there is gone. */
static bool ring_reset(Retain *r, RetainEntry *e)
{
	uint8_t ring[RETAIN_RING_SIZE] = {0};
	record_encode(ring, &e->value, 0, e->ring);
	if (r->store.write(r->store.ctx, e->ring * RETAIN_RING_SIZE, ring, sizeof(ring)) != 0)
		return false;
	e->seq = 0;
	e->record = 1;
	e->stored = e->value;
	e->written = true;
	e->last_write = e->block->graph->rt->now_ms;
	return true;
}

/* Whether e's block is missing only because g has a placeholder for it (a
 * type that is not installed, 05 §2.2). */
static bool behind_placeholder(const Graph *g, const RetainEntry *e)
{
	const Block *b = graph_find_block(g, e->path);
	return b != NULL && block_is_placeholder(b);
}

bool retain_commit(const Graph *g)
{
	Retain *r = g->rt->retain;
	if (r == NULL)
		return true;
	/* Those whose block is gone or no longer retains. */
	RetainEntry **pp = &r->entries;
	while (*pp != NULL) {
		RetainEntry *e = *pp;
		bool gone = e->block == NULL && strcmp(e->process, g->id) == 0 &&
			    !behind_placeholder(g, e);
		if (gone || (e->block != NULL && e->block->graph == g && e->dropped))
			entry_remove(r, pp);
		else
			pp = &e->next;
	}
	/* The new ones' rings, stored before the map may name them. */
	bool ok = true, any = false;
	for (RetainEntry *e = r->entries; e != NULL; e = e->next) {
		if (e->block == NULL || e->block->graph != g || e->process != NULL)
			continue;
		any = true;
		ok = ring_reset(r, e) && ok;
	}
	if (any && ok)
		ok = r->store.flush(r->store.ctx) == 0;
	if (!ok) {
		log_error("cannot store the retained values of %s", g->id);
		return false;
	}
	for (RetainEntry *e = r->entries; e != NULL; e = e->next) {
		if (e->block != NULL && e->block->graph == g && !entry_name(e)) {
			log_error("cannot save the retained values of %s: out of memory", g->id);
			ok = false;
		}
	}
	return ok;
}

bool retain_forget(Retain *r, const char *id)
{
	bool any = false;
	RetainEntry **pp = r != NULL ? &r->entries : NULL;
	while (pp != NULL && *pp != NULL) {
		if ((*pp)->process != NULL && strcmp((*pp)->process, id) == 0) {
			entry_remove(r, pp);
			any = true;
		} else {
			pp = &(*pp)->next;
		}
	}
	return any;
}

const RetainEntry *retain_entries(const Retain *r)
{
	return r != NULL ? r->entries : NULL;
}
