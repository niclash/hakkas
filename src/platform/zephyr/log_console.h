/*
 * SPDX-License-Identifier: GPL-2.0-only
 * Copyright CurrentMakers
 *
 * The Zephyr console log sink: every log line through printk. The host
 * registers it with log_add_sink (system/log.h), as the POSIX runtime does
 * with its stderr sink.
 */
#ifndef HAKKAS_PLATFORM_ZEPHYR_LOG_CONSOLE_H
#define HAKKAS_PLATFORM_ZEPHYR_LOG_CONSOLE_H

#include <stddef.h>

#include "system/log.h"

void zephyr_log_console(void *ctx, enum log_level level, const char *line, size_t len);

#endif
