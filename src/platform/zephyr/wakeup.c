/*
 * SPDX-License-Identifier: GPL-2.0-only
 * Copyright CurrentMakers
 *
 * Zephyr PAL: the event loop's wakeup, the cross-context handoff, the stop
 * request and pal_poll (01 §0.2, §3.2). The same design as the POSIX port
 * (platform/posix/wakeup.c):
 *  - The wakeup is one Zephyr eventfd, polled by zsock_poll together with
 *    the caller's sockets and read to reset it when it fired.
 *  - The handoff is a spinlock-protected ring of PAL_HANDOFF_CAPACITY work
 *    entries. A push writes the eventfd only when no wakeup is pending yet
 *    (cleared by pal_handoff_take), so a burst of pushes costs one write.
 *  - The stop request is an atomic flag plus an eventfd write.
 */
#include "platform/pal.h"

#include <errno.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>

#include <zephyr/kernel.h>
#include <zephyr/net/socket.h>
#include <zephyr/sys/atomic.h>
#include <zephyr/sys/fdtable.h>
#include <zephyr/zvfs/eventfd.h>

#include "system/log.h"

BUILD_ASSERT(PAL_HANDOFF_CAPACITY >= 1, "PAL_HANDOFF_CAPACITY out of range");

static atomic_t wake_fd = ATOMIC_INIT(-1);
static atomic_t stop_flag;

static struct k_spinlock lock;
/* Guarded by lock. */
static struct {
	bool open;
	bool wake_pending;
	WorkEntry entries[PAL_HANDOFF_CAPACITY];
	size_t head;
	size_t len;
	uint64_t drops;
	uint64_t drops_taken;
} handoff;

/* The pollfd array of pal_poll: the caller's set plus the wakeup. Engine
 * thread only; grows as needed and is freed by pal_loop_close. */
static struct zsock_pollfd *fds;
static size_t fds_cap;

static void wake(void)
{
	int fd = (int)atomic_get(&wake_fd);
	if (fd < 0)
		return;
	/* A full counter (EAGAIN) means a wakeup is pending anyway. */
	(void)zvfs_eventfd_write(fd, 1);
}

enum pal_err pal_loop_open(void)
{
	if ((int)atomic_get(&wake_fd) >= 0)
		return PAL_ERR_INVALID;
	int fd = zvfs_eventfd(0, ZVFS_EFD_NONBLOCK);
	if (fd < 0) {
		log_error("cannot create the event loop's wakeup (errno %d)", errno);
		return PAL_ERR_UNAVAILABLE;
	}
	k_spinlock_key_t key = k_spin_lock(&lock);
	memset(&handoff, 0, sizeof(handoff));
	handoff.open = true;
	k_spin_unlock(&lock, key);
	atomic_set(&wake_fd, fd);
	/* A stop requested before the loop opened still applies. */
	if (atomic_get(&stop_flag))
		wake();
	return PAL_OK;
}

void pal_loop_close(void)
{
	k_spinlock_key_t key = k_spin_lock(&lock);
	handoff.open = false;
	k_spin_unlock(&lock, key);
	/* Released one at a time outside the spinlock: releasing a value may
	 * free memory. No push adds entries any more (open is false). */
	for (;;) {
		WorkEntry e = {.type = WORK_NONE};
		key = k_spin_lock(&lock);
		if (handoff.len > 0) {
			e = handoff.entries[handoff.head];
			handoff.head = (handoff.head + 1) % PAL_HANDOFF_CAPACITY;
			handoff.len--;
		}
		k_spin_unlock(&lock, key);
		if (e.type == WORK_NONE)
			break;
		work_queue_entry_clear(&e);
	}
	int fd = (int)atomic_set(&wake_fd, -1);
	if (fd >= 0)
		(void)zvfs_close(fd);
	atomic_clear(&stop_flag);
	free(fds);
	fds = NULL;
	fds_cap = 0;
}

