/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * process/Counter (03 §3.13) and process/Latch (03 §3.14), registered after
 * process/MultiplexOut (blocktypes/select.c).
 *
 * process/Counter: an up/down counter of rising edges, IEC 61131-3's CTU, CTD
 * and CTUD.
 *
 * process/Latch: output held between set and reset, which act on their levels,
 * IEC 61131-3's RS and (set_wins) SR.
 *
 * Both keep their value over a stop and a power cut while retain is true
 * (05 §2.4).
 *
 * As in blocktypes/process_more.c, inputs are read with the 01 §2.1
 * converters and every compute but STOP's sets the outputs.
 */
#include <math.h>
#include <stdbool.h>
#include <stdint.h>

#include "blocktypes/builtins.h"

#define ARRAY_LEN(a) (sizeof(a) / sizeof((a)[0]))

#define NUMBER(n, d) {.name = (n), .description = (d), .type = "number", \
		      .default_value = LINKABLE_F64_INIT(0.0)}
#define BOOL(n, d) {.name = (n), .description = (d), .type = "bool", \
		    .default_value = LINKABLE_BOOL_INIT(false)}

/* The largest count either way: 2^53, up to which a double counts exactly. */
#define COUNT_MAX 9007199254740992.0

enum { COUNTER_UP, COUNTER_DOWN, COUNTER_RESET, COUNTER_LOAD, COUNTER_PRESET, COUNTER_TARGET,
       COUNTER_RETAIN };
enum { COUNTER_COUNT, COUNTER_REACHED, COUNTER_EMPTY };

static const PortDescriptor counter_inputs[] = {
	BOOL("up", "Adds 1 to count each time it goes from false to true"),
	BOOL("down", "Subtracts 1 from count each time it goes from false to true"),
	BOOL("reset", "While true, count is held at 0 and nothing is counted; wins over load"),
	BOOL("load", "While true, count is held at preset and nothing is counted"),
	NUMBER("preset", "The value count starts from when the process starts, unless retain kept "
			 "one, and the value load sets. Rounded to a whole number. Later changes "
			 "act only through load"),
	NUMBER("target", "The count at which reached becomes true. Rounded to a whole number; "
			 "0 or less: no target, reached stays false"),
	BOOL("retain", "While true, count is kept over a stop and a power cut, and the next start "
		       "goes on from it. Give it a fixed value"),
};

static const PortDescriptor counter_outputs[] = {
	NUMBER("count", "The current count, a whole number; it may go below 0"),
	BOOL("reached", "true while there is a target and count is at or above it"),
	BOOL("empty", "true while count is 0 or less"),
};

typedef struct {
	bool up, down;	/* their to_bool values at the last compute */
	bool starting;	/* preset still sets where the count starts */
	double preset;	/* preset at the last compute, as whole() gives it */
	double count;
} CounterState;

static double clamp_count(double v)
{
	return fmin(fmax(v, -COUNT_MAX), COUNT_MAX);
}

/* An input rounded to a whole number within +-COUNT_MAX; 0 for NaN and the
 * infinities. Adding 0 turns -0 into 0. */
static double whole(const Linkable *v)
{
	double d = linkable_to_f64(v);
	return isfinite(d) ? clamp_count(round(d)) + 0.0 : 0.0;
}

/*
 * START: count = preset, and up and down are recorded without counting as
 * edges. A preset sent by another block at the start arrives only after that
 * compute, so the start lasts until a timer expiry due at once, queued after
 * the values already queued (as timing/Delay's, 03 §3.4). Until then a change
 * of preset moves count by the difference: edges counted before it arrived are
 * kept. reset or load ends the start, since they say what count is.
 *
 * With a kept count there is no such start: count goes on from it.
 */
