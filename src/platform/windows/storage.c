/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Windows PAL storage (01 §0.1, 05 §2.3): as platform/posix/storage.c, a file
 * is written whole to <path>.tmp, flushed, and moved over path.
 *
 * Every file is opened with all sharing on, so one that is being read (a web
 * asset) can still be replaced. A virus scanner opens new files for a moment
 * without it: what fails for that reason is tried again for a while. The
 * files are private by the rights of the directory they are in, the user's
 * own.
 */
#include "platform/pal.h"

#include <stdio.h>
#include <string.h>
#include <winsock2.h>
#include <windows.h>

#include "system/log.h"

#define SHARE_ALL (FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)

static enum pal_err from_error(DWORD err)
{
	switch (err) {
	case ERROR_FILE_NOT_FOUND:
	case ERROR_PATH_NOT_FOUND:
	case ERROR_INVALID_DRIVE:
	case ERROR_BAD_NETPATH:
		return PAL_ERR_NOT_FOUND;
	case ERROR_ALREADY_EXISTS:
	case ERROR_FILE_EXISTS:
	case ERROR_DIR_NOT_EMPTY:
		return PAL_ERR_EXISTS;
	case ERROR_FILENAME_EXCED_RANGE:
		return PAL_ERR_NAME_TOO_LONG;
	case ERROR_DISK_FULL:
	case ERROR_HANDLE_DISK_FULL:
	case ERROR_DISK_QUOTA_EXCEEDED:
	case ERROR_FILE_TOO_LARGE:
		return PAL_ERR_NO_SPACE;
	case ERROR_ACCESS_DENIED:
	case ERROR_SHARING_VIOLATION:
	case ERROR_WRITE_PROTECT:
		return PAL_ERR_DENIED;
	case ERROR_INVALID_NAME:
	case ERROR_INVALID_PARAMETER:
	case ERROR_NOT_SAME_DEVICE:
	case ERROR_DIRECTORY:
		return PAL_ERR_INVALID;
	case ERROR_TOO_MANY_OPEN_FILES:
	case ERROR_NOT_ENOUGH_MEMORY:
	case ERROR_OUTOFMEMORY:
		return PAL_ERR_UNAVAILABLE;
	default:
		return PAL_ERR_IO;
	}
}

/* Again after a failure that another program's short hold can be the reason
 * of? At most about 0.6 s in all. */
static bool again(int *tries)
{
	DWORD err = GetLastError();
	if ((err != ERROR_SHARING_VIOLATION && err != ERROR_ACCESS_DENIED) || *tries >= 6)
		return false;
	Sleep(10u << (*tries)++);
	SetLastError(err);
	return true;
}

/* A path argument: non-NULL, non-empty, and with extra more bytes (plus the
 * NUL) fitting PAL_PATH_MAX; each of its names is shorter than PAL_NAME_MAX. */
static enum pal_err check_path(const char *path, size_t extra)
{
	if (path == NULL || path[0] == '\0')
		return PAL_ERR_INVALID;
	if (strlen(path) + extra >= PAL_PATH_MAX)
		return PAL_ERR_NAME_TOO_LONG;
	return PAL_OK;
}

static DWORD attributes(const char *path)
{
	return GetFileAttributesA(path);
}

static bool is_directory(const char *path)
{
	DWORD a = attributes(path);
	return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY);
}

/* An existing file for reading: not a directory, a device or a pipe. */
static enum pal_err open_read(const char *path, HANDLE *out, uint64_t *size)
{
	enum pal_err err = check_path(path, 0);
	if (err != PAL_OK)
		return err;
	if (is_directory(path))
		return PAL_ERR_INVALID;
	int tries = 0;
	HANDLE h;
	do {
		h = CreateFileA(path, GENERIC_READ, SHARE_ALL, NULL, OPEN_EXISTING,
				FILE_ATTRIBUTE_NORMAL, NULL);
	} while (h == INVALID_HANDLE_VALUE && again(&tries));
	if (h == INVALID_HANDLE_VALUE)
		return from_error(GetLastError());
	LARGE_INTEGER s;
	if (GetFileType(h) != FILE_TYPE_DISK || !GetFileSizeEx(h, &s)) {
		CloseHandle(h);
		return PAL_ERR_INVALID;
	}
	*size = (uint64_t)s.QuadPart;
	*out = h;
	return PAL_OK;
}

/* Up to cap bytes: false on an error. */
static bool read_full(HANDLE h, unsigned char *buf, size_t cap, size_t *len)
{
	*len = 0;
	while (*len < cap) {
		size_t want = cap - *len;
		DWORD n;
		if (!ReadFile(h, buf + *len, want > (1u << 30) ? 1u << 30 : (DWORD)want, &n, NULL))
			return false;
		if (n == 0)
			break;
		*len += n;
	}
	return true;
}

