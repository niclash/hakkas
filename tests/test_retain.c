/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Retained values (05 §2.4; graphs/retain.h, app/retained_file.h,
 * platform/posix/retain_store.h): the records and rings, a write cut short,
 * the write interval, the map and what happens to it when blocks and
 * processes are renamed, saved and deleted.
 *
 * The store is memory that survives a "power cut": the runtime is dropped
 * without a flush, and a new one is made on the same bytes and files.
 */
#include <ftw.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

#include "app/graph_files.h"
#include "app/retained_file.h"
#include "blocktypes/block_types.h"
#include "blocktypes/composite_types.h"
#include "graphs/graphs.h"
#include "graphs/retain.h"
#include "platform/pal.h"
#include "platform/posix/retain_store.h"
#include "system/log.h"
#include "test.h"

#define INTERVAL 30000

/* ---- The store ----------------------------------------------------------------- */

static uint8_t area[HAKKAS_RETAIN_AREA_SIZE];
static uint32_t area_size;
static int writes, flushes;
static uint32_t last_offset, last_len;
static bool fail_writes, fail_reads;
static int cut_after = -1; /* >= 0: the next write stores only so many bytes, */
static bool cut_front;	   /* its first ones, or its last ones if true */

static int mem_read(void *ctx, uint32_t offset, void *buf, uint32_t len)
{
	(void)ctx;
	CHECK(offset + len <= area_size);
	if (fail_reads)
		return -1;
	memcpy(buf, area + offset, len);
	return 0;
}

static int mem_write(void *ctx, uint32_t offset, const void *buf, uint32_t len)
{
	(void)ctx;
	CHECK(offset + len <= area_size);
	CHECK(offset / 256 == (offset + len - 1) / 256); /* within a page */
	if (fail_writes)
		return -1;
	writes++;
	last_offset = offset;
	last_len = len;
	uint32_t from = 0;
	if (cut_after >= 0 && (uint32_t)cut_after < len) {
		if (cut_front)
			from = len - (uint32_t)cut_after;
		else
			len = (uint32_t)cut_after;
	}
	cut_after = -1;
	memcpy(area + offset + from, (const uint8_t *)buf + from, len - from);
	return 0;
}

static int mem_flush(void *ctx)
{
	(void)ctx;
	flushes++;
	return 0;
}

/* ---- A type that retains -------------------------------------------------------- */

/* Keeps in, as it is, while retain is true. out is the kept value at the
 * start, else in. */
static int64_t keep_compute(BlockCtx *ctx)
{
	Linkable v = linkable_from_f64(linkable_to_f64(&ctx->inputs[0]));
	bool retain = linkable_to_bool(&ctx->inputs[1]);
	if (ctx->reason == REASON_START && retain && ctx->kept != NULL)
		v = *ctx->kept;
	if (ctx->reason != REASON_STOP) {
		if (retain)
			block_ctx_retain(ctx, v);
		else
			block_ctx_retain_none(ctx);
	}
	block_ctx_set_output(ctx, 0, v);
	return 0;
}

/* The same for a bool. */
static int64_t keep_bool_compute(BlockCtx *ctx)
{
	Linkable v = linkable_from_bool(linkable_to_bool(&ctx->inputs[0]));
	if (ctx->reason == REASON_START && ctx->kept != NULL)
		v = *ctx->kept;
	block_ctx_retain(ctx, v);
	block_ctx_set_output(ctx, 0, v);
	return 0;
}

static const PortDescriptor keep_in[] = {{.name = "in", .type = "number"},
					 {.name = "retain", .type = "bool"}};
static const PortDescriptor keep_out[] = {{.name = "out", .type = "number"}};
static const PortDescriptor bool_out[] = {{.name = "out", .type = "bool"}};
static const BlockTypeDef keep_type = {.name = "test/Keep",
				       .icon = "",
				       .description = "",
				       .inputs = keep_in,
				       .input_count = 2,
				       .outputs = keep_out,
				       .output_count = 1,
				       .compute_on_input = true,
				       .change_threshold = 0,
				       .compute = keep_compute};
static const BlockTypeDef keep_bool_type = {.name = "test/KeepBool",
					    .icon = "",
					    .description = "",
					    .inputs = keep_in,
					    .input_count = 1,
					    .outputs = bool_out,
					    .output_count = 1,
					    .compute_on_input = true,
					    .change_threshold = 0,
					    .compute = keep_bool_compute};

