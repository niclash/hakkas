/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * What the tests use of POSIX, on Windows. The headers beside it stand in for
 * those that Windows does not have, and include this one. close() is for
 * sockets: the tests use it on nothing else.
 */
#ifndef HAKKAS_TESTS_WINDOWS_POSIX_H
#define HAKKAS_TESTS_WINDOWS_POSIX_H

#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <direct.h>
#include <errno.h>
#include <fcntl.h>
#include <io.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#undef near
#undef far

#define MSG_NOSIGNAL 0
#define F_SETFL	     1
#define O_NONBLOCK   1
#define SHUT_WR	     SD_SEND

/* Before main: a client may be a test's first use of Winsock. */
__attribute__((constructor)) static void posix_start(void)
{
	WSADATA data;
	WSAStartup(MAKEWORD(2, 2), &data);
}

static inline int posix_errno(int rc)
{
	if (rc < 0) {
		int e = WSAGetLastError();
		errno = e == WSAEWOULDBLOCK			      ? EAGAIN
			: e == WSAECONNRESET || e == WSAECONNABORTED ? ECONNRESET
			: e == WSAESHUTDOWN || e == WSAENOTCONN      ? EPIPE
								      : EIO;
	}
	return rc;
}

static inline int posix_socket(int family, int type, int protocol)
{
	SOCKET s = socket(family, type, protocol);
	return s == INVALID_SOCKET ? posix_errno(-1) : (int)s;
}

static inline int posix_connect(int s, const struct sockaddr *addr, int len)
{
	return posix_errno(connect((SOCKET)s, addr, len));
}

static inline ssize_t posix_recv(int s, void *buf, size_t len, int flags)
{
	return posix_errno(recv((SOCKET)s, buf, (int)len, flags));
}

static inline ssize_t posix_send(int s, const void *data, size_t len, int flags)
{
	return posix_errno(send((SOCKET)s, data, (int)len, flags));
}

static inline int posix_setsockopt(int s, int level, int option, const void *value, int len)
{
	return posix_errno(setsockopt((SOCKET)s, level, option, value, len));
}

static inline int posix_close(int s)
{
	return closesocket((SOCKET)s);
}

#define socket	   posix_socket
#define connect	   posix_connect
#define recv	   posix_recv
#define send	   posix_send
#define setsockopt posix_setsockopt
#define close	   posix_close

static inline int fcntl(int s, int cmd, int flags)
{
	u_long on = 1;
	(void)cmd;
	(void)flags;
	return ioctlsocket((SOCKET)s, FIONBIO, &on);
}

static inline char *posix_mkdtemp(char *name)
{
	if (strncmp(name, "/tmp/", 5) == 0)
		CreateDirectoryA("/tmp", NULL);
	return _mktemp(name) != NULL && _mkdir(name) == 0 ? name : NULL;
}
#define mkdtemp posix_mkdtemp

#define mkdir(path, mode) _mkdir(path)
#define kill(pid, sig)	  raise(sig)

static inline int posix_geteuid(void)
{
	return 0; /* no test of what a file's mode refuses */
}
#define geteuid posix_geteuid

static inline FILE *posix_fmemopen(const void *data, size_t len)
{
	FILE *f = tmpfile();
	if (f != NULL) {
		fwrite(data, 1, len, f);
		rewind(f);
	}
	return f;
}
#define fmemopen(data, len, mode) posix_fmemopen(data, len)

/* nftw, of files first. */
struct FTW {
	int level;
};
#define FTW_DEPTH 1
#define FTW_PHYS  2
#define FTW_F	  0
#define FTW_DP	  5

static inline int nftw(const char *path,
		       int (*fn)(const char *, const struct stat *, int, struct FTW *), int fds,
		       int flags)
{
	char at[512];
	WIN32_FIND_DATAA e;
	struct stat st = {0};
	struct FTW w = {0};
	snprintf(at, sizeof(at), "%s/*", path);
	HANDLE h = FindFirstFileA(at, &e);
	if (h == INVALID_HANDLE_VALUE)
		return -1;
	do {
		if (strcmp(e.cFileName, ".") == 0 || strcmp(e.cFileName, "..") == 0)
			continue;
		snprintf(at, sizeof(at), "%s/%s", path, e.cFileName);
		if (e.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)
			nftw(at, fn, fds, flags);
		else
			fn(at, &st, FTW_F, &w);
	} while (FindNextFileA(h, &e));
	FindClose(h);
	return fn(path, &st, FTW_DP, &w);
}

/* remove() of a directory too. */
static inline int posix_remove(const char *path)
{
	return DeleteFileA(path) || RemoveDirectoryA(path) ? 0 : -1;
}
#define remove posix_remove

#endif
