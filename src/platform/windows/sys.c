/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * The Windows side of platform/posix/sys.h.
 */
#include "platform/posix/sys.h"

#include <errno.h>
#include <io.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "platform/windows/win.h"

/* ---- Winsock ---------------------------------------------------------------- */

static BOOL CALLBACK start_winsock(PINIT_ONCE once, PVOID arg, PVOID *ctx)
{
	(void)once;
	(void)arg;
	(void)ctx;
	WSADATA data;
	return WSAStartup(MAKEWORD(2, 2), &data) == 0;
}

bool win_sockets(void)
{
	static INIT_ONCE once = INIT_ONCE_STATIC_INIT;
	return InitOnceExecuteOnce(&once, start_winsock, NULL, NULL);
}

int win_socket(int family, int type)
{
	if (!win_sockets())
		return -1;
	SOCKET s = WSASocketW(family, type, 0, NULL, 0,
			      WSA_FLAG_OVERLAPPED | WSA_FLAG_NO_HANDLE_INHERIT);
	u_long on = 1;
	if (s == INVALID_SOCKET)
		return -1;
	if (ioctlsocket(s, FIONBIO, &on) != 0) {
		closesocket(s);
		return -1;
	}
	return (int)s; /* a handle has 32 significant bits */
}

/* ---- The wakeup ------------------------------------------------------------- */

/* A UDP socket on the loopback address, connected to its own port: it takes
 * datagrams from itself only. */
