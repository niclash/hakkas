/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * What Linux, macOS and Windows do differently, for the code they share (01
 * §0). Linux and macOS: posix/sys.c. Windows: windows/sys.c, which also has a
 * pal.c, socket.c, storage.c, signals.c and password_tty.c of its own.
 */
#ifndef HAKKAS_PLATFORM_POSIX_SYS_H
#define HAKKAS_PLATFORM_POSIX_SYS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <sys/types.h>

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
/* The narrow Win32 and C functions take UTF-8 (windows/hakkas.manifest). */
#define O_CLOEXEC	    O_NOINHERIT
#define SYS_STREAM_PATH_MAX 256 /* a pipe's name, with the NUL */
#else
#include <poll.h>
#include <sys/socket.h>
#include <sys/un.h>
#define O_BINARY	    0
#define SYS_STREAM_PATH_MAX sizeof(((struct sockaddr_un *)0)->sun_path)
#endif

/* A wakeup for a thread in poll(): `in` is polled for POLLIN, `out` makes it
 * readable. An eventfd on Linux (in == out), a pipe on macOS, a UDP socket
 * connected to itself on Windows (in == out). */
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

/* poll(), and WSAPoll on Windows; -1 with errno set. */
int sys_poll(struct pollfd *fds, size_t n, int timeout_ms);

/* Linux and macOS: a stream socket, and an accepted connection: non-blocking, close-on-exec,
 * and without SIGPIPE when written with sys_send. -1 with errno set. */
int sys_socket(int family);
int sys_accept(int listener, struct sockaddr *addr, socklen_t *len);
ssize_t sys_send(int fd, const void *data, size_t len);

/*
 * A connection to a program on this computer: a Unix socket, and a named pipe
 * on Windows. One thread at a time uses it; the one that connected it must
 * live as long as it does.
 */
typedef struct SysStream SysStream;

/* Connect to path (less than SYS_STREAM_PATH_MAX bytes), or NULL. */
SysStream *sys_stream_connect(const char *path);
void sys_stream_close(SysStream *s);

#define SYS_STREAM_READ	 0x1 /* data, the end of the stream, or an error */
#define SYS_STREAM_WRITE 0x2
#define SYS_STREAM_WAKE	 0x4

/* Wait until s can be read, or written if write is set, or w (if not NULL) is
 * set, which it does not clear; at most timeout_ms (-1: no limit). The bits
 * above, 0 when the time is up or a signal came, -1 on an error. */
int sys_stream_wait(SysStream *s, bool write, const SysWake *w, int timeout_ms);

/* As recv and send on a non-blocking socket: 0 from a read is the end. */
ssize_t sys_stream_read(SysStream *s, void *buf, size_t cap);
ssize_t sys_stream_write(SysStream *s, const void *data, size_t len);

/* The default web directory: built_in, or what it stands for if it is relative
 * (to the program's directory). buf has size bytes. */
const char *sys_web_dir(const char *built_in, char *buf, size_t size);

/* Random bytes, at most 256 at a time: how many, or -1 with errno set. */
ssize_t sys_random(void *buf, size_t len);

/* pread and pwrite; one thread at a time per file. */
ssize_t sys_pread(int fd, void *buf, size_t len, uint32_t offset);
ssize_t sys_pwrite(int fd, const void *data, size_t len, uint32_t offset);

/* Wait until the file is on the disk itself: all of it, or its data and size. */
int sys_sync(int fd);
int sys_sync_data(int fd);
/* Send a written range on its way to the disk, without waiting, if possible. */
void sys_start_sync(int fd, uint32_t offset, uint32_t len);

#endif
