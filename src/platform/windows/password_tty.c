/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * A password from the console on Windows. See platform/posix/password.h.
 */
#include "platform/posix/password.h"

#include <conio.h>
#include <signal.h>
#include <winsock2.h>
#include <windows.h>

#include "system/crypto.h"

#define CTRL_C	  3
#define CTRL_Z	  26
#define LINE_MAX_ 1024

enum posix_password_status posix_password_tty(int fd, FILE *prompt_out, const char *prompt,
					      char *buf, size_t cap, size_t *len)
{
	(void)fd; /* the console is asked itself: it knows every character, not echoed */
	fputs(prompt, prompt_out);
	fflush(prompt_out);
	enum posix_password_status st = POSIX_PASSWORD_OK;
	wchar_t line[LINE_MAX_];
	int n = 0;
	for (;;) {
		wint_t ch = _getwch();
		if (ch == L'\r' || ch == L'\n')
			break;
		if (ch == WEOF || (ch == CTRL_Z && n == 0)) {
			st = POSIX_PASSWORD_NO_INPUT;
			break;
		}
		if (ch == CTRL_C) {
			crypto_zeroize(line, sizeof(line));
			fputc('\n', prompt_out);
			raise(SIGINT); /* with its usual effect */
			return POSIX_PASSWORD_IO;
		}
		if (ch == 0 || ch == 0xE0) {
			(void)_getwch(); /* an arrow or function key's second half */
		} else if (ch == L'\b') {
			if (n > 0)
				n--;
		} else if (n < LINE_MAX_) {
			line[n++] = (wchar_t)ch;
		} else {
			st = POSIX_PASSWORD_TOO_LONG; /* read the rest of the line anyway */
		}
	}
	fputc('\n', prompt_out);
	fflush(prompt_out);
	if (st == POSIX_PASSWORD_OK && n == 0)
		st = POSIX_PASSWORD_EMPTY;
	if (st == POSIX_PASSWORD_OK) {
		int bytes = WideCharToMultiByte(CP_UTF8, 0, line, n, buf, (int)cap - 1, NULL, NULL);
		if (bytes <= 0)
			st = POSIX_PASSWORD_TOO_LONG;
		else {
			buf[bytes] = '\0';
			*len = (size_t)bytes;
		}
	}
	crypto_zeroize(line, sizeof(line));
	return st;
}
