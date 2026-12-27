/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Between the files of the Windows PAL.
 */
#ifndef HAKKAS_PLATFORM_WINDOWS_WIN_H
#define HAKKAS_PLATFORM_WINDOWS_WIN_H

#include <stdbool.h>

/* Winsock is started by the first call; false if it cannot be. */
bool win_sockets(void);

/* A non-blocking socket that a child process does not inherit, or -1 (see
 * WSAGetLastError). */
int win_socket(int family, int type);

#endif