/* ---- The runtime ----------------------------------------------------------------- */

static char root[] = "/tmp/hakkas-retain-XXXXXX";
static char dir[64];
static char logs[8192];
static Runtime rt;
static Graphs gs;
static GraphFiles gf;
static bool with_store = true;

static void sink(void *ctx, enum log_level level, const char *line, size_t len)
{
	(void)ctx;
	(void)level;
	/* "<level> <file>:<line>: <text>" without the place. */
	const char *space = memchr(line, ' ', len);
	const char *text = space != NULL ? strstr(space, ": ") : NULL;
	size_t at = strlen(logs);
	if (text != NULL && at + len < sizeof(logs)) {
		snprintf(logs + at, sizeof(logs) - at, "%.*s%.*s\n", (int)(space - line), line,
			 (int)(len - (size_t)(text + 1 - line)), text + 1);
		return;
	}
	if (at + len + 2 < sizeof(logs))
		snprintf(logs + at, sizeof(logs) - at, "%.*s\n", (int)len, line);
}

/* Power on: a runtime on the area and the files as they are. */
static void power_on(void)
{
	logs[0] = '\0';
	runtime_init(&rt);
	graphs_init(&gs, &rt, block_types_get, pal_random_bytes);
	CHECK(graph_files_init(&gf, &gs, dir));
	CHECK(graph_files_make_dirs(&gf) == GRAPH_FILES_OK);
	HakkasRetainStore store = {area_size, mem_read, mem_write, mem_flush, NULL};
	rt.retain = retain_create(with_store ? &store : NULL, INTERVAL);
	CHECK(rt.retain != NULL);
	retained_file_load(&gf);
	writes = flushes = 0;
}

/* Everything in RAM is gone; what was not written is lost. */
static void power_cut(void)
{
	fail_writes = false;
	graphs_deinit(&gs);
	retain_destroy(rt.retain);
	runtime_deinit(&rt);
}

static void power_cycle(void)
{
	power_cut();
	power_on();
}

static void setup(const char *name)
{
	snprintf(dir, sizeof(dir), "%s/%s", root, name);
	CHECK(pal_storage_mkdir(dir) == PAL_OK);
	memset(area, 0xA5, sizeof(area)); /* never written */
	area_size = sizeof(area);
	with_store = true;
	fail_writes = fail_reads = false;
	power_on();
}

static Graph *new_graph(const char *id)
{
	Graph *g = NULL;
	CHECK(graphs_new_graph(&gs, id, id, "", "", &g, NULL) == GRAPH_OK);
	return g;
}

static void initial(const char *graph, const char *block, const char *port, Linkable v)
{
	(void)graphs_remove_initial(&gs, graph, block, port, NULL);
	CHECK(graphs_add_initial(&gs, graph, block, port, &v, NULL) == GRAPH_OK);
	runtime_drain(&rt, 1000);
}

static void add(const char *graph, const char *block, const char *type)
{
	CHECK(graphs_add_node(&gs, graph, block, type, NULL, NULL) == GRAPH_OK);
}

/* A Keep with retain on. */
static void add_keep(const char *graph, const char *block)
{
	add(graph, block, "test/Keep");
	initial(graph, block, "retain", linkable_from_bool(true));
}

static void set(const char *graph, const char *block, double v)
{
	initial(graph, block, "in", linkable_from_f64(v));
}

static void start(const char *id)
{
	CHECK(graphs_start(&gs, id, NULL) == GRAPH_OK);
	runtime_drain(&rt, 1000);
}

static void stop(const char *id)
{
	CHECK(graphs_stop(&gs, id, NULL) == GRAPH_OK);
}

static void save(const char *id)
{
	CHECK(graph_files_persist(&gf, id, NULL) == GRAPH_FILES_OK);
}

static void load(const char *id)
{
	char path[PAL_PATH_MAX];
	CHECK(graph_files_path(&gf, GRAPH_FILES_GRAPHS_DIR, id, path, sizeof(path)) ==
	      GRAPH_FILES_OK);
	CHECK(graph_files_load(&gf, path, NULL, NULL) == GRAPH_FILES_OK);
}

static double out(const char *graph, const char *block)
{
	const Graph *g = graphs_find(&gs, graph);
	const Block *b = g != NULL ? graph_find_block(g, block) : NULL;
	CHECK(b != NULL);
	return b != NULL ? linkable_to_f64(block_output_value(b, 0)) : NAN;
}

