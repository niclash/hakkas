/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * timing/Delay (03 §3.4) and timing/Pulse (03 §3.15), registered after
 * timing/Seconds (blocktypes/timing.c): TIMER_SCHEDULED types woken when their
 * time ends. As in blocktypes/process_more.c, inputs are read with the 01 §2.1
 * converters and every compute but STOP's sets the output.
 *
 * timing/Delay: input reaches output once it has been stable for ms
 * milliseconds, on both edges or (mode) only the rising or the falling one.
 *
 * timing/Pulse: a rising edge of input makes output true for ms milliseconds.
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

/* ---- timing/Delay (03 §3.4) ------------------------------------------------ */

/* The longest delay, in ms: 2^53, exact as a double (as timing/Interval). */
#define DELAY_MAX_MS 9007199254740992.0

enum { DELAY_INPUT, DELAY_MS, DELAY_MODE };

/* The edges mode delays: 0 both, 1 rising (on-delay), 2 falling (off-delay). */
enum { DELAY_BOTH, DELAY_RISING, DELAY_FALLING };

static const PortDescriptor delay_inputs[] = {
	BOOL("input", "The signal to delay"),
	NUMBER("ms", "How long input must be stable before output takes it, in milliseconds "
		     "(<= 0: no delay)"),
	NUMBER("mode", "The edges delayed: 0 both, 1 rising, 2 falling; the other passes at once"),
};

static const PortDescriptor delay_outputs[] = {
	BOOL("output", "input, once it has been stable for ms milliseconds"),
};

typedef struct {
	bool input;	    /* to_bool(input) at the last compute */
	uint64_t changed_ms; /* engine time of the last change of input */
} DelayState;

/* A length in ms rounded to whole ms, at most DELAY_MAX_MS; 0 (none) for a
 * value <= 0, NaN or infinite. */
static uint64_t delay_ms(double ms)
{
	if (!isfinite(ms) || ms <= 0)
		return 0;
	return (uint64_t)fmin(round(ms), DELAY_MAX_MS);
}

/* mode rounded; anything but 1 or 2 is 0, both edges. */
static int delay_mode(double mode)
{
	double m = round(mode);
	return m == DELAY_RISING ? DELAY_RISING : m == DELAY_FALLING ? DELAY_FALLING : DELAY_BOTH;
}

/*
 * timing/Delay (03 §3.4): START in mode 0 sets output = input with nothing
 * pending; in modes 1 and 2 output starts false and input counts as a change
 * from false at the start. Afterwards a change of to_bool(input) records its
 * time; while input differs from output a change is pending. An edge mode
 * delays takes effect once ms milliseconds have passed since that time, always
 * at a timer expiry: a wait already over when computed (ms <= 0, or
 * changed) ends at an expiry due at once, queued after the changes already
 * queued, so an ms that other blocks compute is in place first. The
 * other edge takes effect at once. Every compute returns the delay to the end
 * of the pending wait, or -1 (no timer) when nothing is pending.
 */
static int64_t delay(BlockCtx *ctx)
{
	DelayState *d = ctx->state;
	if (ctx->reason == REASON_STOP)
		return -1;
	bool in = linkable_to_bool(&ctx->inputs[DELAY_INPUT]);
	bool out = linkable_to_bool(&ctx->outputs[0]);
	int mode = delay_mode(linkable_to_f64(&ctx->inputs[DELAY_MODE]));
	if (ctx->reason == REASON_START) {
		out = mode == DELAY_BOTH ? in : false;
		d->changed_ms = ctx->now_ms;
	} else if (in != d->input) {
		d->changed_ms = ctx->now_ms;
	}
	d->input = in;
	int64_t next = -1;
	if (in != out && mode != DELAY_BOTH && (mode == DELAY_RISING) != in) {
		out = in; /* the edge mode does not delay */
	} else if (in != out) {
		double ms = linkable_to_f64(&ctx->inputs[DELAY_MS]);
		uint64_t due = d->changed_ms + delay_ms(ms);
		if (ctx->now_ms < due)
			next = (int64_t)(due - ctx->now_ms);
		else if (ctx->reason == REASON_TIMER)
			out = in;
		else
			next = 0; /* after the changes already queued, ms's among them */
	}
	block_ctx_set_output(ctx, 0, linkable_from_bool(out));
	return next;
}

