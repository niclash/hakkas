/*
 * SPDX-License-Identifier: GPL-2.0-only
 * Copyright CurrentMakers
 *
 * The Zephyr host helpers. See platform/zephyr/zephyr_host.h.
 */
#include "platform/zephyr/zephyr_host.h"

#include <stdlib.h>
#include <string.h>

/* net_if.h before dhcpv4.h, which only forward-declares struct net_if. */
#include <zephyr/net/net_if.h>
#include <zephyr/net/dhcpv4.h>
#include <zephyr/net/net_mgmt.h>
#include <zephyr/net/net_ip.h>
#include <zephyr/net/socket.h>
#include <zephyr/toolchain.h>

#include "platform/pal.h"
#include "system/log.h"

enum config_status hakkas_zephyr_config(Config *cfg)
{
	ConfigDefaults d = {.confdir = HAKKAS_ZEPHYR_CONFDIR,
			    .webdir = HAKKAS_ZEPHYR_WEBDIR,
			    .datadir = HAKKAS_ZEPHYR_DATADIR};
	enum config_status st = config_init(cfg, &d);
	if (st != CONFIG_OK)
		return st;
	/* environment.pictures has a Zephyr default (05 §1.1, §1.3). */
	strcpy(cfg->environment.pictures, HAKKAS_ZEPHYR_PICTURES);
	/* The net.* defaults come from Kconfig (05 §1.1, §1.3). */
#if !defined(CONFIG_HAKKAS_NET_DHCP)
	BUILD_ASSERT(sizeof(CONFIG_HAKKAS_NET_ADDRESS) <= sizeof(cfg->net.address) &&
			     sizeof(CONFIG_HAKKAS_NET_NETMASK) <= sizeof(cfg->net.netmask) &&
			     sizeof(CONFIG_HAKKAS_NET_GATEWAY) <= sizeof(cfg->net.gateway),
		     "CONFIG_HAKKAS_NET_*: expected a dotted-quad IPv4 address");
	cfg->net.dhcp = false;
	strcpy(cfg->net.address, CONFIG_HAKKAS_NET_ADDRESS);
	strcpy(cfg->net.netmask, CONFIG_HAKKAS_NET_NETMASK);
	strcpy(cfg->net.gateway, CONFIG_HAKKAS_NET_GATEWAY);
#endif
	st = config_load(cfg);
	if (st != CONFIG_OK)
		return st;
	log_set_threshold(cfg->log.level);
	return CONFIG_OK;
}

static bool parse_ipv4(const char *text, struct net_in_addr *out)
{
	return text[0] != '\0' && zsock_inet_pton(NET_AF_INET, text, out) == 1;
}

static struct net_mgmt_event_callback dhcp_cb;

/* Logs each DHCPv4 lease (net_mgmt's thread; the log is thread-safe). */
static void on_dhcp_bound(struct net_mgmt_event_callback *cb, uint64_t event,
			  struct net_if *iface)
{
	(void)cb;
	if (event != NET_EVENT_IPV4_DHCP_BOUND)
		return;
	for (int i = 0; i < NET_IF_MAX_IPV4_ADDR; i++) {
		struct net_if_addr *a = &iface->config.ip.ipv4->unicast[i].ipv4;
		if (a->is_used && a->addr_type == NET_ADDR_DHCP) {
			char text[NET_IPV4_ADDR_LEN];
			zsock_inet_ntop(NET_AF_INET, &a->address.in_addr, text, sizeof(text));
			log_info("network: DHCPv4 address %s", text);
		}
	}
}

bool hakkas_zephyr_net_up(const Config *cfg)
{
	struct net_if *iface = net_if_get_default();
	if (iface == NULL) {
		log_error("no network interface");
		return false;
	}
	if (cfg->net.dhcp) {
		net_mgmt_init_event_callback(&dhcp_cb, on_dhcp_bound, NET_EVENT_IPV4_DHCP_BOUND);
		net_mgmt_add_event_callback(&dhcp_cb);
		net_dhcpv4_start(iface);
		log_info("network: DHCPv4 started");
		return true;
	}
	struct net_in_addr addr, mask, gw;
	if (!parse_ipv4(cfg->net.address, &addr) || !parse_ipv4(cfg->net.netmask, &mask)) {
		log_error("network: net.dhcp is false but net.address or net.netmask is not set");
		return false;
	}
	if (net_if_ipv4_addr_add(iface, &addr, NET_ADDR_MANUAL, 0) == NULL) {
		log_error("network: cannot set net.address");
		return false;
	}
	net_if_ipv4_set_netmask_by_addr(iface, &addr, &mask);
	if (parse_ipv4(cfg->net.gateway, &gw))
		net_if_ipv4_set_gw(iface, &gw);
	log_info("network: static address %s", cfg->net.address);
	return true;
}

/* The processes loaded that are to be started, in load order. */
typedef struct {
	char (*ids)[HAKKAS_ID_MAX + 1];
	size_t count, cap;
	size_t loaded;
	bool no_memory;
} Starts;

static void on_saved(void *ctx, const HakkasLoaded *l)
{
	Starts *s = ctx;
	s->loaded++;
	if (!l->started)
		return;
	if (s->count == s->cap) {
		size_t cap = s->cap == 0 ? 8 : s->cap * 2;
		void *ids = realloc(s->ids, cap * sizeof(*s->ids));
		if (ids == NULL) {
			s->no_memory = true;
			return;
		}
		s->ids = ids;
		s->cap = cap;
	}
	memcpy(s->ids[s->count++], l->id, sizeof(l->id));
}

static void log_lifecycle(void *ctx, const HakkasEvent *ev)
{
	(void)ctx;
	if (ev->type == HAKKAS_EVENT_PROCESS_STARTED)
		log_info("process %s started", ev->process);
	else if (ev->type == HAKKAS_EVENT_PROCESS_STOPPED)
		log_info("process %s stopped", ev->process);
	else if (ev->type == HAKKAS_EVENT_PROCESS_DELETED)
		log_info("process %s deleted", ev->process);
}

bool hakkas_zephyr_run(const Config *cfg, const HakkasParams *params)
{
	HakkasParams none = {0};
	Hakkas *h;
	if (!hakkas_create(cfg, params != NULL ? params : &none, &h))
		return false; /* logged */
	hakkas_subscribe(h, log_lifecycle, NULL);

	Starts s = {0};
	enum hakkas_status st = hakkas_process_load_saved(h, on_saved, &s, NULL);
	if (st != HAKKAS_OK)
		log_warn("not every process in %s/graphs loaded (%s): starting with the others",
			 cfg->datadir, hakkas_status_str(st));
	if (s.no_memory) {
		log_error("out of memory: not starting");
		free(s.ids);
		hakkas_destroy(h);
		return false;
	}
	size_t started = 0;
	for (size_t i = 0; i < s.count; i++) {
		HakkasMessage msg;
		if (hakkas_process_start(h, s.ids[i], &msg) == HAKKAS_OK)
			started++;
		else
			log_error("cannot start process %s: %s", s.ids[i], msg.text);
	}
	free(s.ids);
	log_info("%zu process%s loaded, %zu started", s.loaded, s.loaded == 1 ? "" : "es",
		 started);
	hakkas_run(h);
	hakkas_destroy(h);
	log_info("engine stopped");
	return true;
}
