/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Engine startup and shutdown (engine/engine.h, 05 §1.4) over the POSIX PAL,
 * in-process through the C API (hakkas_create, hakkas.h), in a fresh
 * temporary confdir/basedir/webdir with the provisioned test users of e2e.h
 * and a saved, started graph. The engine starts no process by itself (05
 * §1.4 step 7 is the host's): the test loads it through the C API, as the
 * host does. The engine listens on ephemeral loopback ports (the test-only
 * HakkasParams.ephemeral_ports); a small client checks over real sockets
 * that the web server serves index.html, that the WebSocket accepts the own
 * Origin, answers runtime:getruntime before login, takes a full SCRAM login
 * and answers graph:connect with the loaded graph's snapshot. Then a stop
 * request ends hakkas_run, and no descriptor is left open. The startup
 * failures: a taken port (web and WebSocket), tls.enabled, a missing datadir
 * or confdir. A saved graph that does not load is skipped by the daemon
 * mode. The client and the waits are the end-to-end helpers (e2e.h); the
 * host's modes are tested through the command line (test_cli.c).
 */
#include "e2e.h"

#include <dirent.h>
#include <netinet/in.h>
#include <stdlib.h>
#include <sys/socket.h>
#include <unistd.h>

#include "blocktypes/block_types.h"
#include "cJSON.h"
#include "platform/pal.h"
#include "platform/posix/retain_store.h"

#define GOOD_GRAPH                                                                                 \
	"{\"id\":\"g1\",\"name\":\"Test graph\",\"started\":true,"                                 \
	"\"blocks\":{\"a\":{\"component\":\"math/Add2\",\"metadata\":{\"x\":10,\"y\":20}}},"      \
	"\"connections\":[{\"src\":{\"data\":2},\"tgt\":{\"block\":\"a\",\"port\":\"in1\"}}]}"

/* Open descriptors of this process. */
static int fd_count(void)
{
#ifdef _WIN32
	return 0; /* not counted */
#else
	DIR *d = opendir("/dev/fd");
	CHECK(d != NULL);
	if (d == NULL)
		return -1;
	int n = 0;
	while (readdir(d) != NULL)
		n++;
	closedir(d);
	return n;
#endif
}

/* hakkas_create with cfg (e2e_start_params), on ephemeral ports unless
 * !ephemeral: no process is loaded. */
static bool start_with(const Config *cfg, bool ephemeral)
{
	HakkasParams p = {.ephemeral_ports = ephemeral};
	return e2e_start_params(cfg, &p);
}

static void start_saved(void *ctx, const HakkasLoaded *l)
{
	(void)ctx;
	CHECK(l->started);
	CHECK(hakkas_process_start(e2e_hakkas, l->id, NULL) == HAKKAS_OK);
}

/* ---- Tests ------------------------------------------------------------------ */

static void test_run(void)
{
	int fds = fd_count();
	static Config start_cfg;
	e2e_config(&start_cfg);
	CHECK(start_with(&start_cfg, true));
	if (e2e_hakkas == NULL)
		return;
	const Config *cfg = hakkas_config(e2e_hakkas);
	CHECK(hakkas_web_port(e2e_hakkas) != 0 && hakkas_ws_port(e2e_hakkas) != 0);
	CHECK(strlen(cfg->engine_id) == 36); /* a UUID: no engine_id configured */
	char ready[256];
	snprintf(ready, sizeof(ready),
		 "engine %s ready: web server on 127.0.0.1 port %u, WebSocket on port %u",
		 cfg->engine_id, hakkas_web_port(e2e_hakkas), hakkas_ws_port(e2e_hakkas));
	CHECK(strstr(e2e_logs(), ready) != NULL);
	/* The engine loads and starts no process itself (05 §1.4 step 7),
	 * though g1.json is saved with started true: the host does, here. */
	CHECK(hakkas_process_count(e2e_hakkas) == 0);
	size_t loaded = 0;
	CHECK(hakkas_process_load_saved(e2e_hakkas, start_saved, NULL, &loaded) == HAKKAS_OK);
	CHECK(loaded == 1 && hakkas_process_count(e2e_hakkas) == 1);
	/* The generated server secret is in the file, never in the log. */
	CHECK(strlen(cfg->auth.server_secret) == 44);
	char file[1024];
	size_t len = 0;
	CHECK(pal_storage_read(cfg->file, file, sizeof(file) - 1, &len) == PAL_OK);
	file[len] = '\0';
	CHECK(strstr(file, cfg->auth.server_secret) != NULL);
	CHECK(strstr(e2e_logs(), cfg->auth.server_secret) == NULL);
	/* The leftover .tmp files are gone. */
	CHECK(!pal_storage_exists(e2e_path(e2e_path(e2e_basedir, "graphs"), "old.json.tmp")));
	CHECK(!pal_storage_exists(e2e_path(e2e_confdir, "hakkas.json.tmp")));
	CHECK(pal_storage_exists(e2e_path(e2e_webdir, "keep.tmp"))); /* not a directory it writes */

	/* The web server: GET / is index.html. */
	E2eClient web;
	CHECK(e2e_tcp_connect(&web, hakkas_web_port(e2e_hakkas), 0));
	const char *get = "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";
	e2e_send_bytes(&web, get, strlen(get));
	char head[2048];
	CHECK(e2e_read_head(&web, head) == 200);
	CHECK(e2e_wait_eof(&web));
	CHECK(web.len == strlen(E2E_INDEX_HTML) &&
	      memcmp(web.buf, E2E_INDEX_HTML, web.len) == 0);
	e2e_close(&web);

	/* The WebSocket: getruntime before login, the login, graph:connect. */
	E2eClient ws;
	CHECK(e2e_connect(&ws));
	e2e_send(&ws, "runtime", "getruntime", "{}");
	const char *m = e2e_recv(&ws);
	CHECK(e2e_match(m, "runtime", "runtime", NULL));
	CHECK(m != NULL && strstr(m, "\"capabilities\":[]") != NULL);
	CHECK_STREQ(e2e_payload_str(m, "id"), cfg->engine_id);
	CHECK(e2e_login(&ws, "alice"));
	e2e_send(&ws, "graph", "connect", "{'id':'g1'}");
	EXPECT(&ws, "graph", "clear",
	       "{'id':'g1','name':'Test graph','main':true,'description':'','icon':''}");
	EXPECT(&ws, "graph", "addnode",
	       "{'graph':'g1','component':'math/Add2','id':'a','metadata':{'x':10,'y':20}}");
	EXPECT(&ws, "graph", "addinitial",
	       "{'graph':'g1','src':{'data':'2'},'tgt':{'node':'a','port':'in1'}}");
	/* The graph was started by the host (05 §2.1 started). */
	e2e_send(&ws, "network", "getstatus", "{'graph':'g1'}");
	m = e2e_recv(&ws);
	CHECK(e2e_match(m, "network", "status", NULL));
	CHECK(m != NULL && strstr(m, "\"started\":true") != NULL);
	CHECK(strstr(e2e_logs(), ws.secret) == NULL);

	/* A stop request ends the run and closes the connection. */
	e2e_stop();
	CHECK(e2e_wait_eof(&ws));
	e2e_close(&ws);
	CHECK(fd_count() == fds);
	CHECK(strstr(e2e_logs(), "engine loop stopping") != NULL);
}

/* hakkas_create fails with a log line containing what; nothing is left
 * open. */
static void refused(const Config *cfg, bool ephemeral, const char *what)
{
	int fds = fd_count();
	CHECK(!start_with(cfg, ephemeral));
	if (strstr(e2e_logs(), what) == NULL)
		fprintf(stderr, "expected \"%s\" in:\n%s", what, e2e_logs());
	CHECK(strstr(e2e_logs(), what) != NULL);
	CHECK(strstr(e2e_logs(), "the engine did not start") != NULL);
	CHECK(e2e_hakkas == NULL);
	CHECK(fd_count() == fds);
}

/* A listening socket on 127.0.0.1 (port 0: any); its port in *port. */
static int hold_port(uint16_t want, uint16_t *port)
{
	int fd = socket(AF_INET, SOCK_STREAM, 0);
	struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons(want)};
	a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	if (fd < 0 || bind(fd, (struct sockaddr *)&a, sizeof(a)) != 0 || listen(fd, 1) != 0) {
		if (fd >= 0)
			close(fd);
		return -1;
	}
	socklen_t al = sizeof(a);
	getsockname(fd, (struct sockaddr *)&a, &al);
	*port = ntohs(a.sin_port);
	return fd;
}