/* As the engine loop at time t. */
static void at(uint64_t t)
{
	runtime_set_now(&rt, t);
	retain_run(rt.retain, t);
}

static char *map_text(void)
{
	static char text[4096];
	char path[PAL_PATH_MAX];
	size_t len = 0;
	snprintf(path, sizeof(path), "%s/%s", dir, RETAINED_FILE_NAME);
	if (pal_storage_read(path, text, sizeof(text) - 1, &len) != PAL_OK)
		len = 0;
	text[len] = '\0';
	return text;
}

static void put_map(const char *text)
{
	char path[PAL_PATH_MAX];
	snprintf(path, sizeof(path), "%s/%s", dir, RETAINED_FILE_NAME);
	CHECK(pal_storage_write(path, text, strlen(text)) == PAL_OK);
}

/* ---- Tests ----------------------------------------------------------------------- */

/* A value over a stop, and over a power cut once its process is saved. */
static void test_keeps(void)
{
	setup("keeps");
	new_graph("p");
	add_keep("p", "k");
	add("p", "flag", "test/KeepBool");
	start("p");
	set("p", "k", 41.5);
	initial("p", "flag", "in", linkable_from_bool(true));
	at(10);
	CHECK(writes == 0); /* never saved: only in RAM */
	stop("p");
	set("p", "k", 1); /* while stopped: not computed */
	start("p");
	CHECK(out("p", "k") == 41.5 && out("p", "flag") == 1);

	save("p");
	CHECK(flushes == 1); /* before the map */
	CHECK_STREQ(map_text(), "{\"rings\":[{\"process\":\"p\",\"block\":[\"k\"],\"ring\":0},"
				"{\"process\":\"p\",\"block\":[\"flag\"],\"ring\":1}]}");
	power_cycle();
	CHECK_STREQ(logs, "");
	load("p");
	start("p");
	CHECK(out("p", "k") == 41.5 && out("p", "flag") == 1);
	/* The type is kept, too. */
	CHECK(retain_entries(rt.retain)->next->value.type == LINKABLE_BOOL);
	at(1);
	CHECK(writes == 0); /* the same values */

	/* retain off: the start value is the input's again. */
	initial("p", "k", "retain", linkable_from_bool(false));
	stop("p");
	start("p");
	CHECK(out("p", "k") == 1);
	/* The ring is freed when the process is saved. */
	CHECK(strstr(map_text(), "\"k\"") != NULL);
	save("p");
	CHECK_STREQ(map_text(),
		    "{\"rings\":[{\"process\":\"p\",\"block\":[\"flag\"],\"ring\":1}]}");
	power_cut();
}

/* A slow change is written at once, a fast one at most once per interval with
 * its latest value, each value for itself; a stop and a flush do not wait. */
static void test_interval(void)
{
	setup("interval");
	new_graph("p");
	add_keep("p", "a");
	add_keep("p", "b");
	start("p");
	runtime_set_now(&rt, 1000);
	save("p");
	CHECK(writes == 2 && retain_timeout_ms(rt.retain, 1000) == RETAIN_NO_TIMEOUT);

	set("p", "a", 1);
	CHECK(retain_timeout_ms(rt.retain, 1000) == INTERVAL);
	at(1000 + INTERVAL - 1);
	CHECK(writes == 2);
	set("p", "a", 2);
	at(1000 + INTERVAL);
	CHECK(writes == 3 && last_len == RETAIN_RECORD_SIZE &&
	      retain_timeout_ms(rt.retain, 1000 + INTERVAL) == RETAIN_NO_TIMEOUT);

	/* Long after its last write: due at once. */
	uint64_t t = 1000 + 10 * INTERVAL;
	runtime_set_now(&rt, t);
	set("p", "b", 7);
	CHECK(retain_timeout_ms(rt.retain, t) == 0);
	set("p", "a", 3);
	at(t);
	CHECK(writes == 5);
	set("p", "a", 4);
	set("p", "b", 7); /* unchanged */
	set("p", "a", 3); /* and back again */
	at(t + INTERVAL);
	CHECK(writes == 5);

	/* A stop. */
	t += 2 * INTERVAL;
	runtime_set_now(&rt, t);
	set("p", "a", 5);
	at(t);
	set("p", "a", 6);
	at(t + 1);
	CHECK(writes == 6);
	stop("p");
	CHECK(retain_timeout_ms(rt.retain, t + 1) == 0);
	at(t + 1);
	CHECK(writes == 7);

	/* The shutdown. */
	start("p");
	set("p", "a", 8);
	int before = flushes;
	retain_flush(rt.retain, t + 2);
	CHECK(writes == 8 && flushes == before + 1);
	power_cycle();
	load("p");
	start("p");
	CHECK(out("p", "a") == 8 && out("p", "b") == 7);
	power_cut();
}

