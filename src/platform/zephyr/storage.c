/*
 * SPDX-License-Identifier: GPL-2.0-only
 * Copyright CurrentMakers
 *
 * Zephyr PAL storage (01 §0.1, 05 §2.3) over Zephyr's file system API (on
 * Colibri: LittleFS on /mcu and /carrier). Files are written atomically
 * through <path>.tmp, fs_sync and fs_rename; LittleFS renames atomically and
 * replaces an existing target, and has no directory to sync. Streaming reads
 * (pal_file_*) use a small fixed table of fs_file_t, so no heap.
 */
#include "platform/pal.h"

#include <errno.h>
#include <string.h>

#include <zephyr/fs/fs.h>
#include <zephyr/kernel.h>

#include "system/log.h"

static enum pal_err from_errno(int err)
{
	switch (err) {
	case ENOENT:
	case ENOTDIR:
		return PAL_ERR_NOT_FOUND;
	case EEXIST:
	case ENOTEMPTY:
		return PAL_ERR_EXISTS;
	case ENAMETOOLONG:
		return PAL_ERR_NAME_TOO_LONG;
	case ENOSPC:
	case EFBIG:
		return PAL_ERR_NO_SPACE;
	case EACCES:
	case EPERM:
	case EROFS:
		return PAL_ERR_DENIED;
	case EISDIR:
	case EINVAL:
	case EXDEV:
		return PAL_ERR_INVALID;
	case EMFILE:
	case ENFILE:
	case ENOMEM:
		return PAL_ERR_UNAVAILABLE;
	default:
		return PAL_ERR_IO;
	}
}

/* Zephyr's fs_* calls return a negative errno. */
static enum pal_err from_rc(int rc)
{
	return rc >= 0 ? PAL_OK : from_errno(-rc);
}

static enum pal_err check_path(const char *path, size_t extra)
{
	if (path == NULL || path[0] == '\0')
		return PAL_ERR_INVALID;
	if (strlen(path) + extra >= PAL_PATH_MAX)
		return PAL_ERR_NAME_TOO_LONG;
	return PAL_OK;
}

enum pal_err pal_storage_stat(const char *path, struct pal_stat *info)
{
	enum pal_err err = check_path(path, 0);
	if (err != PAL_OK)
		return err;
	struct fs_dirent ent;
	int rc = fs_stat(path, &ent);
	if (rc != 0)
		return from_rc(rc);
	if (info != NULL) {
		info->is_dir = ent.type == FS_DIR_ENTRY_DIR;
		info->size = info->is_dir ? 0 : (uint64_t)ent.size;
	}
	return PAL_OK;
}

bool pal_storage_exists(const char *path)
{
	return pal_storage_stat(path, NULL) == PAL_OK;
}

/* Reads up to cap bytes; returns the count or a negative errno. */
static ssize_t read_full(struct fs_file_t *f, unsigned char *buf, size_t cap)
{
	size_t total = 0;
	while (total < cap) {
		ssize_t n = fs_read(f, buf + total, cap - total);
		if (n < 0)
			return n;
		if (n == 0)
			break;
		total += (size_t)n;
	}
	return (ssize_t)total;
}

enum pal_err pal_storage_read(const char *path, void *buf, size_t cap, size_t *len)
{
	enum pal_err err = check_path(path, 0);
	if (err != PAL_OK)
		return err;
	if (len == NULL || (buf == NULL && cap > 0))
		return PAL_ERR_INVALID;

	struct pal_stat st;
	err = pal_storage_stat(path, &st);
	if (err != PAL_OK)
		return err;
	if (st.is_dir)
		return PAL_ERR_INVALID;
	if (st.size > cap) {
		*len = st.size < (uint64_t)SIZE_MAX ? (size_t)st.size : SIZE_MAX;
		return PAL_ERR_TOO_BIG;
	}

	struct fs_file_t f;
	fs_file_t_init(&f);
	int rc = fs_open(&f, path, FS_O_READ);
	if (rc != 0)
		return from_rc(rc);
	ssize_t n = read_full(&f, buf, cap);
	if (n < 0) {
		err = from_rc((int)n);
	} else if ((size_t)n == cap) {
		/* The file may have grown since fs_stat: content must fit cap. */
		unsigned char extra;
		ssize_t m = read_full(&f, &extra, 1);
		if (m < 0) {
			err = from_rc((int)m);
		} else if (m > 0) {
			*len = cap < SIZE_MAX ? cap + 1 : SIZE_MAX;
			err = PAL_ERR_TOO_BIG;
		} else {
			*len = (size_t)n;
		}
	} else {
		*len = (size_t)n;
	}
	(void)fs_close(&f);
	return err;
}

