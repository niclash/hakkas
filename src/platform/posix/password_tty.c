/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * A password from the terminal, on Linux and macOS. See platform/posix/password.h.
 */
#include "platform/posix/password.h"

#include <errno.h>
#include <signal.h>
#include <string.h>
#include <termios.h>
#include <unistd.h>

#include "system/crypto.h"

static const int stop_signals[] = {SIGINT, SIGTERM, SIGQUIT, SIGTSTP};
#define STOP_SIGNAL_COUNT 4

static volatile sig_atomic_t caught;

static void on_signal(int sig)
{
	caught = sig;
}

enum posix_password_status posix_password_tty(int fd, FILE *prompt_out, const char *prompt,
					      char *buf, size_t cap, size_t *len)
{
	struct termios saved, quiet;
	if (tcgetattr(fd, &saved) != 0)
		return POSIX_PASSWORD_IO;
	quiet = saved;
	quiet.c_lflag &= (tcflag_t) ~(ECHO | ECHOE | ECHOK | ECHONL);

	/* Catch the stop signals (no SA_RESTART, so read fails with EINTR),
	 * so the terminal is restored before they take effect. */
	struct sigaction act, old[STOP_SIGNAL_COUNT];
	memset(&act, 0, sizeof(act));
	act.sa_handler = on_signal;
	sigemptyset(&act.sa_mask);
	caught = 0;
	for (int i = 0; i < STOP_SIGNAL_COUNT; i++)
		sigaction(stop_signals[i], &act, &old[i]);

	fputs(prompt, prompt_out);
	fflush(prompt_out);
	enum posix_password_status st = POSIX_PASSWORD_OK;
	if (tcsetattr(fd, TCSAFLUSH, &quiet) != 0)
		st = POSIX_PASSWORD_IO;
	size_t n = 0;
	bool line_end = false, too_long = false;
	while (st == POSIX_PASSWORD_OK && !line_end && caught == 0) {
		char ch;
		ssize_t r = read(fd, &ch, 1);
		if (r < 0 && errno == EINTR)
			continue;
		if (r < 0) {
			st = POSIX_PASSWORD_IO;
		} else if (r == 0) {
			break;
		} else if (ch == '\n') {
			line_end = true;
		} else if (n + 1 < cap) {
			buf[n++] = ch;
		} else {
			too_long = true; /* read the rest of the line anyway */
		}
		ch = 0;
	}
	buf[n] = '\0';
	tcsetattr(fd, TCSAFLUSH, &saved);
	fputc('\n', prompt_out);
	fflush(prompt_out);

	for (int i = 0; i < STOP_SIGNAL_COUNT; i++)
		sigaction(stop_signals[i], &old[i], NULL);
	if (caught != 0) {
		crypto_zeroize(buf, cap);
		raise(caught); /* now with its usual effect */
		return POSIX_PASSWORD_IO;
	}
	if (st != POSIX_PASSWORD_OK)
		return st;
	if (too_long)
		return POSIX_PASSWORD_TOO_LONG;
	if (n == 0 && !line_end)
		return POSIX_PASSWORD_NO_INPUT;
	if (n > 0 && buf[n - 1] == '\r')
		buf[--n] = '\0';
	*len = n;
	return n == 0 ? POSIX_PASSWORD_EMPTY : POSIX_PASSWORD_OK;
}
