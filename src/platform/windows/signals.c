/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Stop signals on Windows. See platform/posix/signals.h. Ctrl+C and Ctrl+Break
 * come as C signals; a closed console window, a logoff and a shutdown only to
 * a console handler, on a thread of its own, and Windows ends the process
 * when that returns (or after 5 s): it waits for the engine to stop.
 */
#include "platform/posix/signals.h"

#include <signal.h>
#include <winsock2.h>
#include <windows.h>

static const int stop_signals[] = {SIGINT, SIGTERM, SIGBREAK};
#define STOP_SIGNAL_COUNT 3
static void (*saved[STOP_SIGNAL_COUNT])(int);
static bool installed;

static void on_stop_signal(int sig)
{
	signal(sig, on_stop_signal); /* Windows resets it on every one */
	pal_request_stop();
}

static BOOL WINAPI on_console_end(DWORD type)
{
	if (type != CTRL_CLOSE_EVENT && type != CTRL_LOGOFF_EVENT && type != CTRL_SHUTDOWN_EVENT)
		return FALSE;
	pal_request_stop();
	Sleep(INFINITE); /* main's return ends the process */
	return TRUE;
}

enum pal_err posix_stop_signals_install(void)
{
	if (installed)
		return PAL_ERR_INVALID;
	for (int i = 0; i < STOP_SIGNAL_COUNT; i++)
		saved[i] = signal(stop_signals[i], on_stop_signal);
	SetConsoleCtrlHandler(on_console_end, TRUE);
	installed = true;
	return PAL_OK;
}

void posix_stop_signals_restore(void)
{
	if (!installed)
		return;
	SetConsoleCtrlHandler(on_console_end, FALSE);
	for (int i = 0; i < STOP_SIGNAL_COUNT; i++)
		signal(stop_signals[i], saved[i]);
	installed = false;
}