/* The records are written in turn, over the sequence number's wrap, and the
 * newest is read whichever it is. */
static void test_ring(void)
{
	setup("ring");
	new_graph("p");
	add_keep("p", "first");
	add_keep("p", "k");
	start("p");
	save("p");
	uint64_t t = 0;
	for (int i = 1; i <= 600; i++) {
		runtime_set_now(&rt, t += INTERVAL);
		set("p", "k", i);
		at(t);
		CHECK(last_offset == RETAIN_RING_SIZE + (uint32_t)(i % RETAIN_RECORDS) * 12);
		if (i % 37 == 0 || (i > 250 && i < 262)) {
			power_cycle();
			load("p");
			start("p");
			CHECK(out("p", "k") == i);
			t = 0;
		}
	}
	CHECK(out("p", "first") == 0);
	power_cut();
}

/* Power lost during a write, at every byte and in either order (an EEPROM
 * promises none): the value before it, and the next
 * write repairs the record. */
static void test_cut(void)
{
	setup("cut");
	new_graph("p");
	add_keep("p", "k");
	start("p");
	save("p");
	power_cycle(); /* the first write after a start does not wait */
	load("p");
	start("p");
	double last = 0;
	for (int k = 0; k < 2 * (RETAIN_RECORD_SIZE + 1); k++) {
		int cut = k % (RETAIN_RECORD_SIZE + 1);
		cut_front = k > RETAIN_RECORD_SIZE;
		for (int value = 0; value < 7; value++) { /* at every place of the ring */
			double v = 1000.123 * (k + 1) + value;
			cut_after = cut;
			runtime_set_now(&rt, 1);
			set("p", "k", v);
			at(1);
			CHECK(cut_after == -1); /* this write was the one */
			power_cycle();
			load("p");
			start("p");
			double got = out("p", "k");
			CHECK(got == (cut == RETAIN_RECORD_SIZE ? v : last) || got == v);
			CHECK(cut > 0 || got == last);
			/* Write a good one after it. */
			set("p", "k", v + 0.5);
			at(1);
			power_cycle();
			load("p");
			start("p");
			CHECK(out("p", "k") == v + 0.5);
			last = v + 0.5;
		}
	}
	power_cut();
}

/* Renames, removals and unsaved changes: the map is the saved processes'. */
static void test_map(void)
{
	setup("map");
	new_graph("p");
	add_keep("p", "a");
	add_keep("p", "b");
	new_graph("q");
	add_keep("q", "a");
	start("p");
	start("q");
	set("p", "a", 1);
	set("q", "a", 3);
	save("p");
	save("q");
	for (int i = 1; i <= 4; i++) { /* every record of b's ring */
		runtime_set_now(&rt, rt.now_ms + INTERVAL);
		set("p", "b", i);
		at(rt.now_ms);
	}

	/* A rename that is not saved is as if it never happened. */
	CHECK(graphs_rename_node(&gs, "p", "a", "z", NULL) == GRAPH_OK);
	set("p", "z", 11);
	at(rt.now_ms);
	save("q"); /* another process: p's entries stay as they were */
	power_cycle();
	load("p");
	load("q");
	start("p");
	start("q");
	CHECK(out("p", "a") == 11 && out("p", "b") == 4 && out("q", "a") == 3);
	/* Saved, the value goes with the block, renamed before its start too. */
	CHECK(graphs_rename_node(&gs, "p", "a", "z", NULL) == GRAPH_OK);
	save("p");
	power_cycle();
	load("p");
	CHECK(graphs_rename_node(&gs, "p", "z", "y", NULL) == GRAPH_OK);
	start("p");
	CHECK(out("p", "y") == 11);
	save("p");

	/* A removed block's ring is freed at the save, and its next owner does
	 * not get its value, even if it is never written after. */
	CHECK(graphs_remove_node(&gs, "p", "b", NULL) == GRAPH_OK);
	CHECK(strstr(map_text(), "\"b\"") != NULL);
	save("p");
	CHECK(strstr(map_text(), "\"b\"") == NULL);
	add_keep("p", "new");
	CHECK(graph_find_block(graphs_find(&gs, "p"), "new")->retained->ring == 1);
	power_cycle(); /* never saved */
	load("p");
	add_keep("p", "new");
	start("p");
	CHECK(out("p", "new") == 0);
	save("p");
	power_cycle();
	load("p");
	start("p");
	CHECK(out("p", "new") == 0 && out("p", "y") == 11);

	/* q was not loaded, yet its entry is still there; deleting a process
	 * frees its rings at once. */
	CHECK(strstr(map_text(), "\"q\"") != NULL);
	load("q");
	CHECK(graph_files_delete(&gf, "p", "p", NULL) == GRAPH_OK);
	CHECK_STREQ(map_text(), "{\"rings\":[{\"process\":\"q\",\"block\":[\"a\"],\"ring\":2}]}");
	CHECK(graph_files_delete(&gf, "q", "q", NULL) == GRAPH_OK);
	CHECK_STREQ(map_text(), ""); /* no file */
	power_cut();
}

