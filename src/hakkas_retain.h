/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * The store of retained values (05 §2.4), handed to the runtime by the host
 * in HakkasParams.retain_store: a small non-volatile area of bytes that can
 * be rewritten often — an EEPROM on Colibri, a file on POSIX
 * (platform/posix/retain_store.h). What the bytes mean is the runtime's
 * business (graphs/retain.h).
 *
 * Every function is called on the engine thread and returns 0, or any other
 * value for a failure. Offsets and lengths stay within size; a write is at
 * most 64 bytes and never crosses a multiple of 256 (an EEPROM page).
 */
#ifndef HAKKAS_RETAIN_H
#define HAKKAS_RETAIN_H

#include <stdint.h>

/* The area's size for the 512 retained values of 05 §2.4. */
#define HAKKAS_RETAIN_AREA_SIZE 32768

typedef struct {
	uint32_t size; /* of the area in bytes: 64 per retained value */
	/* Read len bytes at offset; may wait (called at startup only). */
	int (*read)(void *ctx, uint32_t offset, void *buf, uint32_t len);
	/* Write len bytes at offset. Returns at once: a slow store copies the
	 * bytes and writes them in its own context, in the order given. */
	int (*write)(void *ctx, uint32_t offset, const void *buf, uint32_t len);
	/* Wait until everything written is stored (when a process with newly
	 * retained values is saved, and at shutdown). */
	int (*flush)(void *ctx);
	void *ctx;
} HakkasRetainStore;

#endif
