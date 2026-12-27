/*
 * SPDX-License-Identifier: GPL-2.0-only
 * Copyright CurrentMakers
 *
 * Zephyr PAL sockets (01 §0.2): Zephyr's BSD-like zsock_* API, every socket
 * non-blocking. pal_poll is in wakeup.c, next to the wakeup it also waits on.
 * As on POSIX (plan task 12): numeric IPv4/IPv6 addresses only, address reuse
 * on listeners, IPV6_V6ONLY off, TCP_NODELAY on accepted connections; the
 * last three are best effort, since the network stack may not offer them.
 */
#include "platform/pal.h"

#include <errno.h>
#include <string.h>

#include <zephyr/net/net_ip.h>
#include <zephyr/net/socket.h>
#include <zephyr/sys/fdtable.h>

static enum pal_err from_errno(int err)
{
	switch (err) {
	case EAGAIN:
#if EWOULDBLOCK != EAGAIN
	case EWOULDBLOCK:
#endif
	case ECONNABORTED:
		return PAL_ERR_WOULD_BLOCK;
	case EPIPE:
	case ECONNRESET:
	case ENOTCONN:
	case ETIMEDOUT:
	case EHOSTUNREACH:
	case ENETUNREACH:
	case ENETDOWN:
		return PAL_ERR_CLOSED;
	case EADDRINUSE:
		return PAL_ERR_ADDR_IN_USE;
	case EACCES:
	case EPERM:
		return PAL_ERR_DENIED;
	case EMFILE:
	case ENFILE:
	case ENOBUFS:
	case ENOMEM:
	case EAFNOSUPPORT:
	case EADDRNOTAVAIL:
		return PAL_ERR_UNAVAILABLE;
	case EINVAL:
	case EBADF:
	case ENOTSOCK:
		return PAL_ERR_INVALID;
	default:
		return PAL_ERR_IO;
	}
}

static bool set_nonblocking(int fd)
{
	int flags = zsock_fcntl(fd, ZVFS_F_GETFL, 0);
	return flags >= 0 && zsock_fcntl(fd, ZVFS_F_SETFL, flags | ZVFS_O_NONBLOCK) == 0;
}

/* Parses a numeric address into *addr (IPv4 first, then IPv6). */
static bool parse_addr(const char *host, uint16_t port, struct net_sockaddr_storage *addr,
		       net_socklen_t *len)
{
	memset(addr, 0, sizeof(*addr));
	struct net_sockaddr_in *in4 = (struct net_sockaddr_in *)addr;
	if (zsock_inet_pton(NET_AF_INET, host, &in4->sin_addr) == 1) {
		in4->sin_family = NET_AF_INET;
		in4->sin_port = net_htons(port);
		*len = sizeof(*in4);
		return true;
	}
	struct net_sockaddr_in6 *in6 = (struct net_sockaddr_in6 *)addr;
	if (zsock_inet_pton(NET_AF_INET6, host, &in6->sin6_addr) == 1) {
		in6->sin6_family = NET_AF_INET6;
		in6->sin6_port = net_htons(port);
		*len = sizeof(*in6);
		return true;
	}
	return false;
}

enum pal_err pal_socket_listen(const char *host, uint16_t port, int backlog, pal_socket *out)
{
	*out = PAL_SOCKET_NONE;
	struct net_sockaddr_storage addr;
	net_socklen_t len;
	if (host == NULL || !parse_addr(host, port, &addr, &len) || backlog < 1)
		return PAL_ERR_INVALID;
	int fd = zsock_socket(addr.ss_family, NET_SOCK_STREAM, NET_IPPROTO_TCP);
	if (fd < 0)
		return from_errno(errno);
	int one = 1, zero = 0;
	(void)zsock_setsockopt(fd, ZSOCK_SOL_SOCKET, ZSOCK_SO_REUSEADDR, &one, sizeof(one));
	if (addr.ss_family == NET_AF_INET6)
		(void)zsock_setsockopt(fd, NET_IPPROTO_IPV6, ZSOCK_IPV6_V6ONLY, &zero,
				       sizeof(zero));
	if (!set_nonblocking(fd) || zsock_bind(fd, (struct net_sockaddr *)&addr, len) != 0 ||
	    zsock_listen(fd, backlog) != 0) {
		enum pal_err err = from_errno(errno);
		(void)zsock_close(fd);
		return err;
	}
	*out = fd;
	return PAL_OK;
}