/* Inside composite instances: by path. */
static void test_composites(void)
{
	setup("composites");
	static const char inner[] =
		"{\"name\":\"t/In\",\"blocks\":[{\"name\":\"k\",\"type\":\"test/Keep\"}],"
		"\"initials\":[{\"src\":true,\"tgt\":\"k.retain\"}],"
		"\"inports\":[{\"name\":\"in\",\"tgt\":\"k.in\"}],"
		"\"outports\":[{\"name\":\"out\",\"src\":\"k.out\"}]}";
	static const char outer[] =
		"{\"name\":\"t/Out\",\"blocks\":[{\"name\":\"i\",\"type\":\"t/In\"}],"
		"\"inports\":[{\"name\":\"in\",\"tgt\":\"i.in\"}],"
		"\"outports\":[{\"name\":\"out\",\"src\":\"i.out\"}]}";
	CHECK(composite_types_register_text(inner, strlen(inner), NULL, NULL) == COMPOSITE_OK);
	CHECK(composite_types_register_text(outer, strlen(outer), NULL, NULL) == COMPOSITE_OK);
	new_graph("p");
	add("p", "one", "t/Out");
	add("p", "two", "t/Out");
	start("p");
	set("p", "one", 5);
	set("p", "two", 6);
	save("p");
	CHECK_STREQ(map_text(),
		    "{\"rings\":[{\"process\":\"p\",\"block\":[\"one\",\"i\",\"k\"],\"ring\":0},"
		    "{\"process\":\"p\",\"block\":[\"two\",\"i\",\"k\"],\"ring\":1}]}");
	power_cycle();
	load("p");
	start("p");
	CHECK(out("p", "one") == 5 && out("p", "two") == 6);

	/* The type is missing for a while: a save keeps the entries. */
	power_cut();
	composite_types_reset();
	power_on();
	load("p");
	save("p");
	power_cut();
	CHECK(composite_types_register_text(inner, strlen(inner), NULL, NULL) == COMPOSITE_OK);
	CHECK(composite_types_register_text(outer, strlen(outer), NULL, NULL) == COMPOSITE_OK);
	power_on();
	load("p");
	start("p");
	CHECK(out("p", "one") == 5 && out("p", "two") == 6);
	power_cut();
	composite_types_reset();
}

