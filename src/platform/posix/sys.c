/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * What Linux and macOS do differently, and what both do otherwise than
 * Windows. See platform/posix/sys.h.
 */
#include "platform/posix/sys.h"

#include <errno.h>
#include <fcntl.h>
#include <stdlib.h>
#include <string.h>
#include <sys/random.h>
#include <unistd.h>

void sys_wake_close(SysWake *w)
{
	if (w->in >= 0)
		close(w->in);
	if (w->out >= 0 && w->out != w->in)
		close(w->out);
	*w = (SysWake){-1, -1};
}

int sys_poll(struct pollfd *fds, size_t n, int timeout_ms)
{
	return poll(fds, (nfds_t)n, timeout_ms);
}

const char *sys_web_dir(const char *built_in, char *buf, size_t size)
{
	(void)buf;
	(void)size;
	return built_in;
}

ssize_t sys_pread(int fd, void *buf, size_t len, uint32_t offset)
{
	return pread(fd, buf, len, (off_t)offset);
}

ssize_t sys_pwrite(int fd, const void *data, size_t len, uint32_t offset)
{
	return pwrite(fd, data, len, (off_t)offset);
}

/* ---- Streams: Unix sockets ------------------------------------------------- */

struct SysStream {
	int fd;
};

SysStream *sys_stream_connect(const char *path)
{
	struct sockaddr_un addr;
	memset(&addr, 0, sizeof(addr));
	addr.sun_family = AF_UNIX;
	if (strlen(path) >= sizeof(addr.sun_path))
		return NULL;
	strcpy(addr.sun_path, path);
	SysStream *s = malloc(sizeof(*s));
	if (s == NULL)
		return NULL;
	s->fd = sys_socket(AF_UNIX);
	if (s->fd >= 0 && connect(s->fd, (const struct sockaddr *)&addr, sizeof(addr)) == 0)
		return s;
	sys_stream_close(s);
	return NULL;
}

void sys_stream_close(SysStream *s)
{
	if (s != NULL && s->fd >= 0)
		close(s->fd);
	free(s);
}

int sys_stream_wait(SysStream *s, bool write, const SysWake *w, int timeout_ms)
{
	struct pollfd p[2] = {{s->fd, (short)(POLLIN | (write ? POLLOUT : 0)), 0},
			      {w != NULL ? w->in : -1, POLLIN, 0}};
	int n = poll(p, 2, timeout_ms);
	if (n < 0)
		return errno == EINTR ? 0 : -1;
	return (p[0].revents & (POLLIN | POLLHUP | POLLERR) ? SYS_STREAM_READ : 0) |
	       (p[0].revents & POLLOUT ? SYS_STREAM_WRITE : 0) |
	       (p[1].revents & POLLIN ? SYS_STREAM_WAKE : 0);
}

ssize_t sys_stream_read(SysStream *s, void *buf, size_t cap)
{
	return recv(s->fd, buf, cap, 0);
}

ssize_t sys_stream_write(SysStream *s, const void *data, size_t len)
{
	return sys_send(s->fd, data, len);
}

/* ---- Linux ------------------------------------------------------------------ */

#ifdef __linux__

#include <sys/eventfd.h>

bool sys_wake_open(SysWake *w)
{
	w->in = w->out = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);
	return w->in >= 0;
}

void sys_wake_set(int out)
{
	uint64_t one = 1;
	ssize_t n;
	do {
		n = write(out, &one, sizeof(one));
	} while (n < 0 && errno == EINTR);
	/* EAGAIN: the counter is saturated, so the wakeup is pending anyway. */
}

void sys_wake_clear(int in)
{
	uint64_t count;
	ssize_t n;
	do {
		n = read(in, &count, sizeof(count));
	} while (n < 0 && errno == EINTR);
}

int sys_socket(int family)
{
	return socket(family, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
}

int sys_accept(int listener, struct sockaddr *addr, socklen_t *len)
{
	return accept4(listener, addr, len, SOCK_NONBLOCK | SOCK_CLOEXEC);
}

ssize_t sys_send(int fd, const void *data, size_t len)
{
	return send(fd, data, len, MSG_NOSIGNAL);
}

ssize_t sys_random(void *buf, size_t len)
{
	/* Flags 0: the urandom pool, blocking only until it is first seeded. */
	return getrandom(buf, len > 256 ? 256 : len, 0);
}

int sys_sync(int fd)
{
	return fsync(fd);
}

int sys_sync_data(int fd)
{
	return fdatasync(fd);
}

void sys_start_sync(int fd, uint32_t offset, uint32_t len)
{
	(void)sync_file_range(fd, offset, len, SYNC_FILE_RANGE_WRITE);
}

/* ---- macOS ------------------------------------------------------------------ */

#else

static bool set_flags(int fd)
{
	int flags = fcntl(fd, F_GETFL);
	return flags >= 0 && fcntl(fd, F_SETFL, flags | O_NONBLOCK) == 0 &&
	       fcntl(fd, F_SETFD, FD_CLOEXEC) == 0;
}

bool sys_wake_open(SysWake *w)
{
	int p[2];
	if (pipe(p) != 0) {
		*w = (SysWake){-1, -1};
		return false;
	}
	*w = (SysWake){p[0], p[1]};
	if (set_flags(w->in) && set_flags(w->out))
		return true;
	int err = errno;
	sys_wake_close(w);
	errno = err;
	return false;
}

void sys_wake_set(int out)
{
	ssize_t n;
	do {
		n = write(out, "", 1);
	} while (n < 0 && errno == EINTR);
	/* EAGAIN: the pipe is full, so the wakeup is pending anyway. */
}

void sys_wake_clear(int in)
{
	char buf[256];
	ssize_t n;
	do {
		n = read(in, buf, sizeof(buf));
	} while (n == (ssize_t)sizeof(buf) || (n < 0 && errno == EINTR));
}

/* SO_NOSIGPIPE fails (EINVAL) on a connection that its peer has reset
 * already: such a one is refused, since a write to it would end hakkas. */
static int prepared(int fd)
{
	int one = 1;
	if (fd < 0)
		return -1;
	if (set_flags(fd) && setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one)) == 0)
		return fd;
	int err = errno == EINVAL ? ECONNABORTED : errno;
	close(fd);
	errno = err;
	return -1;
}

int sys_socket(int family)
{
	return prepared(socket(family, SOCK_STREAM, 0));
}

int sys_accept(int listener, struct sockaddr *addr, socklen_t *len)
{
	return prepared(accept(listener, addr, len));
}

ssize_t sys_send(int fd, const void *data, size_t len)
{
	return send(fd, data, len, 0);
}

ssize_t sys_random(void *buf, size_t len)
{
	if (len > 256)
		len = 256;
	return getentropy(buf, len) == 0 ? (ssize_t)len : -1;
}

/* fsync leaves the data in the disk's own cache here; F_FULLFSYNC does not,
 * but not every file system has it. */
int sys_sync(int fd)
{
	return fcntl(fd, F_FULLFSYNC) == 0 ? 0 : fsync(fd);
}

int sys_sync_data(int fd)
{
	return sys_sync(fd);
}

void sys_start_sync(int fd, uint32_t offset, uint32_t len)
{
	(void)fd;
	(void)offset;
	(void)len;
}

#endif