bool sys_wake_open(SysWake *w)
{
	struct sockaddr_in addr = {.sin_family = AF_INET,
				   .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
	int len = sizeof(addr);
	int s = win_socket(AF_INET, SOCK_DGRAM);
	if (s >= 0 && (bind((SOCKET)s, (struct sockaddr *)&addr, len) != 0 ||
		       getsockname((SOCKET)s, (struct sockaddr *)&addr, &len) != 0 ||
		       connect((SOCKET)s, (struct sockaddr *)&addr, len) != 0)) {
		closesocket((SOCKET)s);
		s = -1;
	}
	*w = (SysWake){s, s};
	if (s < 0)
		errno = EIO;
	return s >= 0;
}

void sys_wake_close(SysWake *w)
{
	if (w->in >= 0)
		closesocket((SOCKET)w->in);
	*w = (SysWake){-1, -1};
}

void sys_wake_set(int out)
{
	(void)send((SOCKET)out, "", 1, 0);
}

void sys_wake_clear(int in)
{
	char buf[16];
	while (recv((SOCKET)in, buf, sizeof(buf), 0) > 0)
		;
}

int sys_poll(struct pollfd *fds, size_t n, int timeout_ms)
{
	int rc = WSAPoll(fds, (ULONG)n, timeout_ms);
	if (rc < 0)
		errno = EIO;
	return rc;
}

/* ---- Streams: named pipes --------------------------------------------------- */

/* Overlapped, for a wait on several things: one read is always under way, into
 * in, and at most one write, from out. */
#define STREAM_BUF 16384

struct SysStream {
	HANDLE pipe;
	HANDLE wake; /* set when the SysWake's socket can be read */
	OVERLAPPED rd, wr;
	bool reading, writing;
	bool ended;	 /* no more to read */
	bool failed;	 /* a write did not get through */
	DWORD in_at, in_len;
	char in[STREAM_BUF];
	char out[STREAM_BUF];
};

static void start_read(SysStream *s)
{
	s->in_at = s->in_len = 0;
	s->reading = ReadFile(s->pipe, s->in, sizeof(s->in), NULL, &s->rd) ||
		     GetLastError() == ERROR_IO_PENDING;
	if (!s->reading)
		s->ended = true;
}

/* Take the result of what has finished. */
static void finish(SysStream *s)
{
	DWORD n = 0;
	if (s->reading && HasOverlappedIoCompleted(&s->rd)) {
		s->reading = false;
		if (GetOverlappedResult(s->pipe, &s->rd, &n, FALSE))
			s->in_len = n;
		else
			s->ended = true;
	}
	if (s->writing && HasOverlappedIoCompleted(&s->wr)) {
		s->writing = false;
		if (!GetOverlappedResult(s->pipe, &s->wr, &n, FALSE))
			s->failed = true;
	}
}

SysStream *sys_stream_connect(const char *path)
{
	/* The program at the other end may know who we are, not act as us. */
	HANDLE pipe = CreateFileA(path, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING,
				  FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT |
					  SECURITY_IDENTIFICATION,
				  NULL);
	if (pipe == INVALID_HANDLE_VALUE)
		return NULL;
	SysStream *s = GetFileType(pipe) == FILE_TYPE_PIPE ? calloc(1, sizeof(*s)) : NULL;
	if (s == NULL) {
		CloseHandle(pipe);
		return NULL;
	}
	s->pipe = pipe;
	s->wake = CreateEventW(NULL, TRUE, FALSE, NULL);
	s->rd.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
	s->wr.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
	if (s->wake == NULL || s->rd.hEvent == NULL || s->wr.hEvent == NULL) {
		sys_stream_close(s);
		return NULL;
	}
	start_read(s);
	return s;
}

void sys_stream_close(SysStream *s)
{
	if (s == NULL)
		return;
	/* The last values, if the other end takes them. */
	if (s->writing)
		WaitForSingleObject(s->wr.hEvent, 200);
	DWORD n;
	CancelIoEx(s->pipe, NULL);
	if (s->reading)
		GetOverlappedResult(s->pipe, &s->rd, &n, TRUE);
	if (s->writing)
		GetOverlappedResult(s->pipe, &s->wr, &n, TRUE);
	CloseHandle(s->pipe);
	if (s->wake != NULL)
		CloseHandle(s->wake);
	if (s->rd.hEvent != NULL)
		CloseHandle(s->rd.hEvent);
	if (s->wr.hEvent != NULL)
		CloseHandle(s->wr.hEvent);
	free(s);
}

static int ready_bits(SysStream *s, bool write)
{
	finish(s);
	return (!s->reading ? SYS_STREAM_READ : 0) |
	       (write && !s->writing ? SYS_STREAM_WRITE : 0);
}

int sys_stream_wait(SysStream *s, bool write, const SysWake *w, int timeout_ms)
{
	HANDLE events[3];
	DWORD n = 0;
	if (w != NULL) {
		/* Asked anew each time, the event is set at once if there is
		 * something to read already. */
		ResetEvent(s->wake);
		if (WSAEventSelect((SOCKET)w->in, s->wake, FD_READ) != 0)
			return -1;
		events[n++] = s->wake;
	}
	int ready = ready_bits(s, write);
	if (s->reading)
		events[n++] = s->rd.hEvent;
	if (write && s->writing)
		events[n++] = s->wr.hEvent;
	DWORD timeout = ready != 0 ? 0 : timeout_ms < 0 ? INFINITE : (DWORD)timeout_ms;
	if (n > 0 && WaitForMultipleObjects(n, events, FALSE, timeout) == WAIT_FAILED)
		return -1;
	ready = ready_bits(s, write);
	if (w != NULL && WaitForSingleObject(s->wake, 0) == WAIT_OBJECT_0)
		ready |= SYS_STREAM_WAKE;
	return ready;
}

ssize_t sys_stream_read(SysStream *s, void *buf, size_t cap)
{
	finish(s);
	if (s->reading) {
		errno = EAGAIN;
		return -1;
	}
	if (s->in_at == s->in_len) {
		if (!s->ended)
			start_read(s);
		if (s->ended)
			return 0;
		finish(s);
		if (s->reading || s->in_len == 0) {
			if (s->ended)
				return 0;
			errno = EAGAIN;
			return -1;
		}
	}
	size_t n = s->in_len - s->in_at;
	if (n > cap)
		n = cap;
	memcpy(buf, s->in + s->in_at, n);
	s->in_at += (DWORD)n;
	if (s->in_at == s->in_len && !s->ended)
		start_read(s);
	return (ssize_t)n;
}

ssize_t sys_stream_write(SysStream *s, const void *data, size_t len)
{
	finish(s);
	if (s->failed) {
		errno = EPIPE;
		return -1;
	}
	if (s->writing) {
		errno = EAGAIN;
		return -1;
	}
	if (len > sizeof(s->out))
		len = sizeof(s->out);
	memcpy(s->out, data, len);
	s->writing = WriteFile(s->pipe, s->out, (DWORD)len, NULL, &s->wr) ||
		     GetLastError() == ERROR_IO_PENDING;
	if (!s->writing) {
		s->failed = true;
		errno = EPIPE;
		return -1;
	}
	return (ssize_t)len;
}

/* ---- Files ------------------------------------------------------------------- */

const char *sys_web_dir(const char *built_in, char *buf, size_t size)
{
	if (built_in[0] != '.')
		return built_in;
	DWORD n = GetModuleFileNameA(NULL, buf, (DWORD)size);
	if (n == 0 || n >= size)
		return built_in;
	for (char *p = buf; *p != '\0'; p++)
		if (*p == '\\')
			*p = '/';
	char *end = strrchr(buf, '/');
	end = end != NULL ? end + 1 : buf;
	if (strlen(built_in) >= size - (size_t)(end - buf))
		return built_in;
	strcpy(end, built_in);
	return buf;
}

ssize_t sys_pread(int fd, void *buf, size_t len, uint32_t offset)
{
	return _lseek(fd, (long)offset, SEEK_SET) < 0 ? -1 : _read(fd, buf, (unsigned)len);
}

ssize_t sys_pwrite(int fd, const void *data, size_t len, uint32_t offset)
{
	return _lseek(fd, (long)offset, SEEK_SET) < 0 ? -1 : _write(fd, data, (unsigned)len);
}

int sys_sync(int fd)
{
	return _commit(fd);
}

int sys_sync_data(int fd)
{
	return _commit(fd);
}

void sys_start_sync(int fd, uint32_t offset, uint32_t len)
{
	(void)fd;
	(void)offset;
	(void)len;
}
