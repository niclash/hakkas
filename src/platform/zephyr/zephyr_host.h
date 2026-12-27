/*
 * SPDX-License-Identifier: GPL-2.0-only
 * Copyright CurrentMakers
 *
 * What every Zephyr host of Hakkas needs (05 §1.3, §1.4), board-agnostic:
 * the configuration with the Zephyr defaults, the IPv4 bring-up from its
 * net.* keys, and the engine run like `run daemon` (the saved processes
 * loaded, the ones with the started flag started). The application (on
 * Colibri: colibri-runtime) mounts the file systems, registers a log sink
 * (platform/zephyr/log_console.h), calls these on a thread of its own, and
 * gives its environment in HakkasParams.
 */
#ifndef HAKKAS_PLATFORM_ZEPHYR_HOST_H
#define HAKKAS_PLATFORM_ZEPHYR_HOST_H

#include "hakkas.h"
#include "system/config.h"

/* The Zephyr default locations (05 §1.3). */
#define HAKKAS_ZEPHYR_CONFDIR "/carrier/config"
#define HAKKAS_ZEPHYR_WEBDIR "/mcu/web"
#define HAKKAS_ZEPHYR_DATADIR "/carrier"
#define HAKKAS_ZEPHYR_PICTURES "/carrier/pictures"

/* Startup step 1 (05 §1.4): cfg becomes the defaults with the Zephyr
 * locations and the net.* defaults of Kconfig (CONFIG_HAKKAS_NET_*), then
 * <confdir>/hakkas.json applied over them (a missing file is
 * all defaults); the log threshold is set from log.level. pal_init must have
 * run and the file systems must be mounted. CONFIG_OK, or the failure
 * (logged): the engine must not start then. */
enum config_status hakkas_zephyr_config(Config *cfg);

/* Brings up IPv4 on the default network interface from cfg's net.* keys
 * (05 §1.1, 04 §6): DHCPv4 when net.dhcp is true, otherwise net.address with
 * net.netmask and net.gateway. Returns false (logged) if there is no
 * interface or the static address is invalid. Does not wait for a lease:
 * the listeners bind to cfg->host and serve once an address is there. */
bool hakkas_zephyr_net_up(const Config *cfg);

/* Startup steps 2-9: creates the engine (hakkas_create with params, which
 * may be NULL), loads every saved process and starts the ones whose started
 * flag is set (step 7), and runs the loop until pal_request_stop. Returns
 * false (logged) if the engine did not start. */
bool hakkas_zephyr_run(const Config *cfg, const HakkasParams *params);

#endif