static void test_port_in_use(void)
{
	static Config cfg;
	char port[16];
	uint16_t p = 0, q = 0;
	/* The web port taken. */
	int held = hold_port(0, &p);
	CHECK(held >= 0 && p > 1);
	e2e_config(&cfg);
	snprintf(port, sizeof(port), "%u", (unsigned)p);
	CHECK(config_set(&cfg, "port", port, "test") == CONFIG_OK);
	refused(&cfg, false, "cannot open the web server on 127.0.0.1 port");
	close(held);

	/* The WebSocket port (port + 1) taken, the web port free: a held port
	 * whose predecessor is free. */
	held = -1;
	for (int i = 0; i < 50 && held < 0; i++) {
		held = hold_port(e2e_port(), &p);
		int probe = held >= 0 && p > 1 ? hold_port((uint16_t)(p - 1), &q) : -1;
		if (probe >= 0) {
			close(probe);
		} else if (held >= 0) {
			close(held);
			held = -1;
		}
	}
	CHECK(held >= 0);
	e2e_config(&cfg);
	snprintf(port, sizeof(port), "%u", (unsigned)(p - 1));
	CHECK(config_set(&cfg, "port", port, "test") == CONFIG_OK);
	refused(&cfg, false, "cannot open the WebSocket listener");
	close(held);
}

