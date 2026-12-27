/*
 * SPDX-License-Identifier: GPL-2.0-only
 * Copyright CurrentMakers
 *
 * Zephyr PAL: initialization, the monotonic clock, the wall clock and the
 * random source (01 §0, §3.4; 02 §2.5 item 1). Storage is in storage.c,
 * sockets in socket.c, the loop's wakeup and the handoff in wakeup.c.
 */
#include "platform/pal.h"

#include <time.h>

#include <zephyr/kernel.h>
#include <zephyr/random/random.h>
#include <zephyr/sys/clock.h>

#include "system/log.h"

enum pal_err pal_init(void)
{
	return PAL_OK;
}

uint64_t pal_uptime_ms(void)
{
	/* Time since boot: the engine starts at boot on Zephyr (pal.h). */
	return (uint64_t)k_uptime_get();
}

int64_t pal_wall_ms(void)
{
	/* The system realtime clock: 1970 until something (SNTP, the user) sets
	 * it, which the runtime copes with (pal.h). */
	struct timespec ts;
	if (sys_clock_gettime(SYS_CLOCK_REALTIME, &ts) != 0)
		return 0;
	return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

enum pal_err pal_random_bytes(void *buf, size_t len)
{
	if (buf == NULL && len > 0)
		return PAL_ERR_INVALID;
	/* The cryptographically secure generator, seeded from the hardware
	 * entropy source (CONFIG_CSPRNG_ENABLED); never a weaker fallback. */
	int rc = sys_csrand_get(buf, len);
	if (rc != 0) {
		log_error("random source failed (%d)", rc);
		return PAL_ERR_UNAVAILABLE;
	}
	return PAL_OK;
}