enum pal_err pal_handoff_push(WorkEntry *e)
{
	if (e == NULL || e->type == WORK_NONE)
		return PAL_ERR_INVALID;
	WorkEntry dropped = {.type = WORK_NONE};
	bool need_wake = false;
	k_spinlock_key_t key = k_spin_lock(&lock);
	if (!handoff.open) {
		k_spin_unlock(&lock, key);
		work_queue_entry_clear(e);
		return PAL_ERR_UNAVAILABLE;
	}
	if (handoff.len == PAL_HANDOFF_CAPACITY) {
		/* Drop the oldest (01 §3.2 item 9); released outside the lock. */
		dropped = handoff.entries[handoff.head];
		handoff.head = (handoff.head + 1) % PAL_HANDOFF_CAPACITY;
		handoff.len--;
		handoff.drops++;
	}
	handoff.entries[(handoff.head + handoff.len) % PAL_HANDOFF_CAPACITY] = *e;
	handoff.len++;
	if (!handoff.wake_pending) {
		handoff.wake_pending = true;
		need_wake = true;
	}
	k_spin_unlock(&lock, key);
	memset(e, 0, sizeof(*e));
	work_queue_entry_clear(&dropped);
	if (need_wake)
		wake();
	return PAL_OK;
}

size_t pal_handoff_take(WorkEntry *out, size_t max, uint64_t *dropped)
{
	size_t n = 0;
	k_spinlock_key_t key = k_spin_lock(&lock);
	while (n < max && handoff.len > 0) {
		out[n++] = handoff.entries[handoff.head];
		memset(&handoff.entries[handoff.head], 0, sizeof(WorkEntry));
		handoff.head = (handoff.head + 1) % PAL_HANDOFF_CAPACITY;
		handoff.len--;
	}
	/* Entries left over (max reached) are taken by the next call, which the
	 * caller makes before polling again; no new wakeup is needed. */
	handoff.wake_pending = false;
	if (dropped != NULL)
		*dropped = handoff.drops - handoff.drops_taken;
	handoff.drops_taken = handoff.drops;
	k_spin_unlock(&lock, key);
	return n;
}

uint64_t pal_handoff_drops(void)
{
	k_spinlock_key_t key = k_spin_lock(&lock);
	uint64_t drops = handoff.drops;
	k_spin_unlock(&lock, key);
	return drops;
}

void pal_request_stop(void)
{
	atomic_set(&stop_flag, 1);
	wake();
}

bool pal_stop_requested(void)
{
	return atomic_get(&stop_flag) != 0;
}

static short to_poll_events(uint8_t events)
{
	short ev = 0;
	if (events & PAL_POLL_IN)
		ev |= ZSOCK_POLLIN;
	if (events & PAL_POLL_OUT)
		ev |= ZSOCK_POLLOUT;
	return ev;
}

static uint8_t from_poll_revents(short rev)
{
	uint8_t r = 0;
	if (rev & ZSOCK_POLLIN)
		r |= PAL_POLL_IN;
	if (rev & ZSOCK_POLLOUT)
		r |= PAL_POLL_OUT;
	if (rev & (ZSOCK_POLLERR | ZSOCK_POLLHUP | ZSOCK_POLLNVAL))
		r |= PAL_POLL_ERR;
	return r;
}

enum pal_err pal_poll(struct pal_pollfd *set, size_t n, uint32_t timeout_ms, size_t *ready)
{
	*ready = 0;
	int wfd = (int)atomic_get(&wake_fd);
	if (wfd < 0 || (set == NULL && n > 0))
		return PAL_ERR_INVALID;
	if (n + 1 > fds_cap) {
		size_t cap = fds_cap == 0 ? 8 : fds_cap;
		while (cap < n + 1)
			cap *= 2;
		struct zsock_pollfd *p = realloc(fds, cap * sizeof(*p));
		if (p == NULL)
			return PAL_ERR_UNAVAILABLE;
		fds = p;
		fds_cap = cap;
	}
	for (size_t i = 0; i < n; i++) {
		fds[i].fd = set[i].sock;
		fds[i].events = to_poll_events(set[i].events);
		fds[i].revents = 0;
		set[i].revents = 0;
	}
	fds[n].fd = wfd;
	fds[n].events = ZSOCK_POLLIN;
	fds[n].revents = 0;

	int timeout = timeout_ms > INT_MAX ? INT_MAX : (int)timeout_ms;
	int rc = zsock_poll(fds, (int)(n + 1), timeout);
	if (rc < 0) {
		if (errno == EINTR)
			return PAL_OK;
		return PAL_ERR_IO;
	}
	if (fds[n].revents & ZSOCK_POLLIN) {
		zvfs_eventfd_t count;
		(void)zvfs_eventfd_read(wfd, &count);
	}
	size_t k = 0;
	for (size_t i = 0; i < n; i++) {
		set[i].revents = from_poll_revents(fds[i].revents);
		if (set[i].revents != 0)
			k++;
	}
	*ready = k;
	return PAL_OK;
}