static void test_other_failures(void)
{
	static Config cfg;
	e2e_config(&cfg);
	CHECK(config_set(&cfg, "tls.enabled", "true", "test") == CONFIG_OK);
	refused(&cfg, true, "TLS (tls.enabled) is not supported yet");

	e2e_config(&cfg);
	CHECK(config_set(&cfg, "datadir", e2e_path(e2e_root, "missing"), "test") == CONFIG_OK);
	refused(&cfg, true, "cannot create directory");

	/* No secret yet and a confdir that does not exist: the file cannot be
	 * written. */
	ConfigDefaults d = {.confdir = e2e_path(e2e_root, "no-conf"),
			    .webdir = e2e_webdir,
			    .datadir = e2e_basedir};
	CHECK(config_init(&cfg, &d) == CONFIG_OK);
	CHECK(config_load(&cfg) == CONFIG_OK);
	CHECK(config_set(&cfg, "log.level", "info", "test") == CONFIG_OK);
	refused(&cfg, true, "with the generated auth.server_secret");
}

/* A saved graph that does not load is skipped by `run`, as the
 * host loads them (hakkas_process_load_saved): the others load. */
static void test_broken_graph(void)
{
	char bad[PAL_PATH_MAX];
	snprintf(bad, sizeof(bad), "%s", e2e_path(e2e_path(e2e_basedir, "graphs"), "bad.json"));
	e2e_put(bad, "{\"id\":");
	int fds = fd_count();
	CHECK(e2e_start());
	CHECK(strstr(e2e_logs(), "bad.json: not a valid graph file") != NULL);
	CHECK(hakkas_process_count(e2e_hakkas) == 1);
	HakkasProcessStatus st;
	CHECK(hakkas_process_status(e2e_hakkas, "g1", &st, NULL) == HAKKAS_OK && st.started);
	e2e_stop();
	CHECK(fd_count() == fds);
	CHECK(pal_storage_remove(bad) == PAL_OK);
}

/* Startup step 6 (05 §1.4): the composite types of <datadir>/types in
 * dependency order, the leftovers logged and skipped; a graph using one
 * loads with a real instance; the types are gone after the shutdown. */
