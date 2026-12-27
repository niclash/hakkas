/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Windows PAL: the clocks and the random source (01 §0).
 */
#include "platform/pal.h"

#include <winsock2.h>
#include <windows.h>
#include <bcrypt.h>

#include "system/log.h"

enum pal_err pal_init(void)
{
	/* What the log and the commands print is UTF-8. */
	SetConsoleOutputCP(CP_UTF8);
	(void)pal_uptime_ms(); /* starts it */
	return PAL_OK;
}

/* The performance counter: it does not go back, and is finer than
 * GetTickCount64's 16 ms. Neither call can fail. */
uint64_t pal_uptime_ms(void)
{
	static LARGE_INTEGER first, frequency;
	LARGE_INTEGER now;
	QueryPerformanceCounter(&now);
	if (frequency.QuadPart == 0) {
		QueryPerformanceFrequency(&frequency);
		first = now;
	}
	uint64_t ticks = (uint64_t)(now.QuadPart - first.QuadPart);
	uint64_t f = (uint64_t)frequency.QuadPart;
	return ticks / f * 1000 + ticks % f * 1000 / f;
}

int64_t pal_wall_ms(void)
{
	FILETIME ft;
	GetSystemTimePreciseAsFileTime(&ft);
	int64_t t = (int64_t)(((uint64_t)ft.dwHighDateTime << 32) | ft.dwLowDateTime);
	return t / 10000 - INT64_C(11644473600000); /* from 1601 to 1970 */
}

enum pal_err pal_random_bytes(void *buf, size_t len)
{
	if (buf == NULL && len > 0)
		return PAL_ERR_INVALID;
	if (len > 0 && BCryptGenRandom(NULL, buf, (ULONG)len, BCRYPT_USE_SYSTEM_PREFERRED_RNG) < 0) {
		log_error("random source failed");
		return PAL_ERR_UNAVAILABLE;
	}
	return PAL_OK;
}
