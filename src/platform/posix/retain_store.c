/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * The POSIX store of retained values. See platform/posix/retain_store.h.
 */
#include "platform/posix/retain_store.h"

#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "platform/posix/sys.h"
#include "system/log.h"

/* ctx is the descriptor itself. */
static int fd_of(void *ctx)
{
	return (int)(intptr_t)ctx;
}

static int store_read(void *ctx, uint32_t offset, void *buf, uint32_t len)
{
	uint8_t *p = buf;
	while (len > 0) {
		ssize_t n = sys_pread(fd_of(ctx), p, len, offset);
		if (n < 0 && errno == EINTR)
			continue;
		if (n <= 0)
			return -1;
		p += n;
		offset += (uint32_t)n;
		len -= (uint32_t)n;
	}
	return 0;
}

static int write_all(int fd, uint32_t offset, const void *buf, uint32_t len)
{
	const uint8_t *p = buf;
	while (len > 0) {
		ssize_t n = sys_pwrite(fd, p, len, offset);
		if (n < 0 && errno == EINTR)
			continue;
		if (n <= 0)
			return -1;
		p += n;
		offset += (uint32_t)n;
		len -= (uint32_t)n;
	}
	return 0;
}

/* Into the page cache, and on its way to the disk at once: left to itself the
 * kernel would wait up to half a minute more. Waiting for the disk (flush)
 * would hold up the engine. */
static int store_write(void *ctx, uint32_t offset, const void *buf, uint32_t len)
{
	if (write_all(fd_of(ctx), offset, buf, len) != 0)
		return -1;
	sys_start_sync(fd_of(ctx), offset, len);
	return 0;
}

static int store_flush(void *ctx)
{
	int rc;
	do
		rc = sys_sync_data(fd_of(ctx));
	while (rc != 0 && errno == EINTR);
	return rc;
}

bool posix_retain_store_open(const char *path, HakkasRetainStore *store)
{
	int fd = open(path, O_RDWR | O_CREAT | O_CLOEXEC | O_BINARY, 0644);
	struct stat st;
	bool ok = fd >= 0 && fstat(fd, &st) == 0;
	/* Its blocks are allocated now, so that later writes only replace. */
	static const uint8_t zeros[1024];
	for (off_t at = ok ? st.st_size : 0; ok && at < HAKKAS_RETAIN_AREA_SIZE;) {
		off_t n = HAKKAS_RETAIN_AREA_SIZE - at;
		if (n > (off_t)sizeof(zeros))
			n = (off_t)sizeof(zeros);
		ok = write_all(fd, (uint32_t)at, zeros, (uint32_t)n) == 0;
		at += n;
	}
	if (!ok) {
		log_warn("cannot open %s: %s: no value is retained", path, strerror(errno));
		if (fd >= 0)
			close(fd);
		return false;
	}
	*store = (HakkasRetainStore){.size = HAKKAS_RETAIN_AREA_SIZE,
				     .read = store_read,
				     .write = store_write,
				     .flush = store_flush,
				     .ctx = (void *)(intptr_t)fd};
	return true;
}

void posix_retain_store_close(HakkasRetainStore *store)
{
	close(fd_of(store->ctx));
}