static void test_types(void)
{
	char types[PAL_PATH_MAX], graphs[PAL_PATH_MAX], graph[PAL_PATH_MAX];
	snprintf(types, sizeof(types), "%s", e2e_path(e2e_basedir, "types"));
	snprintf(graphs, sizeof(graphs), "%s", e2e_path(e2e_basedir, "graphs"));
	snprintf(graph, sizeof(graph), "%s", e2e_path(graphs, "g2.json"));
	CHECK(pal_storage_mkdir(types) == PAL_OK);
	/* t/A needs t/B, which sorts after it; t/X and t/Y need each other. */
	e2e_put(e2e_path(types, "t%2FA.json"),
		"{\"name\":\"t/A\",\"blocks\":[{\"name\":\"b\",\"type\":\"t/B\"}],"
		"\"inports\":[{\"name\":\"in\",\"tgt\":\"b.in\"}],"
		"\"outports\":[{\"name\":\"out\",\"src\":\"b.out\"}]}");
	e2e_put(e2e_path(types, "t%2FB.json"),
		"{\"name\":\"t/B\",\"blocks\":[{\"name\":\"a\",\"type\":\"math/Add2\"}],"
		"\"initials\":[{\"src\":1,\"tgt\":\"a.in2\"}],"
		"\"inports\":[{\"name\":\"in\",\"tgt\":\"a.in1\"}],"
		"\"outports\":[{\"name\":\"out\",\"src\":\"a.out\"}]}");
	e2e_put(e2e_path(types, "t%2FX.json"),
		"{\"name\":\"t/X\",\"blocks\":[{\"name\":\"y\",\"type\":\"t/Y\"}]}");
	e2e_put(e2e_path(types, "t%2FY.json"),
		"{\"name\":\"t/Y\",\"blocks\":[{\"name\":\"x\",\"type\":\"t/X\"}]}");
	e2e_put(graph, "{\"id\":\"g2\",\"started\":true,\"blocks\":{\"c\":{\"component\":"
		       "\"t/A\"}},\"connections\":[{\"src\":{\"data\":2},\"tgt\":{\"block\":\"c\","
		       "\"port\":\"in\"}}]}");

	CHECK(e2e_start());
	if (e2e_hakkas == NULL)
		return;
	CHECK(strstr(e2e_logs(), "2 composite types loaded") != NULL);
	CHECK(strstr(e2e_logs(), "t%2FX.json: composite type skipped: Unknown component: t/Y") !=
	      NULL);
	CHECK(strstr(e2e_logs(), "t%2FY.json: composite type skipped: Unknown component: t/X") !=
	      NULL);
	CHECK(hakkas_process_count(e2e_hakkas) == 2);
	CHECK(strstr(e2e_logs(), "placeholder") == NULL);
	CHECK(block_types_get("t/A") != NULL && block_types_get("t/X") == NULL);

	/* Over the wire: the instance (two levels deep) is one node, and the
	 * type's source is its file's canonical form. */
	E2eClient a;
	CHECK(e2e_connect(&a));
	CHECK(e2e_login(&a, "alice"));
	e2e_send(&a, "graph", "connect", "{'id':'g2'}");
	EXPECT(&a, "graph", "clear", NULL);
	EXPECT(&a, "graph", "addnode",
	       "{'graph':'g2','component':'t/A','id':'c','metadata':{'x':50,'y':50}}");
	EXPECT(&a, "graph", "addinitial",
	       "{'graph':'g2','src':{'data':'2'},'tgt':{'node':'c','port':'in'}}");
	QUIET(&a);
	e2e_send(&a, "component", "getsource", "{'name':'t/B'}");
	const char *r = e2e_recv(&a);
	CHECK(r != NULL && e2e_match(r, "component", "source",
				     "{'name':'t/B','language':'json','library':'hakkas',"
				     "'code':'*','tests':''}"));
	cJSON *m = cJSON_Parse(r != NULL ? r : "");
	const cJSON *code =
		cJSON_GetObjectItemCaseSensitive(cJSON_GetObjectItemCaseSensitive(m, "payload"),
						 "code");
	CHECK(cJSON_IsString(code));
	if (cJSON_IsString(code))
		CHECK_STREQ(code->valuestring,
			    "{\"name\":\"t/B\",\"icon\":\"\",\"description\":\"\",\"blocks\":"
			    "[{\"name\":\"a\",\"type\":\"math/Add2\"}],\"connections\":[],"
			    "\"initials\":[{\"src\":1,\"tgt\":\"a.in2\"}],\"inports\":[{"
			    "\"name\":\"in\",\"tgt\":\"a.in1\"}],\"outports\":[{\"name\":"
			    "\"out\",\"src\":\"a.out\"}]}");
	cJSON_Delete(m);
	e2e_close(&a);
	e2e_stop();
	CHECK(block_types_get("t/A") == NULL && block_types_get("t/B") == NULL);
	CHECK(pal_storage_remove(graph) == PAL_OK);
}

/* ---- Retained values (05 §2.4) ---------------------------------------------- */

static double starts; /* the count at the latest start */

/* Counts its starts and keeps the count: the kept one plus 1. */
static int64_t starts_compute(BlockCtx *ctx)
{
	if (ctx->reason != REASON_START)
		return 0;
	starts = (ctx->kept != NULL ? linkable_to_f64(ctx->kept) : 0) + 1;
	block_ctx_retain(ctx, linkable_from_f64(starts));
	block_ctx_set_output(ctx, 0, linkable_from_f64(starts));
	return 0;
}

