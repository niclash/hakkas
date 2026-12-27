/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * What Linux and macOS do differently, for the POSIX PAL (01 §0). Everything
 * else under platform/posix/ is the same source on both.
 */
#ifndef HAKKAS_PLATFORM_POSIX_SYS_H
#define HAKKAS_PLATFORM_POSIX_SYS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <sys/socket.h>
#include <sys/types.h>

/* A wakeup for a thread in poll(): `in` is polled for POLLIN, `out` makes it
 * readable. One eventfd on Linux (in == out), a pipe elsewhere. */
typedef struct {
	int in;
	int out;
} SysWake;

/* False with errno set, and both descriptors -1. */
bool sys_wake_open(SysWake *w);
void sys_wake_close(SysWake *w);
/* Async-signal-safe but for errno. Any number of sets before a clear are one. */
void sys_wake_set(int out);
void sys_wake_clear(int in);

/* A stream socket, and an accepted connection: non-blocking, close-on-exec,
 * and without SIGPIPE when written with sys_send. -1 with errno set. */
int sys_socket(int family);
int sys_accept(int listener, struct sockaddr *addr, socklen_t *len);
ssize_t sys_send(int fd, const void *data, size_t len);

/* Random bytes, at most 256 at a time: how many, or -1 with errno set. */
ssize_t sys_random(void *buf, size_t len);

/* Wait until the file is on the disk itself: all of it, or its data and size. */
int sys_sync(int fd);
int sys_sync_data(int fd);
/* Send a written range on its way to the disk, without waiting, if possible. */
void sys_start_sync(int fd, uint32_t offset, uint32_t len);

#endif
