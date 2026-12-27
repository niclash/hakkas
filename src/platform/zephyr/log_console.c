/*
 * SPDX-License-Identifier: GPL-2.0-only
 * Copyright CurrentMakers
 */
#include "platform/zephyr/log_console.h"

#include <zephyr/sys/printk.h>

void zephyr_log_console(void *ctx, enum log_level level, const char *line, size_t len)
{
	(void)ctx;
	(void)level;
	printk("hakkas: %.*s\n", (int)len, line);
}