static bool write_full(HANDLE h, const unsigned char *data, size_t len)
{
	while (len > 0) {
		DWORD n;
		if (!WriteFile(h, data, len > (1u << 30) ? 1u << 30 : (DWORD)len, &n, NULL))
			return false;
		data += n;
		len -= n;
	}
	return true;
}

/* MOVEFILE_WRITE_THROUGH: it returns when the move is on the disk. */
static bool move_over(const char *from, const char *to)
{
	int tries = 0;
	while (!MoveFileExA(from, to, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
		if (!again(&tries))
			return false;
	return true;
}

static bool delete_file(const char *path)
{
	int tries = 0;
	while (!DeleteFileA(path))
		if (!again(&tries))
			return false;
	return true;
}

enum pal_err pal_storage_stat(const char *path, struct pal_stat *info)
{
	enum pal_err err = check_path(path, 0);
	if (err != PAL_OK)
		return err;
	WIN32_FILE_ATTRIBUTE_DATA d;
	if (!GetFileAttributesExA(path, GetFileExInfoStandard, &d))
		return from_error(GetLastError());
	if (info != NULL) {
		info->is_dir = (d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
		info->size = info->is_dir ? 0
					  : ((uint64_t)d.nFileSizeHigh << 32) | d.nFileSizeLow;
	}
	return PAL_OK;
}

bool pal_storage_exists(const char *path)
{
	return pal_storage_stat(path, NULL) == PAL_OK;
}

enum pal_err pal_storage_read(const char *path, void *buf, size_t cap, size_t *len)
{
	if (len == NULL || (buf == NULL && cap > 0))
		return PAL_ERR_INVALID;
	HANDLE h;
	uint64_t size;
	enum pal_err err = open_read(path, &h, &size);
	if (err != PAL_OK)
		return err;
	if (size > cap) {
		*len = size < SIZE_MAX ? (size_t)size : SIZE_MAX;
		err = PAL_ERR_TOO_BIG;
	} else {
		size_t n, more = 0;
		unsigned char extra;
		if (!read_full(h, buf, cap, &n) || (n == cap && !read_full(h, &extra, 1, &more)))
			err = from_error(GetLastError());
		else if (more > 0) { /* it has grown meanwhile */
			*len = cap < SIZE_MAX ? cap + 1 : SIZE_MAX;
			err = PAL_ERR_TOO_BIG;
		} else {
			*len = n;
		}
	}
	CloseHandle(h);
	return err;
}

enum pal_err pal_storage_write(const char *path, const void *data, size_t len)
{
	enum pal_err err = check_path(path, strlen(PAL_TMP_SUFFIX));
	if (err != PAL_OK)
		return err;
	if (data == NULL && len > 0)
		return PAL_ERR_INVALID;
	char tmp[PAL_PATH_MAX];
	strcpy(tmp, path);
	strcat(tmp, PAL_TMP_SUFFIX);

	int tries = 0;
	HANDLE h;
	do {
		h = CreateFileA(tmp, GENERIC_WRITE, SHARE_ALL, NULL, CREATE_ALWAYS,
				FILE_ATTRIBUTE_NORMAL, NULL);
	} while (h == INVALID_HANDLE_VALUE && again(&tries));
	if (h == INVALID_HANDLE_VALUE)
		return from_error(GetLastError());
	bool ok = write_full(h, data, len) && FlushFileBuffers(h);
	if (!ok)
		err = from_error(GetLastError());
	CloseHandle(h);
	if (ok && is_directory(path)) {
		err = PAL_ERR_INVALID;
	} else if (ok) {
		if (move_over(tmp, path))
			return PAL_OK;
		err = from_error(GetLastError());
	}
	DeleteFileA(tmp);
	return err;
}

enum pal_err pal_storage_rename(const char *from, const char *to)
{
	struct pal_stat st;
	enum pal_err err = pal_storage_stat(from, &st);
	if (err == PAL_OK)
		err = check_path(to, 0);
	if (err != PAL_OK)
		return err;
	if (st.is_dir || is_directory(to))
		return PAL_ERR_INVALID;
	return move_over(from, to) ? PAL_OK : from_error(GetLastError());
}

enum pal_err pal_storage_remove(const char *path)
{
	enum pal_err err = check_path(path, 0);
	if (err != PAL_OK)
		return err;
	if (is_directory(path))
		return PAL_ERR_INVALID;
	return delete_file(path) ? PAL_OK : from_error(GetLastError());
}

enum pal_err pal_storage_mkdir(const char *path)
{
	enum pal_err err = check_path(path, 0);
	if (err != PAL_OK)
		return err;
	if (CreateDirectoryA(path, NULL))
		return PAL_OK;
	DWORD error = GetLastError();
	return error == ERROR_ALREADY_EXISTS && is_directory(path) ? PAL_OK : from_error(error);
}

/* ---- Listing ------------------------------------------------------------------ */

typedef struct {
	HANDLE find;
	WIN32_FIND_DATAA entry;
	bool first;
} Listing;

static enum pal_err open_dir(const char *dir, Listing *l)
{
	enum pal_err err = check_path(dir, 0);
	if (err != PAL_OK)
		return err;
	DWORD a = attributes(dir);
	if (a == INVALID_FILE_ATTRIBUTES)
		return from_error(GetLastError());
	if (!(a & FILE_ATTRIBUTE_DIRECTORY))
		return PAL_ERR_NOT_FOUND;
	char pattern[PAL_PATH_MAX + 2];
	snprintf(pattern, sizeof(pattern), "%s/*", dir);
	l->first = true;
	l->find = FindFirstFileA(pattern, &l->entry);
	return l->find != INVALID_HANDLE_VALUE ? PAL_OK : from_error(GetLastError());
}

/* The next file or directory, or NULL at the end, or on an error with *err
 * set. */
static const char *next_entry(Listing *l, bool *is_dir, enum pal_err *err)
{
	*err = PAL_OK;
	for (;;) {
		if (!l->first && !FindNextFileA(l->find, &l->entry)) {
			DWORD error = GetLastError();
			if (error != ERROR_NO_MORE_FILES)
				*err = from_error(error);
			return NULL;
		}
		l->first = false;
		const char *name = l->entry.cFileName;
		if (strcmp(name, ".") == 0 || strcmp(name, "..") == 0 ||
		    strlen(name) >= PAL_NAME_MAX)
			continue;
		*is_dir = (l->entry.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
		return name;
	}
}

enum pal_err pal_storage_list(const char *dir, pal_storage_list_fn fn, void *ctx)
{
	if (fn == NULL)
		return PAL_ERR_INVALID;
	Listing l;
	enum pal_err err = open_dir(dir, &l);
	if (err != PAL_OK)
		return err;
	const char *name;
	bool is_dir;
	while ((name = next_entry(&l, &is_dir, &err)) != NULL)
		if (!fn(ctx, name, is_dir))
			break;
	FindClose(l.find);
	return err;
}

enum pal_err pal_storage_remove_tmp(const char *dir, size_t *removed)
{
	size_t count = 0;
	if (removed != NULL)
		*removed = 0;
	Listing l;
	enum pal_err err = open_dir(dir, &l);
	if (err != PAL_OK)
		return err;
	const char *name;
	bool is_dir;
	const size_t suffix = strlen(PAL_TMP_SUFFIX);
	while ((name = next_entry(&l, &is_dir, &err)) != NULL) {
		size_t n = strlen(name);
		if (is_dir || n < suffix || strcmp(name + n - suffix, PAL_TMP_SUFFIX) != 0)
			continue;
		char path[2 * PAL_PATH_MAX];
		snprintf(path, sizeof(path), "%s/%s", dir, name);
		if (!delete_file(path)) {
			err = from_error(GetLastError());
			if (err == PAL_ERR_NOT_FOUND)
				continue;
			log_warn("cannot remove leftover %s: %s", path, pal_err_str(err));
			break;
		}
		log_info("removed leftover %s from an interrupted write", path);
		count++;
	}
	FindClose(l.find);
	if (removed != NULL)
		*removed = count;
	return err;
}

/* ---- Streaming reads ---------------------------------------------------------- */

/* A pal_file is the handle: it has 32 significant bits. */
static HANDLE handle_of(pal_file f)
{
	return (HANDLE)(intptr_t)f;
}

enum pal_err pal_file_open(const char *path, pal_file *out, uint64_t *size)
{
	*out = PAL_FILE_NONE;
	HANDLE h;
	uint64_t n;
	enum pal_err err = open_read(path, &h, &n);
	if (err != PAL_OK)
		return err;
	if (size != NULL)
		*size = n;
	*out = (pal_file)(intptr_t)h;
	return PAL_OK;
}

enum pal_err pal_file_read(pal_file f, void *buf, size_t cap, size_t *len)
{
	*len = 0;
	if (f < 0 || buf == NULL || cap == 0)
		return PAL_ERR_INVALID;
	return read_full(handle_of(f), buf, cap, len) ? PAL_OK : from_error(GetLastError());
}

void pal_file_close(pal_file f)
{
	if (f >= 0)
		CloseHandle(handle_of(f));
}
