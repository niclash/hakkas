/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * The process/ types of 03 §3.2-§3.9 and §7.1 (blocktypes/process_more.c),
 * process/Latch (03 §3.14), timing/Delay (03 §3.4) and timing/Pulse (03 §3.15):
 * their ports, and their behavior in a graph driven with explicit engine
 * time like tests/test_pid.c — inputs are set as initials, the tests play the
 * engine loop (runtime_fire_timers, then drain).
 */
#include "test.h"

#include <math.h>
#include <stdint.h>
#include <strings.h>

#include "blocktypes/block_types.h"
#include "graphs/deadlines.h"
#include "graphs/graph.h"

static Runtime rt;
static Graph *gr;
static Block *blk;

/* ---- Helpers ---------------------------------------------------------------- */

/* A graph with one block "B" of type, every input at its resting value. */
static void setup(const char *type)
{
	runtime_init(&rt);
	gr = graph_create(&rt);
	CHECK(gr != NULL);
	blk = NULL;
	CHECK(graph_create_block(gr, "B", block_types_get(type), NULL, &blk) == GRAPH_OK);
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

/* Set an input at engine time now (an initial: delivered at once). */
static void set_at(uint64_t now, const char *port, Linkable v)
{
	runtime_set_now(&rt, now);
	CHECK(graph_add_initial(gr, "B", port, &v) == GRAPH_OK);
	linkable_clear(&v);
	drain();
}

static void set(const char *port, double v)
{
	set_at(rt.now_ms, port, linkable_from_f64(v));
}

static inline void set_bool(const char *port, bool v)
{
	set_at(rt.now_ms, port, linkable_from_bool(v));
}

static void set_str(const char *port, const char *text)
{
	Linkable v = {0};
	CHECK(linkable_from_string(&v, text, strlen(text)));
	set_at(rt.now_ms, port, v);
}

static void start_at(uint64_t now)
{
	runtime_set_now(&rt, now);
	graph_start(gr);
	drain();
}

static void stop_at(uint64_t now)
{
	runtime_set_now(&rt, now);
	graph_stop(gr);
	drain();
}

/* One engine loop iteration at time now. Returns the expiries fired. */
static size_t fire(uint64_t now)
{
	size_t n = runtime_fire_timers(&rt, now);
	drain();
	return n;
}

static uint64_t next_due(void)
{
	uint64_t due;
	return runtime_next_deadline(&rt, &due) ? due : UINT64_MAX;
}

static const Linkable *output(const char *port)
{
	int32_t i = block_output_index(blk, port);
	CHECK(i >= 0);
	return block_output_value(blk, (uint32_t)(i < 0 ? 0 : i));
}

static double num(const char *port)
{
	const Linkable *v = output(port);
	CHECK(v->type == LINKABLE_F64);
	return linkable_to_f64(v);
}

static bool flag(const char *port)
{
	const Linkable *v = output(port);
	CHECK(v->type == LINKABLE_BOOL);
	return linkable_to_bool(v);
}

static bool near(double a, double b)
{
	if (a == b || fabs(a - b) <= 1e-9 * fmax(1.0, fabs(b)))
		return true;
	fprintf(stderr, "  got %.17g, expected %.17g\n", a, b);
	return false;
}

/* The type's ports: names "in1:number,in2:bool" etc., in order. */
static void check_ports(const char *type, const char *const *ins, size_t n_in,
			const char *const *outs, size_t n_out)
{
	const BlockTypeDef *t = block_types_get(type);
	CHECK(t != NULL);
	if (t == NULL)
		return;
	CHECK(t->input_count == n_in && t->output_count == n_out);
	for (size_t k = 0; k < 2; k++) {
		const PortDescriptor *ports = k == 0 ? t->inputs : t->outputs;
		const char *const *want = k == 0 ? ins : outs;
		size_t n = k == 0 ? n_in : n_out;
		if (n != (k == 0 ? t->input_count : t->output_count))
			continue;
		for (size_t j = 0; j < n; j++) {
			char name[64];
			const char *colon = strchr(want[j], ':');
			snprintf(name, sizeof(name), "%.*s", (int)(colon - want[j]), want[j]);
			CHECK_STREQ(ports[j].name, name);
			CHECK_STREQ(ports[j].type, colon + 1);
			CHECK(ports[j].description != NULL && ports[j].description[0] != '\0');
			CHECK(!ports[j].addressable && ports[j].inner == NULL);
		}
	}
}

#define CHECK_PORTS(type, ins, outs) \
	check_ports(type, ins, sizeof(ins) / sizeof(ins[0]), outs, sizeof(outs) / sizeof(outs[0]))

/* ---- process/Curve (03 §3.2) ------------------------------------------------ */

static void curve_points(const double *x, const double *y)
{
	char port[16]; /* "y" and any int: no truncation warning */
	for (int i = 0; i < 7; i++) {
		snprintf(port, sizeof(port), "x%d", i + 1);
		set(port, x[i]);
		snprintf(port, sizeof(port), "y%d", i + 1);
		set(port, y[i]);
	}
}

static void test_curve_ports(void)
{
	static const char *const ins[] = {
		"input:number", "x1:number", "x2:number", "x3:number", "x4:number",
		"x5:number",	"x6:number", "x7:number", "y1:number", "y2:number",
		"y3:number",	"y4:number", "y5:number", "y6:number", "y7:number",
	};
	static const char *const outs[] = {"output:number", "min:bool", "max:bool"};
	CHECK_PORTS("process/Curve", ins, outs);
	const BlockTypeDef *t = block_types_get("process/Curve");
	CHECK(t->compute_on_input && t->timer == TIMER_NONE && t->state_size == 0);
	CHECK(isnan(t->change_threshold));
}

/* The spec's example: unused points at (0, 0) after positive X drop out. */
static void test_curve_example(void)
{
	static const double x[7] = {0, 10, 20, 30, 0, 0, 0};
	static const double y[7] = {5, 15, 15, 40, 0, 0, 0};
	setup("process/Curve");
	start_at(0);
	curve_points(x, y);
	static const struct {
		double in, out;
		bool min, max;
	} cases[] = {
		{-3, 5, true, false},  {0, 5, false, false},   {5, 10, false, false},
		{10, 15, false, false}, {15, 15, false, false}, {25, 27.5, false, false},
		{30, 40, false, false}, {99, 40, false, true},
	};
	for (size_t k = 0; k < sizeof(cases) / sizeof(cases[0]); k++) {
		set("input", cases[k].in);
		CHECK(near(num("output"), cases[k].out));
		CHECK(flag("min") == cases[k].min);
		CHECK(flag("max") == cases[k].max);
	}
	teardown();
}

static void test_curve_points_used(void)
{
	setup("process/Curve");
	start_at(0);
	/* At rest every point is (0, 0): one point, output 0. */
	set("input", 4);
	CHECK(near(num("output"), 0) && flag("max") && !flag("min"));
	set("input", -4);
	CHECK(near(num("output"), 0) && flag("min") && !flag("max"));

	/* Falling X: point 3 (X 5, below point 2's 20) is skipped. */
	static const double x[7] = {0, 20, 5, 40, 0, 0, 0};
	static const double y[7] = {0, 20, 99, 0, 0, 0, 0};
	curve_points(x, y);
	set("input", 10);
	CHECK(near(num("output"), 10));
	set("input", 30);
	CHECK(near(num("output"), 10)); /* between (20,20) and (40,0) */

	/* A curve below 0: the unused points copy the last one. */
	static const double xn[7] = {-30, -20, -10, -10, -10, -10, -10};
	static const double yn[7] = {1, 2, 4, 4, 4, 4, 4};
	curve_points(xn, yn);
	set("input", -15);
	CHECK(near(num("output"), 3));
	set("input", 0);
	CHECK(near(num("output"), 4) && flag("max"));

	/* A non-finite X is skipped, also as point 1. */
	set("x1", NAN);
	set("input", -40);
	CHECK(near(num("output"), 2) && flag("min")); /* the curve starts at (-20, 2) */
	set("x1", INFINITY);
	CHECK(near(num("output"), 2));
	teardown();
}

static void test_curve_edge_cases(void)
{
	setup("process/Curve");
	set("x2", 10);
	set("y2", 100);
	set("input", 2.5);
	start_at(0);
	CHECK(near(num("output"), 25)); /* START computes */
	set("input", NAN);
	CHECK(isnan(num("output")) && !flag("min") && !flag("max"));
	/* No point used: output 0. */
	for (int i = 1; i <= 7; i++) {
		char port[4];
		snprintf(port, sizeof(port), "x%d", i);
		set(port, NAN);
	}
	set("input", 3);
	CHECK(near(num("output"), 0) && !flag("min") && !flag("max"));
	/* STOP changes nothing. */
	stop_at(10);
	CHECK(near(num("output"), 0));
	teardown();
}

/* ---- process/AutoMan (03 §3.3) ---------------------------------------------- */

static void test_automan(void)
{
	static const char *const ins[] = {"input:number", "override:bool", "manual:number"};
	static const char *const outs[] = {"output:number"};
	CHECK_PORTS("process/AutoMan", ins, outs);
	const BlockTypeDef *t = block_types_get("process/AutoMan");
	CHECK(t->compute_on_input && t->timer == TIMER_NONE && t->state_size == 0);

	setup("process/AutoMan");
	set("input", 12);
	set("manual", 40);
	start_at(0);
	CHECK(near(num("output"), 12)); /* at rest: not overridden */
	set("input", 13);
	CHECK(near(num("output"), 13));
	set_bool("override", true);
	CHECK(near(num("output"), 40)); /* at once, no bumpless transfer */
	set("input", 14);
	CHECK(near(num("output"), 40));
	set("manual", 41);
	CHECK(near(num("output"), 41));
	set_bool("override", false);
	CHECK(near(num("output"), 14));
	stop_at(10);
	set("input", 15); /* a stopped graph computes nothing */
	CHECK(near(num("output"), 14));
	start_at(20);
	CHECK(near(num("output"), 15));
	teardown();
}

/* ---- process/Alarm (03 §7.1) ------------------------------------------------ */

static const char *const alarm_states[] = {
	"normal", "activated", "deactivated", "reactivated", "acknowledged", "disabled", "blocked",
};

/* The alarm is in state name (e.g. "Activated"): its boolean output alone is
 * true, and the state string names it. */
static bool alarm_is(const char *name)
{
	bool ok = true;
	for (size_t i = 0; i < sizeof(alarm_states) / sizeof(alarm_states[0]); i++) {
		bool want = strcasecmp(alarm_states[i], name) == 0;
		if (flag(alarm_states[i]) != want)
			ok = false;
	}
	const Linkable *v = output("state");
	if (v->type != LINKABLE_STRING || strcmp(v->as.s, name) != 0)
		ok = false;
	if (!ok)
		fprintf(stderr, "  not in state %s (state output: %s)\n", name,
			v->type == LINKABLE_STRING ? v->as.s : "?");
	return ok;
}

static void ack(void)
{
	set_bool("acknowledge", true);
	set_bool("acknowledge", false);
}

static void test_alarm_ports(void)
{
	static const char *const ins[] = {"input:bool",	  "acknowledge:bool", "block:bool",
					  "disable:bool", "category:string",  "class:string"};
	static const char *const outs[] = {
		"normal:bool",	     "activated:bool", "deactivated:bool", "reactivated:bool",
		"acknowledged:bool", "disabled:bool",  "blocked:bool",	   "state:string",
	};
	CHECK_PORTS("process/Alarm", ins, outs);
	const BlockTypeDef *t = block_types_get("process/Alarm");
	CHECK(t->compute_on_input && t->timer == TIMER_NONE && t->state_size > 0);
}

/* The transition table, every row. */
static void test_alarm_transitions(void)
{
	setup("process/Alarm");
	start_at(0);
	CHECK(alarm_is("Normal")); /* at rest: enabled, not blocked */
	ack();
	CHECK(alarm_is("Normal")); /* Ack in Normal: nothing */
	set_bool("input", true);
	CHECK(alarm_is("Activated"));
	set_bool("input", false);
	CHECK(alarm_is("Deactivated"));
	set_bool("input", true);
	CHECK(alarm_is("Reactivated"));
	set_bool("input", false);
	CHECK(alarm_is("Deactivated"));
	set_bool("input", true);
	ack();
	CHECK(alarm_is("Acknowledged")); /* from Reactivated */
	ack();
	CHECK(alarm_is("Acknowledged"));
	set_bool("input", false);
	CHECK(alarm_is("Normal"));

	set_bool("input", true);
	ack();
	CHECK(alarm_is("Acknowledged")); /* from Activated */
	set_bool("input", false);
	set_bool("input", true);
	CHECK(alarm_is("Activated"));
	set_bool("input", false);
	ack();
	CHECK(alarm_is("Normal")); /* from Deactivated */

	/* Holding acknowledge does nothing more: only its rising edge counts. */
	set_bool("acknowledge", true);
	set_bool("input", true);
	CHECK(alarm_is("Activated"));
	set("input", 1); /* the same condition again: no change */
	CHECK(alarm_is("Activated"));
	set_bool("acknowledge", false);
	CHECK(alarm_is("Activated"));
	ack();
	CHECK(alarm_is("Acknowledged"));
	teardown();
}

static void test_alarm_disable_block(void)
{
	setup("process/Alarm");
	set_bool("input", true);
	start_at(0);
	CHECK(alarm_is("Activated")); /* START: Normal, then the condition */

	set_bool("block", true);
	CHECK(alarm_is("Blocked"));
	set_bool("input", false);
	ack();
	CHECK(alarm_is("Blocked")); /* no state changes */
	set_bool("disable", true);
	CHECK(alarm_is("Disabled")); /* disable wins */
	set_bool("block", false);
	CHECK(alarm_is("Disabled"));
	set_bool("block", true);
	set_bool("disable", false);
	CHECK(alarm_is("Blocked"));
	set_bool("block", false);
	CHECK(alarm_is("Normal")); /* Normal, then input (false) */

	set_bool("input", true);
	ack();
	CHECK(alarm_is("Acknowledged"));
	set_bool("disable", true);
	CHECK(alarm_is("Disabled"));
	set_bool("disable", false);
	CHECK(alarm_is("Activated")); /* a new alarm: Normal, then the condition */
	teardown();

	/* Started disabled or blocked. */
	setup("process/Alarm");
	set_bool("disable", true);
	set_bool("block", true);
	set_bool("input", true);
	start_at(0);
	CHECK(alarm_is("Disabled"));
	teardown();
	setup("process/Alarm");
	set_bool("block", true);
	start_at(0);
	CHECK(alarm_is("Blocked"));
	teardown();
}

/* category and class change nothing; nothing survives a stop. */
static void test_alarm_presentation_and_restart(void)
{
	setup("process/Alarm");
	start_at(0);
	set_bool("input", true);
	set_str("category", "Elevators");
	set_str("class", "A");
	CHECK(alarm_is("Activated"));
	set_str("class", "X");
	CHECK(alarm_is("Activated"));
	ack();
	CHECK(alarm_is("Acknowledged"));
	stop_at(10);
	CHECK(alarm_is("Acknowledged")); /* STOP changes nothing */
	start_at(20);
	CHECK(alarm_is("Activated")); /* the acknowledgement did not survive */
	teardown();
}

/* ---- timing/Delay (03 §3.4) ------------------------------------------------ */

static void set_bool_at(uint64_t now, const char *port, bool v)
{
	set_at(now, port, linkable_from_bool(v));
}

static void test_delay(void)
{
	static const char *const ins[] = {"input:bool", "ms:number", "mode:number"};
	static const char *const outs[] = {"output:bool"};
	CHECK_PORTS("timing/Delay", ins, outs);
	const BlockTypeDef *t = block_types_get("timing/Delay");
	CHECK(t->compute_on_input && t->timer == TIMER_SCHEDULED && t->state_size > 0);

	/* START: output = input at once. */
	setup("timing/Delay");
	set("ms", 1000);
	set_bool("input", true);
	start_at(0);
	CHECK(flag("output"));
	CHECK(next_due() == UINT64_MAX);

	/* Both edges are delayed; every change starts the wait over. */
	set_bool_at(100, "input", false);
	CHECK(flag("output") && next_due() == 1100);
	set_bool_at(600, "input", true); /* back to output's value: nothing pending */
	CHECK(flag("output") && next_due() == UINT64_MAX);
	set_bool_at(700, "input", false);
	CHECK(next_due() == 1700);
	CHECK(fire(1699) == 0 && flag("output"));
	CHECK(fire(1700) == 1 && !flag("output"));
	CHECK(next_due() == UINT64_MAX);

	/* A pulse shorter than the delay never gets through. */
	set_bool_at(2000, "input", true);
	set_bool_at(2500, "input", false);
	CHECK(!flag("output") && next_due() == UINT64_MAX);
	/* The same value again is no change. */
	set_bool_at(3000, "input", true);
	set_at(3400, "input", linkable_from_f64(5));
	CHECK(next_due() == 4000);
	/* A late timer applies the change then. */
	CHECK(fire(4250) == 1 && flag("output"));

	/* ms changed during a wait counts from the change of input. */
	set_bool_at(5000, "input", false);
	set_at(5100, "ms", linkable_from_f64(300));
	CHECK(next_due() == 5300);
	/* Already lasted that long: at an expiry due at once, not in the compute. */
	set_at(5200, "ms", linkable_from_f64(150));
	CHECK(flag("output") && next_due() == 5200);
	CHECK(fire(5200) == 1 && !flag("output") && next_due() == UINT64_MAX);
	teardown();
}

/* ms <= 0, NaN or infinite: no delay (its resting value 0), the
 * change taking effect at an expiry due at once, after the changes queued. */
static void test_delay_none(void)
{
	setup("timing/Delay");
	start_at(0);
	CHECK(!flag("output"));
	set_bool_at(10, "input", true);
	CHECK(!flag("output") && next_due() == 10);
	CHECK(fire(10) == 1 && flag("output") && next_due() == UINT64_MAX);
	set_at(20, "ms", linkable_from_f64(-5));
	set_bool_at(30, "input", false);
	CHECK(fire(30) == 1 && !flag("output"));
	set_at(40, "ms", linkable_from_f64(NAN));
	set_bool_at(50, "input", true);
	CHECK(fire(50) == 1 && flag("output"));
	/* An ms delivered before that expiry applies to the change. */
	set_bool_at(55, "input", false);
	set_at(55, "ms", linkable_from_f64(20));
	CHECK(flag("output") && next_due() == 75);
	CHECK(fire(75) == 1 && !flag("output"));
	/* Rounded to whole milliseconds. */
	set_at(80, "ms", linkable_from_f64(99.6));
	set_bool_at(90, "input", true);
	CHECK(next_due() == 190);
	/* A stop cancels the wait; the start (mode 0) takes input at once. */
	stop_at(100);
	CHECK(next_due() == UINT64_MAX);
	start_at(110);
	CHECK(flag("output") && next_due() == UINT64_MAX);
	teardown();
}

/* mode 1: only the rising edge is delayed (an on-delay). */
static void test_delay_rising(void)
{
	/* START: output false, and a true input waits the full time. */
	setup("timing/Delay");
	set("ms", 1000);
	set("mode", 1);
	set_bool("input", true);
	start_at(0);
	CHECK(!flag("output") && next_due() == 1000);
	/* The falling edge passes at once and ends the wait. */
	set_bool_at(400, "input", false);
	CHECK(!flag("output") && next_due() == UINT64_MAX);
	set_bool_at(500, "input", true);
	CHECK(!flag("output") && next_due() == 1500);
	CHECK(fire(1500) == 1 && flag("output"));
	set_bool_at(2000, "input", false);
	CHECK(!flag("output") && next_due() == UINT64_MAX);

	/* A change of mode applies to the wait: an edge no longer delayed passes. */
	set_bool_at(3000, "input", true);
	CHECK(next_due() == 4000);
	set_at(3100, "mode", linkable_from_f64(2));
	CHECK(flag("output") && next_due() == UINT64_MAX);
	/* Rounded; 1.4 is 1. Back to rising, the next fall passes at once. */
	set_at(3200, "mode", linkable_from_f64(1.4));
	set_bool_at(3300, "input", false);
	CHECK(!flag("output"));

	/* Started false: nothing pending. */
	stop_at(4000);
	start_at(4100);
	CHECK(!flag("output") && next_due() == UINT64_MAX);

	/* Started true with ms 0: not in the START compute, but at the
	 * first expiry, after the values sent at the start. */
	stop_at(5000);
	set("ms", 0);
	set_bool("input", true);
	start_at(5100);
	CHECK(!flag("output") && next_due() == 5100);
	set_at(5100, "ms", linkable_from_f64(2000)); /* delivered after the start */
	CHECK(!flag("output") && next_due() == 7100);
	CHECK(fire(7100) == 1 && flag("output"));
	stop_at(8000);
	set("ms", 0);
	start_at(8100);
	CHECK(fire(8100) == 1 && flag("output"));
	teardown();
}

/* mode 2: only the falling edge is delayed (an off-delay). */
static void test_delay_falling(void)
{
	/* START: a true input passes at once. */
	setup("timing/Delay");
	set("ms", 1000);
	set("mode", 2);
	set_bool("input", true);
	start_at(0);
	CHECK(flag("output") && next_due() == UINT64_MAX);
	set_bool_at(100, "input", false);
	CHECK(flag("output") && next_due() == 1100);
	/* The rising edge ends the wait. */
	set_bool_at(200, "input", true);
	CHECK(flag("output") && next_due() == UINT64_MAX);
	set_bool_at(300, "input", false);
	/* A change of mode to both: the wait goes on, from the change of input. */
	set_at(800, "mode", linkable_from_f64(0));
	CHECK(flag("output") && next_due() == 1300);
	set_at(900, "mode", linkable_from_f64(2));
	CHECK(fire(1300) == 1 && !flag("output"));
	/* Any other mode is both edges: 3, NaN. */
	set_at(1400, "mode", linkable_from_f64(3));
	set_bool_at(1500, "input", true);
	CHECK(!flag("output") && next_due() == 2500);
	set_at(1600, "mode", linkable_from_f64(NAN));
	CHECK(!flag("output") && next_due() == 2500);
	teardown();
}

/* ---- process/Trigger (03 §3.5) ---------------------------------------------- */

static void test_trigger(void)
{
	static const char *const ins[] = {"arm:bool", "fire:bool"};
	static const char *const outs[] = {"output:bool"};
	CHECK_PORTS("process/Trigger", ins, outs);
	const BlockTypeDef *t = block_types_get("process/Trigger");
	CHECK(t->compute_on_input && t->timer == TIMER_NONE && t->state_size > 0);

	setup("process/Trigger");
	start_at(0);
	CHECK(!flag("output"));
	set_bool("fire", true); /* fire rises, also while not armed */
	CHECK(flag("output"));
	set_bool("arm", true); /* arm rises while fire is true: false */
	CHECK(!flag("output"));
	set_bool("fire", false);
	CHECK(!flag("output"));
	set_bool("fire", true);
	CHECK(flag("output"));
	set_bool("fire", false); /* falling edges change nothing */
	set_bool("arm", false);
	CHECK(flag("output"));
	set_bool("arm", true);
	CHECK(!flag("output"));
	set("arm", 2); /* still true: no edge */
	set_bool("fire", true);
	CHECK(flag("output"));
	set("fire", 7);
	CHECK(flag("output"));
	teardown();

	/* Inputs true at the start are no edges. */
	setup("process/Trigger");
	set_bool("fire", true);
	start_at(0);
	CHECK(!flag("output"));
	set_bool("arm", true);
	set_bool("arm", false);
	CHECK(!flag("output"));
	set_bool("fire", false);
	set_bool("fire", true);
	CHECK(flag("output"));
	stop_at(10);
	CHECK(flag("output")); /* STOP changes nothing */
	start_at(20);
	CHECK(!flag("output")); /* fire still true: no edge at the restart */
	teardown();
}

/* ---- process/Latch (03 §3.14) ----------------------------------------------- */

static void test_latch(void)
{
	static const char *const ins[] = {"set:bool", "reset:bool", "set_wins:bool",
					 "retain:bool"};
	static const char *const outs[] = {"output:bool"};
	CHECK_PORTS("process/Latch", ins, outs);

	setup("process/Latch");
	start_at(0);
	CHECK(!flag("output"));
	set_bool("set", true);
	CHECK(flag("output"));
	set_bool("set", false); /* held */
	CHECK(flag("output"));
	set_bool("reset", true);
	CHECK(!flag("output"));
	set_bool("reset", false);
	CHECK(!flag("output"));
	/* Both true: reset wins, or set with set_wins, re-evaluated at once. */
	set_bool("reset", true);
	set_bool("set", true);
	CHECK(!flag("output"));
	set_bool("set_wins", true);
	CHECK(flag("output"));
	set_bool("set", false);
	CHECK(!flag("output"));
	set_bool("set", true);
	set_bool("set_wins", false);
	CHECK(!flag("output"));
	/* It acts on levels: set still true when reset ends sets it. */
	set_bool("reset", false);
	CHECK(flag("output"));
	/* STOP changes nothing; a start forgets the held value. */
	set_bool("set", false);
	stop_at(10);
	CHECK(flag("output"));
	start_at(20);
	CHECK(!flag("output"));
	stop_at(30);
	set_bool("set", true);
	start_at(40); /* a set true at the start counts */
	CHECK(flag("output"));
	teardown();
}

/* ---- timing/Pulse (03 §3.15) ------------------------------------------------ */

static void test_pulse(void)
{
	static const char *const ins[] = {"input:bool", "ms:number"};
	static const char *const outs[] = {"output:bool"};
	CHECK_PORTS("timing/Pulse", ins, outs);

	setup("timing/Pulse");
	set("ms", 1000);
	set_bool("input", true);
	start_at(0); /* true at the start: no edge */
	CHECK(!flag("output") && next_due() == UINT64_MAX);
	set_bool_at(100, "input", false);
	set_bool_at(200, "input", true);
	CHECK(flag("output") && next_due() == 1200);
	/* Edges during the pulse are ignored, also one still true at its end. */
	set_bool_at(300, "input", false);
	CHECK(flag("output") && next_due() == 1200);
	set_bool_at(400, "input", true);
	CHECK(next_due() == 1200);
	CHECK(fire(1199) == 0 && flag("output"));
	CHECK(fire(1200) == 1 && !flag("output") && next_due() == UINT64_MAX);
	set_at(1300, "input", linkable_from_f64(5)); /* still true */
	CHECK(!flag("output"));
	/* A new edge starts the next; a late timer ends it late. */
	set_bool_at(1400, "input", false);
	set_bool_at(1500, "input", true);
	CHECK(flag("output") && next_due() == 2500);
	CHECK(fire(2700) == 1 && !flag("output"));

	/* A change of ms applies to the pulse, counted from its edge; one that is
	 * then over ends at an expiry due at once. */
	set_bool_at(3000, "input", false);
	set_bool_at(3000, "input", true);
	set_at(3100, "ms", linkable_from_f64(299.6));
	CHECK(flag("output") && next_due() == 3300);
	set_at(3200, "ms", linkable_from_f64(50));
	CHECK(flag("output") && next_due() == 3200);
	CHECK(fire(3200) == 1 && !flag("output"));

	/* Nothing survives a stop. */
	set_at(4000, "ms", linkable_from_f64(1000));
	set_bool_at(4000, "input", false);
	set_bool_at(4000, "input", true);
	stop_at(4100);
	CHECK(next_due() == UINT64_MAX);
	start_at(4200);
	CHECK(!flag("output") && next_due() == UINT64_MAX);
	teardown();
}

/* No length: no pulse, unless one arrives in the edge's engine millisecond. */
static void test_pulse_none(void)
{
	static const double none[] = {0, -5, NAN, INFINITY};
	setup("timing/Pulse");
	start_at(0);
	for (size_t i = 0; i < 4; i++) {
		uint64_t t = 100 * (i + 1);
		set_at(t, "ms", linkable_from_f64(none[i]));
		set_bool_at(t, "input", true);
		CHECK(!flag("output") && next_due() == t);
		CHECK(fire(t) == 1 && !flag("output") && next_due() == UINT64_MAX);
		set_at(t + 10, "ms", linkable_from_f64(20)); /* too late */
		CHECK(!flag("output") && next_due() == UINT64_MAX);
		set_bool_at(t + 20, "input", false);
	}
	set("ms", 0);
	set_bool_at(900, "input", true);
	set_at(900, "ms", linkable_from_f64(50));
	CHECK(flag("output") && next_due() == 950);
	set_at(920, "ms", linkable_from_f64(0)); /* ends it */
	CHECK(next_due() == 920);
	CHECK(fire(920) == 1 && !flag("output"));
	teardown();
}

/* ---- process/Limit (03 §3.6) ------------------------------------------------ */

static void test_limit(void)
{
	static const char *const ins[] = {"input:number", "min:number", "max:number"};
	static const char *const outs[] = {"output:number"};
	CHECK_PORTS("process/Limit", ins, outs);
	const BlockTypeDef *t = block_types_get("process/Limit");
	CHECK(t->compute_on_input && t->timer == TIMER_NONE && t->state_size == 0);

	setup("process/Limit");
	set("input", -1234.5);
	start_at(0);
	CHECK(near(num("output"), -1234.5)); /* at rest: equal limits, none */
	set("min", 10);
	set("max", 20);
	CHECK(near(num("output"), 10));
	set("input", 15);
	CHECK(near(num("output"), 15));
	set("input", 25);
	CHECK(near(num("output"), 20));
	set("min", 30); /* the wrong way round: swapped, [20, 30] */
	CHECK(near(num("output"), 25));
	set("input", 35);
	CHECK(near(num("output"), 30));
	set("max", 30); /* equal: no limits */
	CHECK(near(num("output"), 35));
	set("max", NAN); /* no upper limit; min 30 */
	CHECK(near(num("output"), 35));
	set("input", 5);
	CHECK(near(num("output"), 30));
	set("input", NAN);
	CHECK(isnan(num("output")));
	teardown();
}

/* ---- process/Hysteresis (03 §3.7) ------------------------------------------- */

static void test_hysteresis(void)
{
	static const char *const ins[] = {"input:number", "threshold:number", "hysteresis:number",
					  "inverted:bool"};
	static const char *const outs[] = {"output:bool"};
	CHECK_PORTS("process/Hysteresis", ins, outs);
	const BlockTypeDef *t = block_types_get("process/Hysteresis");
	CHECK(t->compute_on_input && t->timer == TIMER_NONE && t->state_size > 0);

	setup("process/Hysteresis");
	set("threshold", 20);
	set("hysteresis", 2);
	set("input", 21); /* inside the band at the start: off */
	start_at(0);
	CHECK(!flag("output"));
	set("input", 22); /* on only above 22 */
	CHECK(!flag("output"));
	set("input", 22.5);
	CHECK(flag("output"));
	set("input", 18.5); /* inside the band: stays on */
	CHECK(flag("output"));
	set("input", 18);
	CHECK(flag("output"));
	set("input", 17.9);
	CHECK(!flag("output"));
	set("input", 21);
	CHECK(!flag("output"));

	/* inverted negates at once, the state stays. */
	set_bool("inverted", true);
	CHECK(flag("output"));
	set("input", 30);
	CHECK(!flag("output"));
	set_bool("inverted", false);
	CHECK(flag("output"));

	/* A negative hysteresis counts as positive; NaN input or threshold holds. */
	set("hysteresis", -2);
	set("input", 19);
	CHECK(flag("output"));
	set("input", NAN);
	CHECK(flag("output"));
	set("input", 10);
	CHECK(!flag("output"));
	set("threshold", NAN);
	set("input", 100);
	CHECK(!flag("output"));
	teardown();

	/* At rest: a plain comparator around 0 that keeps its state at 0. */
	setup("process/Hysteresis");
	set("input", 1);
	start_at(0);
	CHECK(flag("output"));
	set("input", 0);
	CHECK(flag("output"));
	set("input", -0.5);
	CHECK(!flag("output"));
	set("input", 0);
	CHECK(!flag("output"));
	set("hysteresis", NAN); /* counts as 0 */
	set("input", 0.1);
	CHECK(flag("output"));
	stop_at(10);
	set("input", -5);
	CHECK(flag("output")); /* stopped: nothing computes */
	start_at(20);
	CHECK(!flag("output"));
	teardown();
}

/* ---- process/Exponential, process/Logarithmic (03 §3.8) --------------------- */

static void test_exponential(void)
{
	static const char *const ins[] = {"input:number", "a:number", "b:number"};
	static const char *const outs[] = {"output:number"};
	CHECK_PORTS("process/Exponential", ins, outs);
	CHECK_PORTS("process/Logarithmic", ins, outs);

	setup("process/Exponential");
	start_at(0);
	CHECK(near(num("output"), 0)); /* at rest: 0*exp(0) */
	set("a", 2);
	CHECK(near(num("output"), 2));
	set("b", 0.5);
	set("input", 4);
	CHECK(near(num("output"), 2 * exp(2.0)));
	set("b", -1);
	CHECK(near(num("output"), 2 * exp(-4.0)));
	set("input", -1000); /* overflow: +Infinity */
	CHECK(num("output") == INFINITY);
	teardown();
}

static void test_logarithmic(void)
{
	setup("process/Logarithmic");
	start_at(0);
	CHECK(isnan(num("output"))); /* at rest: 0*ln(0) = 0*-Infinity */
	set("a", 3);
	CHECK(num("output") == -INFINITY);
	set("b", 2);
	set("input", 5);
	CHECK(near(num("output"), 3 * log(10.0)));
	set("input", -5); /* ln of a negative number */
	CHECK(isnan(num("output")));
	set("b", -2);
	CHECK(near(num("output"), 3 * log(10.0)));
	teardown();
}

/* ---- process/Integrator (03 §3.9) ------------------------------------------- */

static void test_integrator(void)
{
	static const char *const ins[] = {"input:number",   "min:number", "max:number",
					  "divisor:number", "reset:bool", "sample_ms:number"};
	static const char *const outs[] = {"output:number"};
	CHECK_PORTS("process/Integrator", ins, outs);
	const BlockTypeDef *t = block_types_get("process/Integrator");
	CHECK(t->compute_on_input && t->timer == TIMER_PERIODIC && t->period_ms == 0);
	CHECK(t->state_size > 0);

	setup("process/Integrator");
	set("sample_ms", 1000);
	set("input", 2);
	start_at(0);
	CHECK(near(num("output"), 0));
	CHECK(next_due() == 1000);
	CHECK(fire(1000) == 1);
	CHECK(near(num("output"), 2)); /* 2 x 1 s */
	set_at(1500, "input", linkable_from_f64(4));
	CHECK(near(num("output"), 3)); /* the previous input for the half second */
	CHECK(fire(2000) == 1);
	CHECK(near(num("output"), 5));
	/* A late tick integrates the time that passed. */
	CHECK(fire(4500) == 1);
	CHECK(near(num("output"), 15));

	/* divisor: hours; time already integrated keeps its scale. */
	set_at(5000, "divisor", linkable_from_f64(3600));
	CHECK(near(num("output"), 17)); /* the half second before, in seconds */
	set("input", 3600);
	CHECK(fire(6000) == 1);
	CHECK(near(num("output"), 18)); /* 3600 per hour for a second */
	set_at(6000, "divisor", linkable_from_f64(-1)); /* <= 0: seconds */
	set("input", -2);
	CHECK(fire(7000) == 1);
	CHECK(near(num("output"), 16));
	teardown();
}

static void test_integrator_limits_reset(void)
{
	setup("process/Integrator");
	set("min", -5);
	set("max", 10);
	set("input", 4);
	start_at(0); /* without sample_ms: only on input changes */
	CHECK(next_due() == UINT64_MAX);
	set_at(2000, "input", linkable_from_f64(4.0001));
	CHECK(near(num("output"), 8));
	set_at(5000, "input", linkable_from_f64(-1));
	CHECK(near(num("output"), 10)); /* held at max, not wound up */
	set_at(6000, "input", linkable_from_f64(-1.5));
	CHECK(near(num("output"), 9)); /* back from the limit at once */
	set_at(7000, "max", linkable_from_f64(3)); /* a new limit clamps at once */
	CHECK(near(num("output"), 3));

	/* reset: 0, and its time is not integrated. */
	set_at(8000, "reset", linkable_from_bool(true));
	CHECK(near(num("output"), 0));
	set_at(20000, "reset", linkable_from_bool(false));
	CHECK(near(num("output"), 0));
	set_at(22000, "input", linkable_from_f64(0));
	CHECK(near(num("output"), -3));
	/* reset clamps 0 into the limits. */
	set_at(23000, "min", linkable_from_f64(1));
	CHECK(near(num("output"), 1));
	set_at(24000, "reset", linkable_from_bool(true));
	CHECK(near(num("output"), 1));
	teardown();
}

static void test_integrator_restart_nan(void)
{
	setup("process/Integrator");
	set("input", 1);
	set("sample_ms", 100);
	start_at(0);
	CHECK(fire(100) == 1 && near(num("output"), 0.1));
	set_at(150, "input", linkable_from_f64(NAN));
	CHECK(near(num("output"), 0.15));
	CHECK(fire(200) == 1 && near(num("output"), 0.15)); /* NaN integrates nothing */
	set_at(250, "input", linkable_from_f64(1));
	CHECK(fire(300) == 1 && near(num("output"), 0.2));
	/* sample_ms changes re-arm the timer; 0 stops it. */
	set_at(300, "sample_ms", linkable_from_f64(1000));
	CHECK(next_due() == 1300);
	set_at(400, "sample_ms", linkable_from_f64(0));
	CHECK(next_due() == UINT64_MAX);
	CHECK(near(num("output"), 0.3));
	stop_at(1000);
	start_at(5000); /* nothing survives a stop */
	CHECK(near(num("output"), 0));
	set_at(6000, "input", linkable_from_f64(1));
	CHECK(near(num("output"), 1)); /* the time since the start */
	teardown();
}

int main(void)
{
	CHECK(block_types_register_builtins() == BLOCK_TYPES_OK);
	RUN(test_curve_ports);
	RUN(test_curve_example);
	RUN(test_curve_points_used);
	RUN(test_curve_edge_cases);
	RUN(test_automan);
	RUN(test_alarm_ports);
	RUN(test_alarm_transitions);
	RUN(test_alarm_disable_block);
	RUN(test_alarm_presentation_and_restart);
	RUN(test_delay);
	RUN(test_delay_none);
	RUN(test_delay_rising);
	RUN(test_delay_falling);
	RUN(test_trigger);
	RUN(test_latch);
	RUN(test_pulse);
	RUN(test_pulse_none);
	RUN(test_limit);
	RUN(test_hysteresis);
	RUN(test_exponential);
	RUN(test_logarithmic);
	RUN(test_integrator);
	RUN(test_integrator_limits_reset);
	RUN(test_integrator_restart_nan);
	return test_result();
}
