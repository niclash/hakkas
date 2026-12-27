/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Windows PAL sockets (01 §0.2): Winsock, with the same choices as
 * platform/posix/socket.c. pal_poll is in platform/posix/wakeup.c.
 */
#include "platform/pal.h"

#include <string.h>

#include "platform/posix/sys.h"
#include "platform/windows/win.h"

static enum pal_err from_wsa(int err)
{
	switch (err) {
	case WSAEWOULDBLOCK:
	case WSAECONNABORTED:
		return PAL_ERR_WOULD_BLOCK;
	case WSAECONNRESET:
	case WSAENOTCONN:
	case WSAESHUTDOWN:
	case WSAETIMEDOUT:
	case WSAENETRESET:
	case WSAEHOSTUNREACH:
	case WSAENETUNREACH:
	case WSAENETDOWN:
		return PAL_ERR_CLOSED;
	case WSAEADDRINUSE:
		return PAL_ERR_ADDR_IN_USE;
	case WSAEACCES:
		return PAL_ERR_DENIED;
	case WSAEMFILE:
	case WSAENOBUFS:
	case WSAEAFNOSUPPORT:
	case WSAEADDRNOTAVAIL:
	case WSANOTINITIALISED:
		return PAL_ERR_UNAVAILABLE;
	case WSAEINVAL:
	case WSAENOTSOCK:
	case WSAEFAULT:
		return PAL_ERR_INVALID;
	default:
		return PAL_ERR_IO;
	}
}

static bool parse_addr(const char *host, uint16_t port, struct sockaddr_storage *addr, int *len)
{
	memset(addr, 0, sizeof(*addr));
	struct sockaddr_in *in4 = (struct sockaddr_in *)addr;
	if (inet_pton(AF_INET, host, &in4->sin_addr) == 1) {
		in4->sin_family = AF_INET;
		in4->sin_port = htons(port);
		*len = sizeof(*in4);
		return true;
	}
	struct sockaddr_in6 *in6 = (struct sockaddr_in6 *)addr;
	if (inet_pton(AF_INET6, host, &in6->sin6_addr) == 1) {
		in6->sin6_family = AF_INET6;
		in6->sin6_port = htons(port);
		*len = sizeof(*in6);
		return true;
	}
	return false;
}

enum pal_err pal_socket_listen(const char *host, uint16_t port, int backlog, pal_socket *out)
{
	*out = PAL_SOCKET_NONE;
	struct sockaddr_storage addr;
	int len;
	if (!win_sockets())
		return PAL_ERR_UNAVAILABLE;
	if (host == NULL || !parse_addr(host, port, &addr, &len) || backlog < 1)
		return PAL_ERR_INVALID;
	int fd = win_socket(addr.ss_family, SOCK_STREAM);
	if (fd < 0)
		return from_wsa(WSAGetLastError());
	/* Not SO_REUSEADDR: here it would let another program take the port
	 * while it is in use. A restart can bind at once without it. */
	DWORD one = 1, zero = 0;
	if (setsockopt((SOCKET)fd, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (const char *)&one,
		       sizeof(one)) != 0 ||
	    (addr.ss_family == AF_INET6 &&
	     setsockopt((SOCKET)fd, IPPROTO_IPV6, IPV6_V6ONLY, (const char *)&zero,
			sizeof(zero)) != 0) ||
	    bind((SOCKET)fd, (struct sockaddr *)&addr, len) != 0 ||
	    listen((SOCKET)fd, backlog) != 0) {
		int err = WSAGetLastError();
		closesocket((SOCKET)fd);
		/* A port another program holds exclusively, or a reserved one. */
		return err == WSAEACCES && port >= 1024 ? PAL_ERR_ADDR_IN_USE : from_wsa(err);
	}
	*out = fd;
	return PAL_OK;
}

enum pal_err pal_socket_local_port(pal_socket sock, uint16_t *port)
{
	struct sockaddr_storage addr;
	int len = sizeof(addr);
	if (getsockname((SOCKET)sock, (struct sockaddr *)&addr, &len) != 0)
		return from_wsa(WSAGetLastError());
	if (addr.ss_family == AF_INET)
		*port = ntohs(((struct sockaddr_in *)&addr)->sin_port);
	else if (addr.ss_family == AF_INET6)
		*port = ntohs(((struct sockaddr_in6 *)&addr)->sin6_port);
	else
		return PAL_ERR_INVALID;
	return PAL_OK;
}

/* The text form of a peer address; IPv4-mapped IPv6 as plain IPv4. */
static void peer_text(const struct sockaddr_storage *addr, struct pal_peer *peer)
{
	memset(peer, 0, sizeof(*peer));
	if (addr->ss_family == AF_INET) {
		const struct sockaddr_in *in4 = (const struct sockaddr_in *)addr;
		inet_ntop(AF_INET, &in4->sin_addr, peer->addr, sizeof(peer->addr));
		peer->port = ntohs(in4->sin_port);
	} else if (addr->ss_family == AF_INET6) {
		const struct sockaddr_in6 *in6 = (const struct sockaddr_in6 *)addr;
		if (IN6_IS_ADDR_V4MAPPED(&in6->sin6_addr))
			inet_ntop(AF_INET, &in6->sin6_addr.s6_addr[12], peer->addr,
				  sizeof(peer->addr));
		else
			inet_ntop(AF_INET6, &in6->sin6_addr, peer->addr, sizeof(peer->addr));
		peer->port = ntohs(in6->sin6_port);
	}
}

enum pal_err pal_socket_accept(pal_socket listener, pal_socket *out, struct pal_peer *peer)
{
	*out = PAL_SOCKET_NONE;
	struct sockaddr_storage addr;
	int len = sizeof(addr);
	SOCKET s = accept((SOCKET)listener, (struct sockaddr *)&addr, &len);
	if (s == INVALID_SOCKET) {
		int err = WSAGetLastError();
		return err == WSAECONNRESET ? PAL_ERR_WOULD_BLOCK : from_wsa(err);
	}
	u_long on = 1;
	SetHandleInformation((HANDLE)s, HANDLE_FLAG_INHERIT, 0);
	if (ioctlsocket(s, FIONBIO, &on) != 0) {
		closesocket(s);
		return PAL_ERR_UNAVAILABLE;
	}
	DWORD one = 1;
	/* Best effort: only latency depends on it. */
	(void)setsockopt(s, IPPROTO_TCP, TCP_NODELAY, (const char *)&one, sizeof(one));
	if (peer != NULL)
		peer_text(&addr, peer);
	*out = (int)s;
	return PAL_OK;
}

enum pal_err pal_socket_read(pal_socket sock, void *buf, size_t cap, size_t *len)
{
	*len = 0;
	if (buf == NULL || cap == 0)
		return PAL_ERR_INVALID;
	int n = recv((SOCKET)sock, buf, cap > INT_MAX ? INT_MAX : (int)cap, 0);
	if (n < 0) {
		int err = WSAGetLastError();
		return err == WSAECONNABORTED ? PAL_ERR_CLOSED : from_wsa(err);
	}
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
	int n = send((SOCKET)sock, data, len > INT_MAX ? INT_MAX : (int)len, 0);
	if (n < 0) {
		int err = WSAGetLastError();
		return err == WSAECONNABORTED ? PAL_ERR_CLOSED : from_wsa(err);
	}
	if (n == 0)
		return PAL_ERR_WOULD_BLOCK;
	*written = (size_t)n;
	return PAL_OK;
}

void pal_socket_close(pal_socket sock)
{
	if (sock >= 0)
		(void)closesocket((SOCKET)sock);
}
