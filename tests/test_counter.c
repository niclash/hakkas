/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * process/Counter (03 §3.13, blocktypes/counter.c), driven in a graph with
 * explicit engine time as tests/test_process_more.c does.
 */
#include "test.h"

#include <math.h>
#include <stdint.h>

#include "blocktypes/block_types.h"
#include "graphs/deadlines.h"
#include "graphs/graph.h"

static Runtime rt;
static Graph *gr;
static Block *blk;

static Block *add(const char *name, const char *type)
{
	Block *b = NULL;
	CHECK(graph_create_block(gr, name, block_types_get(type), NULL, &b) == GRAPH_OK);
	return b;
}

static void setup(void)
{
	runtime_init(&rt);
	gr = graph_create(&rt);
	CHECK(gr != NULL);
	blk = add("B", "process/Counter");
}

static void teardown(void)
{
	graph_destroy(gr);
	gr = NULL;
	CHECK(deadline_heap_len(&rt.timers) == 0);
	runtime_deinit(&rt);
}

static void drain(void)
{
	runtime_drain(&rt, SIZE_MAX);
}

static void set_on(const char *node, const char *port, double v)
{
	Linkable l = linkable_from_f64(v);
	CHECK(graph_add_initial(gr, node, port, &l) == GRAPH_OK);
	drain();
}

static void set(const char *port, double v)
{
	set_on("B", port, v);
}

static void pulse(const char *port, int times)
{
	for (int i = 0; i < times; i++) {
		set(port, 1);
		set(port, 0);
	}
}

/* Start at now, without the loop's timers: the start is not over yet. */
static void start_only(uint64_t now)
{
	runtime_set_now(&rt, now);
	graph_start(gr);
	drain();
}

static void fire(void)
{
	runtime_fire_timers(&rt, rt.now_ms);
	drain();
}

static void start(uint64_t now)
{
	start_only(now);
	fire();
}

static double count(void)
{
	const Linkable *v = block_output_value(blk, 0);
	CHECK(v->type == LINKABLE_F64);
	return linkable_to_f64(v);
}

static bool flag(uint32_t i)
{
	const Linkable *v = block_output_value(blk, i);
	CHECK(v->type == LINKABLE_BOOL);
	return linkable_to_bool(v);
}

#define reached() flag(1)
#define empty() flag(2)

static void test_ports(void)
{
	static const char *const ins[] = {"up", "down", "reset", "load",
					 "preset", "target", "retain"};
	static const char *const outs[] = {"count", "reached", "empty"};
	const BlockTypeDef *t = block_types_get("process/Counter");
	CHECK(t != NULL && t->input_count == 7 && t->output_count == 3);
	for (uint32_t i = 0; i < 7; i++) {
		CHECK_STREQ(t->inputs[i].name, ins[i]);
		CHECK_STREQ(t->inputs[i].type, i == 4 || i == 5 ? "number" : "bool");
	}
	for (uint32_t i = 0; i < 3; i++) {
		CHECK_STREQ(t->outputs[i].name, outs[i]);
		CHECK_STREQ(t->outputs[i].type, i < 1 ? "number" : "bool");
	}
	CHECK(t->compute_on_input && t->timer == TIMER_SCHEDULED && t->change_threshold == 0);
}

static void test_counting(void)
{
	setup();
	start(0);
	CHECK(count() == 0 && !reached() && empty()); /* target 0: none */
	pulse("up", 3);
	CHECK(count() == 3 && !reached() && !empty());
	set("up", 1);
	set("up", 5); /* still true: no edge */
	CHECK(count() == 4);
	set("down", 1); /* also while up is true */
	CHECK(count() == 3);
	set("down", 0);
	pulse("down", 4);
	CHECK(count() == -1 && empty());

	set("target", 2);
	CHECK(!reached());
	set("up", 0);
	pulse("up", 3);
	CHECK(count() == 2 && reached());
	pulse("up", 1);
	CHECK(reached());
	set("target", 3.6); /* rounded: 4 */
	CHECK(!reached());
	pulse("up", 1);
	CHECK(count() == 4 && reached());
	set("target", -1);
	CHECK(!reached());
	set("target", INFINITY);
	CHECK(!reached());
	teardown();
}

static void test_reset_load(void)
{
	setup();
	start(0);
	pulse("up", 3);
	set("preset", 10); /* after the start: only through load */
	CHECK(count() == 3);
	set("load", 1);
	CHECK(count() == 10);
	pulse("up", 2); /* not counted */
	CHECK(count() == 10);
	set("preset", 12); /* followed while load is true */
	CHECK(count() == 12);
	set("reset", 1); /* wins over load */
	CHECK(count() == 0 && empty());
	set("reset", 0);
	CHECK(count() == 12);
	set("load", 0);
	pulse("down", 2);
	CHECK(count() == 10);
	/* An up that rose during reset does not count when reset ends. */
	set("reset", 1);
	set("up", 1);
	set("reset", 0);
	CHECK(count() == 0);
	teardown();
}

static void test_range(void)
{
	setup();
	set("preset", 1e300);
	start(0);
	CHECK(count() == 9007199254740992.0);
	pulse("up", 1);
	CHECK(count() == 9007199254740992.0);
	pulse("down", 1);
	CHECK(count() == 9007199254740991.0);
	set("load", 1);
	set("preset", NAN);
	CHECK(count() == 0);
	set("preset", 2.5);
	CHECK(count() == 3);
	set("preset", -0.2);
	CHECK(count() == 0 && !signbit(count()));
	teardown();
}

static void test_start(void)
{
	/* A fixed preset is the start value; inputs already true are no edges. */
	setup();
	set("preset", 7);
	set("up", 1);
	start(0);
	CHECK(count() == 7);
	set("up", 0);
	pulse("up", 1);
	CHECK(count() == 8);
	/* STOP changes nothing; the next start begins from preset again. */
	graph_stop(gr);
	drain();
	CHECK(count() == 8);
	start(100);
	CHECK(count() == 7);
	/* reset at the start wins, and the preset is not taken up later. */
	graph_stop(gr);
	set("reset", 1);
	start_only(200);
	CHECK(count() == 0);
	set("reset", 0);
	set("preset", 9);
	CHECK(count() == 0);
	teardown();

	/* A preset that arrives during the start keeps the edges counted. */
	setup();
	start_only(0);
	pulse("up", 2);
	CHECK(count() == 2);
	set("preset", 100);
	CHECK(count() == 102);
	fire();
	CHECK(count() == 102);
	set("preset", 500); /* the start is over */
	CHECK(count() == 102);
	pulse("up", 1);
	CHECK(count() == 103);
	teardown();
}

/* A preset from another block, whichever of the two
 * was created (so starts) first. */
static void test_preset_from_block(void)
{
	for (int before = 0; before < 2; before++) {
		runtime_init(&rt);
		gr = graph_create(&rt);
		if (before)
			add("R", "math/Add2");
		blk = add("B", "process/Counter");
		if (!before)
			add("R", "math/Add2");
		set_on("R", "in1", 1234);
		CHECK(graph_connect(gr, "R", "out", "B", "preset", NULL) == GRAPH_OK);
		start(50);
		CHECK(count() == 1234);
		pulse("up", 1);
		CHECK(count() == 1235);
		set_on("R", "in1", 1);
		CHECK(count() == 1235);
		teardown();
	}
}

int main(void)
{
	CHECK(block_types_register_builtins() == BLOCK_TYPES_OK);
	RUN(test_ports);
	RUN(test_counting);
	RUN(test_reset_load);
	RUN(test_range);
	RUN(test_start);
	RUN(test_preset_from_block);
	return test_result();
}
