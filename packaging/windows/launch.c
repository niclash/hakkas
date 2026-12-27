/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * hakkas-desktop.exe and colibri-emulator.exe: run SCRIPT with the package's
 * Node.js, both under ../lib/hakkas-desktop from this program's directory,
 * with the arguments as they are. (A .cmd file would ask "Terminate batch
 * job?" after a Ctrl+C.)
 */
#include <stdio.h>
#include <windows.h>

#define TEXT_MAX 32768 /* Windows' longest command line */

/* The console's other programs get it too: this one waits for Node.js. */
static BOOL WINAPI on_console(DWORD type)
{
	if (type == CTRL_CLOSE_EVENT || type == CTRL_LOGOFF_EVENT || type == CTRL_SHUTDOWN_EVENT)
		Sleep(INFINITE);
	return TRUE;
}

int main(void)
{
	static wchar_t dir[TEXT_MAX], command[TEXT_MAX];
	DWORD n = GetModuleFileNameW(NULL, dir, TEXT_MAX);
	while (n > 0 && dir[n - 1] != L'\\')
		n--;
	dir[n] = L'\0';

	/* What follows this program's own name. */
	const wchar_t *args = GetCommandLineW();
	BOOL quoted = FALSE;
	for (; *args != L'\0' && (quoted || (*args != L' ' && *args != L'\t')); args++)
		if (*args == L'"')
			quoted = !quoted;

	STARTUPINFOW si = {.cb = sizeof(si)};
	PROCESS_INFORMATION pi;
	int len = _snwprintf(command, TEXT_MAX,
			     L"\"%ls..\\lib\\hakkas-desktop\\node.exe\" "
			     L"\"%ls..\\lib\\hakkas-desktop\\" SCRIPT L"\"%ls",
			     dir, dir, args);
	if (len < 0 || len >= TEXT_MAX)
		return 1;
	/* Alone in its window: started from the menu, and the window closes with it. */
	DWORD ids[2];
	BOOL alone = GetConsoleProcessList(ids, 2) == 1;
	if (alone)
		SetConsoleTitleW(L"Hakkas Desktop");
	/* Ctrl+C works even if what started this program ignores it: that is inherited. */
	SetConsoleCtrlHandler(NULL, FALSE);
	SetConsoleCtrlHandler(on_console, TRUE);
	if (!CreateProcessW(NULL, command, NULL, NULL, TRUE, 0, NULL, NULL, &si, &pi)) {
		fprintf(stderr, "cannot start Node.js (error %lu)\n", GetLastError());
		return 1;
	}
	DWORD code = 1;
	WaitForSingleObject(pi.hProcess, INFINITE);
	GetExitCodeProcess(pi.hProcess, &code);
	if (alone && code != 0) {
		fputs("\nPress Enter to close this window.", stderr);
		(void)getchar();
	}
	return (int)code;
}