enum pal_err pal_socket_local_port(pal_socket sock, uint16_t *port)
{
	struct net_sockaddr_storage addr;
	net_socklen_t len = sizeof(addr);
	if (zsock_getsockname(sock, (struct net_sockaddr *)&addr, &len) != 0)
		return from_errno(errno);
	if (addr.ss_family == NET_AF_INET)
		*port = net_ntohs(((struct net_sockaddr_in *)&addr)->sin_port);
	else if (addr.ss_family == NET_AF_INET6)
		*port = net_ntohs(((struct net_sockaddr_in6 *)&addr)->sin6_port);
	else
		return PAL_ERR_INVALID;
	return PAL_OK;
}

/* The text form of a peer address; IPv4-mapped IPv6 as plain IPv4. */
static void peer_text(const struct net_sockaddr_storage *addr, struct pal_peer *peer)
{
	memset(peer, 0, sizeof(*peer));
	if (addr->ss_family == NET_AF_INET) {
		const struct net_sockaddr_in *in4 = (const struct net_sockaddr_in *)addr;
		zsock_inet_ntop(NET_AF_INET, &in4->sin_addr, peer->addr, sizeof(peer->addr));
		peer->port = net_ntohs(in4->sin_port);
	} else if (addr->ss_family == NET_AF_INET6) {
		const struct net_sockaddr_in6 *in6 = (const struct net_sockaddr_in6 *)addr;
		if (net_ipv6_addr_is_v4_mapped(&in6->sin6_addr))
			zsock_inet_ntop(NET_AF_INET, &in6->sin6_addr.s6_addr[12], peer->addr,
					sizeof(peer->addr));
		else
			zsock_inet_ntop(NET_AF_INET6, &in6->sin6_addr, peer->addr,
					sizeof(peer->addr));
		peer->port = net_ntohs(in6->sin6_port);
	}
}

enum pal_err pal_socket_accept(pal_socket listener, pal_socket *out, struct pal_peer *peer)
{
	*out = PAL_SOCKET_NONE;
	struct net_sockaddr_storage addr;
	net_socklen_t len = sizeof(addr);
	int fd = zsock_accept(listener, (struct net_sockaddr *)&addr, &len);
	if (fd < 0)
		return from_errno(errno);
	if (!set_nonblocking(fd)) {
		enum pal_err err = from_errno(errno);
		(void)zsock_close(fd);
		return err;
	}
	int one = 1;
	/* Best effort: only latency depends on it. */
	(void)zsock_setsockopt(fd, NET_IPPROTO_TCP, ZSOCK_TCP_NODELAY, &one, sizeof(one));
	if (peer != NULL)
		peer_text(&addr, peer);
	*out = fd;
	return PAL_OK;
}

enum pal_err pal_socket_read(pal_socket sock, void *buf, size_t cap, size_t *len)
{
	*len = 0;
	if (buf == NULL || cap == 0)
		return PAL_ERR_INVALID;
	ssize_t n = zsock_recv(sock, buf, cap, 0);
	if (n < 0)
		return from_errno(errno);
	if (n == 0)
		return PAL_ERR_CLOSED;
	*len = (size_t)n;
	return PAL_OK;
}

enum pal_err pal_socket_write(pal_socket sock, const void *data, size_t len, size_t *written)
{
	*written = 0;
	if (data == NULL || len == 0)
		return PAL_ERR_INVALID;
	ssize_t n = zsock_send(sock, data, len, 0);
	if (n < 0)
		return from_errno(errno);
	if (n == 0)
		return PAL_ERR_WOULD_BLOCK;
	*written = (size_t)n;
	return PAL_OK;
}

void pal_socket_close(pal_socket sock)
{
	if (sock >= 0)
		(void)zsock_close(sock);
}