/* ---- timing/Pulse (03 §3.15) ------------------------------------------------ */

enum { PULSE_INPUT, PULSE_MS };

static const PortDescriptor pulse_inputs[] = {
	BOOL("input", "Starts a pulse each time it goes from false to true; ignored during a "
		      "pulse"),
	NUMBER("ms", "The length of the pulse, in milliseconds (<= 0: no pulse). A change during a "
		     "pulse applies to it"),
};

static const PortDescriptor pulse_outputs[] = {
	BOOL("output", "true during the pulse, however long input stays true"),
};

typedef struct {
	bool input; /* to_bool(input) at the last compute */
	enum { PULSE_IDLE, PULSE_PENDING, PULSE_ON } phase;
	uint64_t edge_ms; /* engine time of the edge that started the pulse */
} PulseState;

/*
 * START: output false, input recorded without counting as an edge. A rising
 * edge while idle is pending until ms gives a length: at once if it already
 * does, else until an expiry due at once, queued after the changes already
 * queued, so an ms that other blocks compute is in place first (as
 * timing/Delay's). A pulse ends only at an expiry, ms after its edge.
 */
static int64_t pulse(BlockCtx *ctx)
{
	PulseState *d = ctx->state;
	if (ctx->reason == REASON_STOP)
		return -1;
	bool in = linkable_to_bool(&ctx->inputs[PULSE_INPUT]);
	uint64_t length = delay_ms(linkable_to_f64(&ctx->inputs[PULSE_MS]));
	if (ctx->reason == REASON_START) {
		d->phase = PULSE_IDLE;
	} else if (in && !d->input && d->phase == PULSE_IDLE) {
		d->phase = PULSE_PENDING;
		d->edge_ms = ctx->now_ms;
	}
	d->input = in;
	if (d->phase == PULSE_PENDING && length > 0)
		d->phase = PULSE_ON;

	int64_t next = -1;
	if (d->phase != PULSE_IDLE) {
		uint64_t due = d->edge_ms + length;
		if (ctx->now_ms < due)
			next = (int64_t)(due - ctx->now_ms);
		else if (ctx->reason == REASON_TIMER)
			d->phase = PULSE_IDLE;
		else
			next = 0;
	}
	block_ctx_set_output(ctx, 0, linkable_from_bool(d->phase == PULSE_ON));
	return next;
}

/* ---- Definitions, in the order of the 03 §3 table ------------------------------ */

const BlockTypeDef delay_block_types[] = {
	{.name = "timing/Delay",
	 .icon = "hourglass_empty",
	 .description = "output takes input once it has been stable for ms milliseconds",
	 .inputs = delay_inputs,
	 .input_count = ARRAY_LEN(delay_inputs),
	 .outputs = delay_outputs,
	 .output_count = ARRAY_LEN(delay_outputs),
	 .compute_on_input = true,
	 .timer = TIMER_SCHEDULED,
	 .compute = delay,
	 .state_size = sizeof(DelayState),
	 .change_threshold = NAN},
	{.name = "timing/Pulse",
	 .icon = "timelapse",
	 .description = "output is true for ms milliseconds when input rises",
	 .inputs = pulse_inputs,
	 .input_count = ARRAY_LEN(pulse_inputs),
	 .outputs = pulse_outputs,
	 .output_count = ARRAY_LEN(pulse_outputs),
	 .compute_on_input = true,
	 .timer = TIMER_SCHEDULED,
	 .compute = pulse,
	 .state_size = sizeof(PulseState),
	 .change_threshold = NAN},
};

const size_t delay_block_types_count = ARRAY_LEN(delay_block_types);