/* More values than places, no store, and stores and maps that fail. */
static void test_failures_are_survived(void)
{
	setup("failures");
	area_size = 2 * RETAIN_RING_SIZE;
	power_cycle();
	new_graph("p");
	add_keep("p", "a");
	add_keep("p", "b");
	add_keep("p", "c");
	start("p");
	CHECK_STREQ(logs, "warn block c of p: its value is not retained: all 2 places are "
			  "taken\n");
	set("p", "c", 5); /* warned once */
	set("p", "a", 1);
	CHECK(strstr(strchr(logs, '\n') + 1, "taken") == NULL);

	/* The store refuses the new rings: the map does not name them. */
	fail_writes = true;
	logs[0] = '\0';
	CHECK(graph_files_persist(&gf, "p", NULL) == GRAPH_FILES_ERR_STORAGE);
	CHECK_STREQ(logs, "error cannot store the retained values of p\n");
	CHECK_STREQ(map_text(), "");
	fail_writes = false;
	save("p");
	/* A failed write is tried again after the interval. */
	fail_writes = true;
	runtime_set_now(&rt, INTERVAL);
	set("p", "a", 2);
	logs[0] = '\0';
	at(INTERVAL);
	CHECK_STREQ(logs, "error cannot store 1 retained value: trying again later\n");
	at(INTERVAL + 1);
	CHECK_STREQ(logs, "error cannot store 1 retained value: trying again later\n");
	fail_writes = false;
	int before = writes;
	at(2 * INTERVAL);
	CHECK(writes == before + 1);

	/* A store that cannot be read, and a ring without a valid record. */
	fail_reads = true;
	power_cycle();
	fail_reads = false;
	CHECK(strstr(logs, "cannot read the retained value of a in p") != NULL);
	load("p");
	start("p");
	CHECK(out("p", "a") == 1); /* the process file's fixed value */
	memset(area, 0, sizeof(area));
	power_cycle();
	CHECK(strstr(logs, "no valid retained value of b in p") != NULL);

	/* Maps that are no map, and wrong entries: the good one counts. */
	power_cut();
	put_map("{\"rings\":5}");
	power_on();
	CHECK(strstr(logs, "not a map of retained values") != NULL);
	power_cut();
	put_map("{\"rings\":[{\"process\":\"p\",\"block\":[\"a\"],\"ring\":2},"
		"{\"process\":\"p\",\"block\":[],\"ring\":0},"
		"{\"process\":\"p\",\"block\":[\"a\"],\"ring\":0.5},"
		"{\"process\":\"p\",\"block\":\"a\",\"ring\":0},"
		"{\"process\":\"p\",\"block\":[\"b\"],\"ring\":1},"
		"{\"process\":\"p\",\"block\":[\"c\"],\"ring\":1},"
		"{\"process\":\"p\",\"block\":[\"b\"],\"ring\":0},7]}");
	power_on();
	for (int i = 0; i < 8; i++) {
		char text[32];
		snprintf(text, sizeof(text), "rings[%d] skipped", i);
		CHECK((strstr(logs, text) == NULL) == (i == 4));
	}
	const RetainEntry *e = retain_entries(rt.retain);
	CHECK(e != NULL && e->ring == 1 && e->next == NULL);

	/* No store. */
	power_cut();
	with_store = false;
	power_on();
	new_graph("n");
	add_keep("n", "k");
	start("n");
	CHECK(strstr(logs, "block k of n: its value is not retained: no store") != NULL);
	set("n", "k", 9);
	stop("n");
	retain_flush(rt.retain, 5);
	power_cut();

	/* Nor a Retain (the command line's topology). */
	runtime_init(&rt);
	graphs_init(&gs, &rt, block_types_get, pal_random_bytes);
	new_graph("n");
	add_keep("n", "k");
	start("n");
	CHECK(out("n", "k") == 0);
	graphs_deinit(&gs);
	runtime_deinit(&rt);
}

static bool out_flag(const char *graph, const char *block, uint32_t i)
{
	return linkable_to_bool(block_output_value(graph_find_block(graphs_find(&gs, graph), block),
						   i));
}

static void on(const char *block, const char *port, double v)
{
	initial("p", block, port, linkable_from_f64(v));
}

static void edge_up(void)
{
	on("c", "up", 1);
	on("c", "up", 0);
}

/* The engine loop's timers and drain: the counter's start is over. */
static void fire(void)
{
	runtime_fire_timers(&rt, rt.now_ms);
	runtime_drain(&rt, 1000);
}