static int write_full(struct fs_file_t *f, const unsigned char *data, size_t len)
{
	while (len > 0) {
		ssize_t n = fs_write(f, data, len);
		if (n < 0)
			return (int)n;
		if (n == 0)
			return -ENOSPC;
		data += n;
		len -= (size_t)n;
	}
	return 0;
}

enum pal_err pal_storage_write(const char *path, const void *data, size_t len)
{
	enum pal_err err = check_path(path, strlen(PAL_TMP_SUFFIX));
	if (err != PAL_OK)
		return err;
	if (data == NULL && len > 0)
		return PAL_ERR_INVALID;

	/* 05 §2.3 step 1: the complete content goes to <path>.tmp. */
	char tmp[PAL_PATH_MAX];
	strcpy(tmp, path);
	strcat(tmp, PAL_TMP_SUFFIX);

	struct fs_file_t f;
	fs_file_t_init(&f);
	int rc = fs_open(&f, tmp, FS_O_CREATE | FS_O_WRITE | FS_O_TRUNC);
	if (rc != 0)
		return from_rc(rc);

	/* Step 2: flush to stable storage, then close. */
	rc = write_full(&f, data, len);
	if (rc == 0)
		rc = fs_sync(&f);
	int crc = fs_close(&f);
	if (rc == 0)
		rc = crc;
	if (rc != 0) {
		err = from_rc(rc);
		(void)fs_unlink(tmp);
		return err;
	}

	/* Step 3: rename over path (atomic on LittleFS, replacing the old file). */
	rc = fs_rename(tmp, path);
	if (rc != 0) {
		err = from_rc(rc);
		(void)fs_unlink(tmp);
		return err;
	}
	return PAL_OK;
}

enum pal_err pal_storage_rename(const char *from, const char *to)
{
	enum pal_err err = check_path(from, 0);
	if (err == PAL_OK)
		err = check_path(to, 0);
	if (err != PAL_OK)
		return err;
	struct pal_stat st;
	err = pal_storage_stat(from, &st);
	if (err != PAL_OK)
		return err;
	if (st.is_dir)
		return PAL_ERR_INVALID;
	return from_rc(fs_rename(from, to));
}

enum pal_err pal_storage_remove(const char *path)
{
	struct pal_stat st;
	enum pal_err err = pal_storage_stat(path, &st);
	if (err != PAL_OK)
		return err;
	/* fs_unlink would remove an empty directory too: refuse it first. */
	if (st.is_dir)
		return PAL_ERR_INVALID;
	return from_rc(fs_unlink(path));
}

enum pal_err pal_storage_mkdir(const char *path)
{
	enum pal_err err = check_path(path, 0);
	if (err != PAL_OK)
		return err;
	int rc = fs_mkdir(path);
	if (rc == 0)
		return PAL_OK;
	if (rc == -EEXIST) {
		struct pal_stat st;
		if (pal_storage_stat(path, &st) == PAL_OK && st.is_dir)
			return PAL_OK;
		return PAL_ERR_EXISTS;
	}
	return from_rc(rc);
}

static bool is_dot(const char *name)
{
	return strcmp(name, ".") == 0 || strcmp(name, "..") == 0;
}

enum pal_err pal_storage_list(const char *dir, pal_storage_list_fn fn, void *ctx)
{
	if (fn == NULL)
		return PAL_ERR_INVALID;
	enum pal_err err = check_path(dir, 0);
	if (err != PAL_OK)
		return err;
	struct fs_dir_t d;
	fs_dir_t_init(&d);
	int rc = fs_opendir(&d, dir);
	if (rc != 0)
		return from_rc(rc);
	struct fs_dirent ent;
	for (;;) {
		rc = fs_readdir(&d, &ent);
		if (rc != 0) {
			err = from_rc(rc);
			break;
		}
		if (ent.name[0] == '\0')
			break; /* the end */
		if (is_dot(ent.name) || strlen(ent.name) >= PAL_NAME_MAX)
			continue;
		if (!fn(ctx, ent.name, ent.type == FS_DIR_ENTRY_DIR))
			break;
	}
	(void)fs_closedir(&d);
	return err;
}