static const PortDescriptor starts_out[] = {{.name = "out", .type = "number"}};
static const BlockTypeDef starts_type = {.name = "test/Starts",
					 .icon = "",
					 .description = "",
					 .outputs = starts_out,
					 .output_count = 1,
					 .compute = starts_compute};

/* Whether ring 0 in the file differs from before, which is then updated: the
 * sign of a write. What the records mean is test_retain.c's. */
static bool file_changed(void *arg)
{
	uint8_t *before = arg, now[64];
	size_t len = 0;
	static uint8_t all[HAKKAS_RETAIN_AREA_SIZE];
	CHECK(pal_storage_read(e2e_path(e2e_basedir, POSIX_RETAIN_FILE_NAME), all, sizeof(all),
			       &len) == PAL_OK);
	memcpy(now, all, sizeof(now));
	if (memcmp(before, now, sizeof(now)) == 0)
		return false;
	memcpy(before, now, sizeof(now));
	return true;
}

static bool start_retaining(const HakkasRetainStore *store)
{
	static Config cfg;
	e2e_config(&cfg);
	static const char text[] = "{\"retain\":{\"max_write_interval_s\":1}}";
	CHECK(config_parse(&cfg, text, strlen(text), "test") == CONFIG_OK);
	HakkasParams p = {.ephemeral_ports = true, .retain_store = store};
	if (!e2e_start_params(&cfg, &p))
		return false;
	CHECK(block_types_register(&starts_type) == BLOCK_TYPES_OK);
	return true;
}

/* The engine writes by itself while it runs, at most once per interval, and
 * at its shutdown; the next engine goes on from there. */
static void test_retained(void)
{
	HakkasRetainStore store;
	CHECK(posix_retain_store_open(e2e_path(e2e_basedir, POSIX_RETAIN_FILE_NAME), &store));
	if (!start_retaining(&store))
		return;
	uint8_t ring[64] = {0};
	CHECK(hakkas_process_create(e2e_hakkas, "r", NULL, NULL, NULL, NULL, NULL) == HAKKAS_OK);
	CHECK(hakkas_block_add(e2e_hakkas, "r", "s", "test/Starts", NULL, NULL) == HAKKAS_OK);
	CHECK(hakkas_process_start(e2e_hakkas, "r", NULL) == HAKKAS_OK); /* 1 */
	e2e_iterate(3);
	CHECK(!file_changed(ring)); /* not saved */
	uint64_t t = pal_uptime_ms(); /* before the first write, however long it takes */
	CHECK(hakkas_process_persist(e2e_hakkas, "r", NULL) == HAKKAS_OK);
	CHECK(file_changed(ring));
	CHECK(hakkas_process_stop(e2e_hakkas, "r", NULL) == HAKKAS_OK);
	CHECK(hakkas_process_start(e2e_hakkas, "r", NULL) == HAKKAS_OK); /* 2 */
	CHECK(e2e_run_until(file_changed, ring));
	t = pal_uptime_ms() - t;
	CHECK(t >= 800 && t < 10000);
	CHECK(hakkas_process_stop(e2e_hakkas, "r", NULL) == HAKKAS_OK);
	CHECK(hakkas_process_start(e2e_hakkas, "r", NULL) == HAKKAS_OK); /* 3 */
	CHECK(!file_changed(ring));
	e2e_stop();
	CHECK(file_changed(ring));

	if (start_retaining(&store)) {
		CHECK(hakkas_process_load(e2e_hakkas, e2e_path(e2e_basedir, "graphs/r.json"), NULL,
					  NULL) == HAKKAS_OK);
		CHECK(hakkas_process_start(e2e_hakkas, "r", NULL) == HAKKAS_OK);
		CHECK(starts == 4);
		e2e_stop();
	}
	posix_retain_store_close(&store);
}

/* ---- Setup ------------------------------------------------------------------ */

int main(void)
{
	e2e_setup("engine");
	e2e_put(e2e_path(e2e_webdir, "keep.tmp"), "x");
	e2e_put(e2e_path(e2e_path(e2e_basedir, "graphs"), "g1.json"), GOOD_GRAPH);
	e2e_put(e2e_path(e2e_path(e2e_basedir, "graphs"), "old.json.tmp"), "leftover");
	e2e_put(e2e_path(e2e_confdir, "hakkas.json.tmp"), "leftover");

	RUN(test_run);
	RUN(test_port_in_use);
	RUN(test_other_failures);
	RUN(test_broken_graph);
	RUN(test_types);
	RUN(test_retained);

	e2e_teardown();
	return test_result();
}