static int64_t counter(BlockCtx *ctx)
{
	CounterState *d = ctx->state;
	if (ctx->reason == REASON_STOP)
		return -1;
	bool up = linkable_to_bool(&ctx->inputs[COUNTER_UP]);
	bool down = linkable_to_bool(&ctx->inputs[COUNTER_DOWN]);
	double preset = whole(&ctx->inputs[COUNTER_PRESET]);
	double target = whole(&ctx->inputs[COUNTER_TARGET]);

	bool retain = linkable_to_bool(&ctx->inputs[COUNTER_RETAIN]);

	if (ctx->reason == REASON_START) {
		bool kept = retain && ctx->kept != NULL && ctx->kept->type == LINKABLE_F64;
		d->count = kept ? whole(ctx->kept) : preset;
		d->starting = !kept;
	} else {
		if (ctx->reason == REASON_TIMER)
			d->starting = false;
		if (d->starting)
			d->count += preset - d->preset;
		if (up && !d->up)
			d->count += 1;
		if (down && !d->down)
			d->count -= 1;
		d->count = clamp_count(d->count);
	}
	if (linkable_to_bool(&ctx->inputs[COUNTER_RESET])) {
		d->count = 0;
		d->starting = false;
	} else if (linkable_to_bool(&ctx->inputs[COUNTER_LOAD])) {
		d->count = preset;
		d->starting = false;
	}
	d->up = up;
	d->down = down;
	d->preset = preset;
	if (retain)
		block_ctx_retain(ctx, linkable_from_f64(d->count));
	else
		block_ctx_retain_none(ctx);

	block_ctx_set_output(ctx, COUNTER_COUNT, linkable_from_f64(d->count));
	block_ctx_set_output(ctx, COUNTER_REACHED,
			     linkable_from_bool(target > 0 && d->count >= target));
	block_ctx_set_output(ctx, COUNTER_EMPTY, linkable_from_bool(d->count <= 0));
	return d->starting ? 0 : -1;
}

/* ---- process/Latch (03 §3.14) ----------------------------------------------- */

enum { LATCH_SET, LATCH_RESET, LATCH_SET_WINS, LATCH_RETAIN };

static const PortDescriptor latch_inputs[] = {
	BOOL("set", "While true, sets output to true"),
	BOOL("reset", "While true, sets output to false"),
	BOOL("set_wins", "Which input wins while both are true: set when true, else reset"),
	BOOL("retain", "While true, output is kept over a stop and a power cut, and the next start "
		       "goes on from it. Give it a fixed value"),
};

static const PortDescriptor latch_outputs[] = {
	BOOL("output", "true once set, until reset; kept while both inputs are false"),
};

/* The held value is the output itself; it starts as the kept one, else false. */
static int64_t latch(BlockCtx *ctx)
{
	if (ctx->reason == REASON_STOP)
		return 0;
	bool set = linkable_to_bool(&ctx->inputs[LATCH_SET]);
	bool reset = linkable_to_bool(&ctx->inputs[LATCH_RESET]);
	bool retain = linkable_to_bool(&ctx->inputs[LATCH_RETAIN]);
	bool held;
	if (ctx->reason == REASON_START)
		held = retain && ctx->kept != NULL && linkable_to_bool(ctx->kept);
	else
		held = linkable_to_bool(&ctx->outputs[0]);
	bool out = linkable_to_bool(&ctx->inputs[LATCH_SET_WINS]) ? set || (held && !reset)
								  : !reset && (set || held);
	if (retain)
		block_ctx_retain(ctx, linkable_from_bool(out));
	else
		block_ctx_retain_none(ctx);
	block_ctx_set_output(ctx, 0, linkable_from_bool(out));
	return 0;
}

/* ---- Definitions, in the order of the 03 §3 table ------------------------------ */

const BlockTypeDef counter_block_types[] = {
	{.name = "process/Counter",
	 .icon = "pin",
	 .description = "count goes up 1 when up rises, down 1 when down rises",
	 .inputs = counter_inputs,
	 .input_count = ARRAY_LEN(counter_inputs),
	 .outputs = counter_outputs,
	 .output_count = ARRAY_LEN(counter_outputs),
	 .compute_on_input = true,
	 .timer = TIMER_SCHEDULED,
	 .compute = counter,
	 .state_size = sizeof(CounterState),
	 .change_threshold = 0}, /* every count, whatever the engine-wide threshold */
	{.name = "process/Latch",
	 .icon = "toggle_on",
	 .description = "output true when set, false when reset, held in between",
	 .inputs = latch_inputs,
	 .input_count = ARRAY_LEN(latch_inputs),
	 .outputs = latch_outputs,
	 .output_count = ARRAY_LEN(latch_outputs),
	 .compute_on_input = true,
	 .timer = TIMER_NONE,
	 .compute = latch,
	 .state_size = 0,
	 .change_threshold = NAN},
};

const size_t counter_block_types_count = ARRAY_LEN(counter_block_types);