/* process/Counter (03 §3.13) and process/Latch (03 §3.14) with retain. */
static void test_counter_and_latch(void)
{
	setup("types");
	new_graph("p");
	add("p", "c", "process/Counter");
	add("p", "l", "process/Latch");
	on("c", "preset", 100);
	on("c", "target", 103);
	on("c", "retain", 1);
	on("l", "retain", 1);
	start("p");
	fire();
	CHECK(out("p", "c") == 100 && !out_flag("p", "l", 0)); /* nothing kept yet */
	for (int i = 0; i < 3; i++)
		edge_up();
	on("l", "set", 1);
	on("l", "set", 0);
	save("p");
	power_cycle();
	load("p");
	start("p");
	/* The first outputs are right, and preset plays no part, now or
	 * when it changes just after the start. */
	CHECK(out("p", "c") == 103 && out_flag("p", "c", 1) && out_flag("p", "l", 0));
	on("c", "preset", 200);
	CHECK(out("p", "c") == 103);
	fire();
	edge_up();
	CHECK(out("p", "c") == 104);

	/* Over a stop. The levels win over the kept values. */
	stop("p");
	start("p");
	CHECK(out("p", "c") == 104 && out_flag("p", "l", 0));
	stop("p");
	on("c", "load", 1);
	on("l", "reset", 1);
	start("p");
	CHECK(out("p", "c") == 200 && !out_flag("p", "l", 0));
	on("c", "reset", 1);
	on("c", "load", 0);
	on("c", "reset", 0);
	on("l", "reset", 0);
	stop("p");
	start("p");
	CHECK(out("p", "c") == 0 && !out_flag("p", "l", 0)); /* a kept 0 is no missing one */

	/* Without retain: preset, and false. */
	edge_up();
	on("l", "set", 1);
	on("l", "set", 0);
	on("c", "retain", 0);
	on("l", "retain", 0);
	stop("p");
	start("p");
	CHECK(out("p", "c") == 200 && !out_flag("p", "l", 0));
	power_cut();
}

/* All 512, each its own place. */
static void test_full(void)
{
	setup("full");
	new_graph("p");
	char name[16];
	for (int i = 0; i < 512; i++) {
		snprintf(name, sizeof(name), "k%d", i);
		add_keep("p", name);
		set("p", name, i + 0.25);
	}
	start("p");
	CHECK_STREQ(logs, "");
	save("p");
	power_cycle();
	CHECK_STREQ(logs, "");
	load("p");
	start("p");
	for (int i = 0; i < 512; i++) {
		snprintf(name, sizeof(name), "k%d", i);
		CHECK(out("p", name) == i + 0.25);
	}
	power_cut();
}

/* The POSIX store: a file of the area's size, kept when opened again. */
static void test_posix_store(void)
{
	char path[PAL_PATH_MAX];
	snprintf(path, sizeof(path), "%s/%s", root, POSIX_RETAIN_FILE_NAME);
	HakkasRetainStore s;
	uint8_t buf[RETAIN_RING_SIZE], zero[RETAIN_RING_SIZE] = {0};
	CHECK(posix_retain_store_open(path, &s));
	CHECK(s.size == 32768);
	CHECK(s.read(s.ctx, s.size - 64, buf, 64) == 0 && memcmp(buf, zero, 64) == 0);
	CHECK(s.write(s.ctx, 128, "retained", 8) == 0 && s.flush(s.ctx) == 0);
	CHECK(s.read(s.ctx, s.size - 32, buf, 64) != 0); /* past the end */
	posix_retain_store_close(&s);
	struct pal_stat info = {0};
	CHECK(pal_storage_stat(path, &info) == PAL_OK && info.size == 32768);
	CHECK(posix_retain_store_open(path, &s));
	CHECK(s.read(s.ctx, 128, buf, 8) == 0 && memcmp(buf, "retained", 8) == 0);
	posix_retain_store_close(&s);
	logs[0] = '\0';
	CHECK(!posix_retain_store_open("/nonexistent/x", &s));
	CHECK(strstr(logs, "no value is retained") != NULL);
}

static int remove_entry(const char *path, const struct stat *sb, int flag, struct FTW *ftw)
{
	(void)sb;
	(void)flag;
	(void)ftw;
	return remove(path);
}

int main(void)
{
	CHECK(pal_init() == PAL_OK);
	CHECK(log_add_sink(sink, NULL));
	if (mkdtemp(root) == NULL)
		return 1;
	CHECK(block_types_register_builtins() == BLOCK_TYPES_OK);
	CHECK(block_types_register(&keep_type) == BLOCK_TYPES_OK);
	CHECK(block_types_register(&keep_bool_type) == BLOCK_TYPES_OK);
	RUN(test_keeps);
	RUN(test_interval);
	RUN(test_ring);
	RUN(test_cut);
	RUN(test_map);
	RUN(test_composites);
	RUN(test_failures_are_survived);
	RUN(test_counter_and_latch);
	RUN(test_full);
	RUN(test_posix_store);
	nftw(root, remove_entry, 16, FTW_DEPTH | FTW_PHYS);
	return test_result();
}
