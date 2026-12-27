/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * The server's side of a named pipe, for test_env_link.c: polled, not waited
 * for. Handles are ints, as sockets are in posix.h.
 */
#ifndef HAKKAS_TESTS_WINDOWS_PIPE_H
#define HAKKAS_TESTS_WINDOWS_PIPE_H

#include "posix.h"

#define SERVER_PATH "\\\\.\\pipe\\hakkas-env-%d"

static HANDLE server_handle(int fd)
{
	return (HANDLE)(intptr_t)fd;
}

/* An instance of the pipe that a client can connect to, or -1. */
static int server_listen(const char *path)
{
	HANDLE h = CreateNamedPipeA(path, PIPE_ACCESS_DUPLEX, PIPE_TYPE_BYTE | PIPE_NOWAIT,
				    PIPE_UNLIMITED_INSTANCES, 65536, 65536, 0, NULL);
	return h == INVALID_HANDLE_VALUE ? -1 : (int)(intptr_t)h;
}

static void server_close(int fd)
{
	CloseHandle(server_handle(fd));
}

/* The connection a client has made, or -1; *listener becomes the next one. */
static int server_accept(int *listener, const char *path)
{
	if (!ConnectNamedPipe(server_handle(*listener), NULL) &&
	    GetLastError() == ERROR_PIPE_LISTENING)
		return -1;
	int conn = *listener;
	*listener = server_listen(path);
	return conn;
}

/* As recv: -1 with EAGAIN if there is nothing. */
static ssize_t server_read(int fd, void *buf, size_t cap)
{
	DWORD n = 0;
	if (ReadFile(server_handle(fd), buf, (DWORD)cap, &n, NULL))
		return (ssize_t)n;
	errno = EAGAIN;
	return GetLastError() == ERROR_NO_DATA ? -1 : 0;
}

static ssize_t server_write(int fd, const void *data, size_t len)
{
	DWORD n = 0;
	return WriteFile(server_handle(fd), data, (DWORD)len, &n, NULL) ? (ssize_t)n : -1;
}

#endif