static bool has_tmp_suffix(const char *name)
{
	size_t n = strlen(name), s = strlen(PAL_TMP_SUFFIX);
	return n >= s && strcmp(name + n - s, PAL_TMP_SUFFIX) == 0;
}

/* Finds the first leftover .tmp file in dir: 1 (path in out), 0 (none), or a
 * negative errno. The directory is closed before the caller removes it. */
static int find_tmp(const char *dir, char out[PAL_PATH_MAX])
{
	struct fs_dir_t d;
	fs_dir_t_init(&d);
	int rc = fs_opendir(&d, dir);
	if (rc != 0)
		return rc;
	struct fs_dirent ent;
	int found = 0;
	for (;;) {
		rc = fs_readdir(&d, &ent);
		if (rc != 0) {
			found = rc;
			break;
		}
		if (ent.name[0] == '\0')
			break;
		if (ent.type != FS_DIR_ENTRY_FILE || !has_tmp_suffix(ent.name))
			continue;
		if (strlen(dir) + 1 + strlen(ent.name) >= PAL_PATH_MAX)
			continue;
		strcpy(out, dir);
		strcat(out, "/");
		strcat(out, ent.name);
		found = 1;
		break;
	}
	(void)fs_closedir(&d);
	return found;
}

enum pal_err pal_storage_remove_tmp(const char *dir, size_t *removed)
{
	size_t count = 0;
	if (removed != NULL)
		*removed = 0;
	enum pal_err err = check_path(dir, 0);
	if (err != PAL_OK)
		return err;
	/* One leftover at a time, with the directory closed while removing:
	 * such leftovers are rare (a power loss during a write). */
	char path[PAL_PATH_MAX];
	for (;;) {
		int rc = find_tmp(dir, path);
		if (rc < 0) {
			err = from_rc(rc);
			break;
		}
		if (rc == 0)
			break;
		rc = fs_unlink(path);
		if (rc != 0) {
			err = from_rc(rc);
			log_warn("cannot remove leftover %s: %s", path, pal_err_str(err));
			break;
		}
		log_info("removed leftover %s from an interrupted write", path);
		count++;
	}
	if (removed != NULL)
		*removed = count;
	return err;
}

/* ---- Streaming reads ---------------------------------------------------------- */

static struct fs_file_t files[CONFIG_HAKKAS_OPEN_FILES];
static bool file_used[CONFIG_HAKKAS_OPEN_FILES];

enum pal_err pal_file_open(const char *path, pal_file *out, uint64_t *size)
{
	*out = PAL_FILE_NONE;
	struct pal_stat st;
	enum pal_err err = pal_storage_stat(path, &st);
	if (err != PAL_OK)
		return err;
	if (st.is_dir)
		return PAL_ERR_INVALID;
	int slot = -1;
	for (int i = 0; i < CONFIG_HAKKAS_OPEN_FILES; i++) {
		if (!file_used[i]) {
			slot = i;
			break;
		}
	}
	if (slot < 0)
		return PAL_ERR_UNAVAILABLE;
	fs_file_t_init(&files[slot]);
	int rc = fs_open(&files[slot], path, FS_O_READ);
	if (rc != 0)
		return from_rc(rc);
	file_used[slot] = true;
	if (size != NULL)
		*size = st.size;
	*out = slot;
	return PAL_OK;
}

enum pal_err pal_file_read(pal_file f, void *buf, size_t cap, size_t *len)
{
	*len = 0;
	if (f < 0 || f >= CONFIG_HAKKAS_OPEN_FILES || !file_used[f] || buf == NULL || cap == 0)
		return PAL_ERR_INVALID;
	ssize_t n = read_full(&files[f], buf, cap);
	if (n < 0)
		return from_rc((int)n);
	*len = (size_t)n;
	return PAL_OK;
}

void pal_file_close(pal_file f)
{
	if (f < 0 || f >= CONFIG_HAKKAS_OPEN_FILES || !file_used[f])
		return;
	(void)fs_close(&files[f]);
	file_used[f] = false;
}
