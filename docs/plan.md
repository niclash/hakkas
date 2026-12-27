# Implementation plan

The order in which hakkas gets built: each task is one self-contained change with unit tests,
committed on `main`. The specifications stay the source of truth; this file only sequences
the work. Mark a task `[x]` when its commit lands.

Workflow: tasks run one after another, each in a fresh agent; each is reviewed (tests, diff)
before the next starts. The chain stops on a failed review, an open question, or a decision.

Tasks marked **blocked** depend on an open question in `specifications/00-README.md` and wait
for a decision.

## Phase 1 — Engine core (no networking)

- [x] **1. `Linkable` value type** (`src/graphs/`): the tagged value, `Metric` struct, the
  converters `to_f64`/`to_i64`/`to_u64`/`to_bool`/`default_value`, stringify, string parsing
  per port type (01 §2.1, 02 §3.4 "Initial value encoding"). NaN/±Inf/out-of-range → integer
  conversion: pick the cheapest well-defined behavior and record it in 01 §2.1 (open question
  8 explicitly delegates this). Metric arithmetic rules stay out (open question 9).
- [x] **2. Logging** (`src/system/`): four levels, threshold, file/line tagging, a sink hook
  for later remote mirroring (05 §4).
- [x] **3. PAL interface + POSIX clock/random/storage** (`src/platform/pal.h`,
  `src/platform/posix/`): monotonic ms clock, cryptographic random bytes, storage
  read/write/rename/remove/exists/list with the atomic-write procedure and `.tmp` cleanup
  (01 §0, 05 §2.3).
- [x] **4. Work queue** (`src/graphs/`): fixed-capacity ring buffer of typed entries,
  block handles (slot + generation), per-input source generation, drop-oldest with a drop
  counter (01 §3.2). Capacity: fixed, default 1024 entries, overridable per build (decided).
- [x] **5. Block type registry + built-in math/process types** (`src/blocktypes/`):
  `BlockTypeDef`, registry lookup, every stateless type in 03 §3 table (not `timing/`, not
  `io/`), with compute-function unit tests.
- [x] **6. Generic block runtime + Graph model** (`src/graphs/`): blocks, inputs/outputs,
  links, initials, no fan-in, severing, change threshold resolution, start/stop/destroy,
  `output_set`, the drain loop, "block.port" parsing (01 §2.2–§3.3, 03 §2).
- [x] **7. Graphs registry + event notification** (`src/graphs/`): graph create/delete/
  rename, ports (inports/outports), `GraphNotify` subscriber fan-out, invalid-command
  refusals with the exact messages of 02 §3.4.1, uptime accounting (01 §2.2, §4).
- [x] **8. Timers + `timing/Interval`**: timers as core deadlines in a min-heap, fired by the
  engine loop (no PAL timer: the loop's poll timeout is the only timing primitive, 01 §3.2
  item 7), timer-expiry queue entries, `TIMER_PERIODIC`/`TIMER_SCHEDULED` handling, the
  Interval block (03 §3.1).

## Phase 2 — Persistence and configuration

- [x] **9. JSON library integration**: vendor a pinned cJSON release into `third_party/cjson/`
  (decided, 01 §6) and add it to the core build.
- [x] **10. Graph file load/save** (`src/app/`): 05 §2.1–§2.3 format, file-name encoding,
  placeholder blocks for unknown types, round-trip tests. cJSON does not print every double
  exactly: write f64 values via `linkable_stringify` + `cJSON_CreateRaw`, and decide how a
  non-finite initial is stored (`third_party/cjson/README.md`, "Numbers").
- [x] **11. Configuration file + POSIX CLI** (`src/system/`, `src/platform/posix/`): `hakkas.json`
  keys and defaults (05 §1.1), command tree `list types`, `describe type|topology`,
  `run process|daemon` (05 §1.2).

## Phase 3 — Network and protocol

- [x] **12. PAL sockets + event loop** (POSIX `poll`): the single loop of 01 §3.2.1 —
  sockets, firing due timers (`runtime_fire_timers`, poll timeout from
  `runtime_timer_timeout_ms`), queue drain. Done: PAL sockets, `pal_poll`, the cross-context
  handoff (`pal_handoff_push`) and stop request (01 §0.2); the portable loop
  `src/engine/loop.h` with pluggable listeners/connections, bounded outgoing buffers and tick
  hooks for other deadlines (01 §3.2.1); POSIX `SIGINT`/`SIGTERM` handlers
  (`platform/posix/signals.h`).
- [x] **13. HTTP static server** (05 §3): GET only, SPA fallback, `.gz` variants. Build it on
  the loop (`engine/loop.h`): `loop_listen` with an `on_accept` that sets a `LoopConnHandler`;
  stream files through `on_drained`/`loop_conn_space`, pause reading with
  `loop_conn_pause_read` while a response is pending, `loop_conn_close` after the response;
  choose the listener's `out_cap` and a request-header limit, and an idle timeout via a tick
  hook (`loop_add_tick`) if one is wanted. Done: the incremental HTTP/1.1 request-head parser
  `src/protocol/http.h` (8 KiB / 32 fields, header lookup, token lists, keep-alive,
  `Accept-Encoding`), the web server `src/engine/web_server.h` (GET and HEAD, secure path
  mapping, SPA fallback for extension-less paths, `.gz` variants, keep-alive, timeouts via a
  tick hook), the PAL streaming read `pal_file_open`/`read`/`close` (01 §0.1); the loop gained
  `loop_remove_tick`, `loop_now_ms` and a listener `on_closed` callback. Decisions: 05 §3.
Order change: task 15 (crypto) was done **before** task 14, because the WebSocket handshake needs
SHA-1 and base64 for `Sec-WebSocket-Accept` and the specs forbid hand-written cryptographic
primitives (01 §6). Task 14 uses `src/system/crypto.h` (`crypto_sha1`, `crypto_base64_encode`;
`tests/test_crypto.c` checks the RFC 6455 §1.3 example).

- [x] **14. WebSocket layer** (RFC 6455): upgrade, Origin check, connection and frame-size
  limits (02 §0). On the loop: `max_connections` is counted with `loop_listener_conn_count`
  (refuse the upgrade with 503 above it; set the listener's hard `max_conns` somewhat higher
  so the 503 can be sent); choose `out_cap` (a full outgoing buffer closes the connection,
  01 §3.2.1). Parse the upgrade request with `src/protocol/http.h` (task 13): read into
  `http_request_space`/`http_request_commit`; on `HTTP_PARSE_COMPLETE` the fields are there
  (`http_request_header`, `http_request_header_count` for exactly one `Sec-WebSocket-Key`,
  `http_request_header_has_token` for `Connection: Upgrade` / `Upgrade: websocket`), and the
  bytes after the head (`http_request_leftover`) are already WebSocket frames. A parse error's
  status is `http_parse_status`; the web server's error-and-close path (discard the buffered
  input before `loop_conn_close`, `engine/web_server.c`) avoids a reset. The head buffer can
  be freed after the upgrade (`http_request_init` takes the caller's buffer). The web server
  uses one of the loop's 4 tick hooks. Done: the socket-free pieces `src/protocol/websocket.h`
  (accept key, frame header codec, close codes, an incremental UTF-8 validator, the own-origin
  check) and the server `src/engine/ws_server.h` on the loop (upgrade, Origin check,
  `max_connections`/503, framing and reassembly, close handshake, server pings, a callback API
  for the protocol layer, `ws_server_open_config`); the loop gained `loop_conn_set_out_cap`
  and `LOOP_TICKS_MAX` went from 4 to 8. Decisions: 02 §0 (upgrade, Origin rules, a missing
  Origin is 403, what counts toward the limit, outgoing buffer sizing and its MCU cost, TLS
  refused for now).
- [x] **15. Crypto primitives**: SHA-256, HMAC-SHA256, PBKDF2, base64/base64url, constant-time
  compare, via mbedTLS (decided, 01 §6). Done before task 14 (see above): a vendored mbedTLS
  3.6.7 subset with hakkas' own configuration (`third_party/mbedtls/README.md`) under the thin
  API `src/system/crypto.h` (also SHA-1, `crypto_zeroize`, strict decoders), which replaced task
  11's `system/base64.h`. `tests/test_crypto.c` checks the RFC 7677 SCRAM-SHA-256 example end to
  end (SaltedPassword … ServerSignature and the server's proof check), the chain task 16 uses
  with 02 §2.3's AuthMessage.
- [x] **16. Authorization**: users file, SCRAM handshake, sessions, roles/capabilities, rate
  limiting, `hakkas user add|passwd|del|list` (02 §2). The CLI (task 11, `platform/posix/cli.c`)
  parses `user <add|passwd|del|list>` and refuses it as "not implemented yet": implement the
  subcommands and their arguments here. The users file path is `Config.auth.users_file`.
  Session expiry and login back-off are deadlines: run them from a tick hook
  (`loop_add_tick`, 01 §3.2.1); rate limiting keys on `loop_conn_peer(conn)->addr`
  (on a WebSocket: `ws_peer(conn)->addr`). Session expiry gets its own tick hook (8 are
  available; the WebSocket server's covers only its handshake, ping and close deadlines). The
  session idle timeout counts client messages (`on_message`), not the pongs to the WebSocket
  server's pings (02 §0, "Liveness"). The session lives in the connection's user context
  (`ws_set_user`) and ends in `on_close` (02 §2.5 item 2). Done: the credential store
  `src/protocol/users.h` (records, strict parsing and printing, key derivation,
  `users_load`/`users_load_startup`/`users_save` through the PAL in `users_file.c`, at most `HAKKAS_USERS_MAX` = 32 users), the
  authorizer `src/protocol/auth.h` (the `Authorizer` interface `AuthOps` and the real one,
  `auth_create`; per-connection state, challenge/login with 02 §2.3's AuthMessage, sessions
  with idle and lifetime expiry from the tick hook `auth_tick`, roles → capabilities,
  `auth_command_rule`/`auth_permits` for every command, the rate limiter with deferred
  challenges, logging), the POSIX password reader `platform/posix/password.h` (echo off on a
  terminal, one line otherwise) and the `user` subcommands in `platform/posix/cli.c`
  (`cli_main`/`cli_execute` now take the input stream). Decisions: 02 §2.2–§2.5 (strict file
  format, names without control characters, a malformed file → no users but the engine
  starts, the file read at startup only — changed by task 18: re-read at every challenge —, challenge and login rules, what counts as a failure,
  close code 1008 after 3 failures, back-off counted from the last failure and the deferred
  challenge, the interface's extra operations, log lines), 05 §1.2 (commands, password
  input), 05 §1.4 step 3.
- [x] **17. Protocol dispatcher**: envelope validation, error format, secret gating,
  capability checks, `environment`/`runtime`/`component`/`trace` (02 §1, §3.1–§3.2, §3.5–§3.6).
  Built on `src/engine/ws_server.h` (task 14): pass a `WsHandler` (`on_open` allocates the
  per-connection state and stores it with `ws_set_user`; `on_message` gets one complete,
  valid UTF-8 text message, NUL-terminated, valid during the call only; `on_close` frees the
  state, once per opened connection, after which the `WsConn` is gone; `on_drained`) and its
  context to `ws_server_open_config`. Send with `ws_send_text` (a message that does not fit
  the outgoing buffer closes the connection, 01 §3.2.1, so check `ws_send_space` before a
  burst), close with `ws_close(conn, code, reason)`. The server never looks at message
  contents and never logs them.
  Authorization (task 16, `src/protocol/auth.h`, whose header comment shows the flow): take an
  `Authorizer` (the real one from `auth_authorizer`, a fake in tests). `on_open`:
  `ops->open(self, ws_peer(conn)->addr, &events, conn_state)` (NULL: close the connection);
  `on_close`: `ops->close`. For **every** message call `ops->activity` first (the idle
  timeout). Gating: `auth_command_rule(protocol, command)`; if `gated`,
  `ops->validate_secret(secret)` else `"Not authenticated"` (never echo the value); then
  unknown (`!known`) → the generic error; then `auth_permits(ops->capabilities_for(c), &rule)`
  else `"Not permitted: <protocol>:<command>"`. `environment:challenge {user, cnonce}` →
  `ops->challenge`: `AUTH_OK` reply `{salt, iterations, nonce}` from the `AuthChallenge`;
  `AUTH_DELAYED` send nothing now — the `on_challenge` callback (from `auth_tick`) sends the
  reply later (its argument NULL: `"Login failed"`); `AUTH_FAILED` `"Login failed"`.
  `environment:login {user, nonce, proof}` → `ops->verify_proof`, then on `AUTH_OK`
  `ops->issue_secret` (false: `"Login failed"`) and reply `{secret, role
  (users_role_name), capabilities (auth_capability_name of the set bits in order),
  server_signature}`; `AUTH_FAILED` `"Login failed"`; `AUTH_FAILED_CLOSE` `"Login failed"`
  then `ws_close(conn, WS_CLOSE_POLICY, ...)` (1008, 02 §2.5). Missing or mistyped
  payload fields of `challenge`/`login` also answer `"Login failed"` (pass NULL). `logout` →
  `ops->revoke_secret`, reply `{"protocol":"environment","command":"logout"}` (no payload).
  `on_expired` (from `auth_tick`): send that same logout message and stop event delivery.
  Event delivery and `runtime:runtime`'s capabilities use `ops->capabilities_for(c)` (0 =
  not authenticated). Callbacks never come from inside an `ops` call, only from
  `auth_tick`, and must not call `ops->close`.
  Done: the dispatcher `src/protocol/dispatcher.h` (`Protocol`, one `ProtoConn` session per
  connection behind a `ProtoTransport` — send, space, pending, close — so tests use a fake;
  `protocol_ws_handler()` in `protocol_ws.c` adapts it to `WsConn`), the wire messages
  `src/protocol/messages.h` (envelope, the two special shapes, errors, the replies, ISO 8601
  times, and `proto_msg_event`, the `GraphEvent` → message mapping), `ws_send_pending` in the
  WebSocket server, and `tests/test_dispatcher.c` (fake connections and a fake `Authorizer`,
  plus a full SCRAM login through the real one). Mapped events: graph created/deleted,
  status, started, stopped (a started graph's `delete_graph`), error. Log mirroring is the
  layer's log sink. Decisions: 02 §1.2 (check order, envelope, the raw text bounded to 256
  bytes, the generic error `"Unknown command: <protocol>:<command>"`, `"Invalid field:
  <name>"`, when `"graph"` is set, out of memory closes with 1011, bursts deferred to
  `on_drained` or `"Reply too large"`), 02 §2.5 (dispatcher), §3.2, §3.5, §3.6, §4.1
  (subscription from login, unscoped), 05 §4 (mirroring).
- [x] **18. `graph:*` and `network:*` commands**: every command and broadcast of 02 §3.3–§3.4,
  `graph:connect` snapshot, scoping, `network:edges` live values (02 §4).
  The snapshot must fit the connection's free outgoing space (`ws_send_space`; `WS_OUT_BUFFER_SIZE`,
  64 KiB by default, smaller on the MCU, 02 §0 "Outgoing buffer"): if it does not, wait for
  `on_drained` and generate it then (still atomic). Decide (and record in 02 §4.1.1) the
  answer to a graph whose snapshot exceeds the whole buffer — e.g. a `network:error` instead
  of an endless close/reconnect cycle.
  From task 17 (`src/protocol/dispatcher.c`, `messages.c`): add each command to the
  `commands[]` table (`{protocol, command, handler}`; secret gating and the capability check
  are already done before a handler runs, and a known command without a handler gets the
  generic error); add the `graph:*` events to `proto_msg_event`'s switch (the `GraphEvent` →
  message mapping, built once per event for every subscriber; `GRAPH_STARTED`/`STOPPED`,
  `STATUS`, `CREATED`, `DELETED`, `ERROR` are mapped already). Missing or mistyped payload
  fields: `invalid_field()` (`"Invalid field: <name>"`, with `"graph"` for a valid graph id,
  02 §1.2); refusals via `GraphsMessage` and `reply_error(c, msg.text, known_graph(id))`.
  `graph:connect` re-scopes with `protocol_conn_scope` (a login starts unscoped); the
  snapshot is a burst: reuse the burst helpers (`Burst`, `burst_send`, a new `PENDING_` flag
  for `protocol_conn_drained`; `send_pending` 0 means the buffer is empty, so the answer to a
  snapshot that never fits is chosen there — currently `"Reply too large"` for the other
  bursts). `graph:list`/`network:getstatus` are `graphs_status_all`/`graphs_status`.
  `network:edges` subscriptions must end on logout and expiry too (`cmd_logout`,
  `on_expired`) and on close (`protocol_conn_close`).
  Done: every `graph:*` command of 02 §3.4 and `network:*` command of 02 §3.3 in
  `src/protocol/dispatcher.c` (the group commands of 02 §3.4.2 still answer the generic error,
  open question 4), every graph event in `proto_msg_event` plus the snapshot and
  `network:data` builders in `src/protocol/messages.h` (`proto_msg_graph_clear`, `_addnode`,
  `_addedge`, `_addinitial`, `_addport`, `_data`), the `graph:connect` snapshot as a burst with
  `PENDING_CONNECT` (re-scope at the instant the snapshot is sent; `"Graph too large to send:
  <id>"` when it never fits), `network:edges` as `InputWatch`es per connection (coalesced under
  back-pressure, `PENDING_DATA`), and the users file re-read at every challenge
  (`AuthConfig.load_users`, `users_loader`, read into the borrowed store, now non-const).
  Decisions: 02 §1.1 (getstatus wording), §1.2, §2.2 ("When it is read"), §3.3, §3.4 (request
  handling, `changeedge` metadata `{}`), §4.1, §4.1.1, §4.2; 05 §1.2, §1.4 step 3.
- [x] **19. Engine startup + `run`**: the startup sequence of 05 §1.4 wired end to end. Task 11
  parses `run process|daemon` and its options and applies them to the `Config` (`cli_config`),
  then refuses with "not implemented yet" (`cli_execute`): complete `run` here, including
  `config_generate_engine_id` and `config_ensure_server_secret` (05 §1.1) after the overrides.
  Loop wiring (05 §1.4 steps 2, 8, 9): `loop_init` over the runtime before the IO provider
  starts, `posix_stop_signals_install`, `loop_listen` on `cfg.host` for `port` and `port + 1`
  (a failure refuses startup), `loop_run`, then `loop_deinit` and
  `posix_stop_signals_restore`. The web server (task 13) is `web_server_open_config(&loop,
  &cfg, &srv)` in step 8 (a failure refuses startup); after `loop_run` returns,
  `web_server_close(srv)` (safe after the loop's shutdown closed its listener), then
  `loop_deinit`. The WebSocket server (task 14) likewise: `ws_server_open_config(&loop, &cfg,
  &handler, ctx, &ws)` in step 8 (the protocol layer's `WsHandler`, task 17; a failure,
  including `tls.enabled`, which is refused as not implemented yet, refuses startup);
  `ws_server_close(ws)` after `loop_run`, before `loop_deinit`.
  Authorization (task 16): in step 3, after `config_ensure_server_secret`,
  `users_load_startup(&store, cfg.auth.users_file)` (it never refuses startup; `store` a static
  `UserStore`) and `auth_create` with `{&store, cfg.auth.server_secret,
  cfg.auth.idle_timeout_s, cfg.auth.max_lifetime_s, clock = a two-line wrapper over
  loop_now_ms, random_bytes = pal_random_bytes, load_users = users_loader, load_users_ctx =
  cfg.auth.users_file}` (task 18: the users file is re-read at every challenge, into `store`; a
  failure refuses startup), then
  `loop_add_tick(&loop, auth_tick, auth)`; hand `auth_authorizer(auth)` to the protocol layer;
  after `loop_run`: `ws_server_close`, `loop_remove_tick`, `auth_destroy`. A `--users <file>`
  override already lands in `cfg.auth.users_file`.
  Protocol layer (task 17): after the graphs are loaded and before the listeners open,
  `protocol_create(&(ProtocolConfig){&gs, &gf, &cfg, auth_authorizer(auth)}, &proto)` (needs
  `cfg.engine_id` set, i.e. after `config_generate_engine_id`; it registers the log mirror
  sink when `log.mirror` is on; a failure refuses startup), then `ws_server_open_config(&loop,
  &cfg, protocol_ws_handler(), proto, &ws)`. After `loop_run`: `ws_server_close(ws)`, then
  `protocol_destroy(proto)`, then `loop_remove_tick`/`auth_destroy`.
  Done: the portable startup `src/engine/engine.h` (`engine_start` = steps 1-8 with a copy of
  the `Config` and `EngineParams` — the load mode, the platform's start/stop hooks around the
  loop, a test-only `ephemeral_ports` —, `engine_run` = step 9, `engine_stop` = the shutdown,
  also of a partial startup; `engine_web_port`/`_ws_port`/`_loop`/`_config`), the servers'
  `web_server_open_config_at`/`ws_server_open_config_at` (an explicit port, 0 = ephemeral, for
  that test parameter), `run` in `platform/posix/cli.c` (the POSIX stop signals as the hooks;
  the engine registers the block types, so `cli_main` no longer does for `run`),
  `tests/test_engine.c` (real loopback sockets: `GET /`, the upgrade with the own Origin,
  getruntime before login, a SCRAM login, the `graph:connect` snapshot of a graph started at
  boot, the stop, no descriptor leaked; the startup failures) and `run`'s exit codes in
  `tests/test_cli.c`. Decisions: 05 §1.2 (`run`, exit codes), §1.4 (the implementation
  decisions: the PAL initialized before step 1, `graphs/`/`types/` created or startup refused,
  the `.tmp` cleanup, `run process` refuses a graph file that does not load while `run daemon`
  skips it, the ready line, the shutdown order, nothing saved at shutdown), §2.3; 01 §0.1, §5,
  §6.
- [x] **20. End-to-end protocol tests**: real WebSocket client tests from the 02 message
  catalog, refusal cases, multi-client command → event checks (05 §5).
  From task 18: `tests/test_dispatcher.c` covers every command in-process with the fake
  transport (exact payloads, two editors and a viewer, refusals, scoping, snapshot order,
  placeholders, too-large and deferred snapshots, initial encoding, `network:edges`, the users
  file reload); the end-to-end tests should add what only a real socket shows: the snapshot
  against the real `ws_send_space` with `WS_OUT_BUFFER_SIZE` (a graph just under and just over the
  buffer: `"Graph too large to send: <id>"`, connection open), the deferred snapshot after a
  burst that filled the buffer (`on_drained`), `network:data` coalescing while the client does
  not read, and a users-file edit while the engine runs (next login).
  From task 19: start the whole engine in-process as `tests/test_engine.c` does
  (`engine_start` with `EngineParams.ephemeral_ports`, a temporary confdir/basedir/webdir, a
  test user with a low iteration count), drive it with `loop_run_once(engine_loop(e))` while
  the clients use non-blocking sockets, and end with `pal_request_stop`, `engine_run`,
  `engine_stop`; its WebSocket client, SCRAM login and frame helpers can move into a shared
  test header.
  Done: the shared helpers `tests/e2e.{h,c}` (start/stop the engine in a temporary
  directory with test users of every role, connect with the own Origin, the SCRAM login,
  send an envelope or raw frames, receive with a bound on loop iterations, expect a message by
  protocol/command and parsed JSON payload — objects in any order, arrays exact, `'*'` for any
  value —, silence checked with a barrier request, collect up to a barrier, expect a close
  code; `test.h` gains `TEST_SHARED_FAILURES` so the helpers' checks count), `test_engine.c`
  on top of them, and three executables (about 2 s together under ASan):
  `test_e2e_catalog` (every request/response pair of 02 §3 — runtime, network including a
  failed persist, graph including the snapshot and `removenode`'s compound events,
  component, trace, environment —, the 25 refusal cases of §3.4.1 each with the error to the
  sender only and no event on two other connections, the envelope errors of §1 and the raw
  text cut at 256 bytes, the generic error per sub-protocol, `"Not authenticated"` including a
  secret of another connection, `"Not permitted: …"` for the viewer and operator, `"Login
  failed"`, the close with 1008 after three failures, logout), `test_e2e_clients` (the same
  events as byte-identical frames on two editors whoever sends, a conflicting `addnode` won by
  the first, refusals without events, scoping to another graph, an unauthenticated
  connection seeing nothing, the snapshot exactly as large as an empty outgoing buffer and one
  byte larger, the snapshot deferred behind a reply in the buffer, `network:data` coalescing
  while the client does not read, the users file edited while running, a 1009 close (whole
  and fragmented), a command in three fragments across many TCP writes with a ping between,
  200 pipelined commands, clients reset mid-burst in both directions, log mirroring) and
  `test_e2e_dataflow` (three chained `math/Add2` with live values through initials, a stop and
  start and a removed edge; a 20 ms `timing/Interval` toggling on the real clock;
  `network:persist`, a restart in daemon mode and the same snapshot, started, values flowing).
  No engine bug found. Decisions: 05 §5 (implementation note).
  Fix afterwards (found by a probe during task 20): a fast `network:data` stream filled the
  outgoing buffer to within one value of full, so the client's next reply or the next event no
  longer fit and closed the connection (02 §0). Lossy messages (`network:data`, the log
  mirror) now leave a **reserve** free — a quarter of the buffer (`send_capacity /
  PROTO_DATA_RESERVE_DIV`, 16 KiB of the default 64 KiB, a per-build override) — that replies
  and events may use; and while a burst is deferred no lossy message is sent, so a stream
  cannot keep the buffer from draining (the burst goes first at `on_drained`, the coalesced
  values after it). `ProtoTransport` gains `send_capacity` (`ws_send_capacity`). Tests:
  `test_data_reserve` in `test_dispatcher.c` (the boundary at the reserve and one byte into it,
  a reply and an event using the reserve, a value too large for any buffer dropped, the
  burst's precedence) and `test_data_stream_replies` in `test_e2e_clients.c` (a watcher that
  stops reading while values stream sends `network:getstatus` and `graph:changenode` and gets
  an unrelated `runtime:new_graph`: it stays connected and gets all of them, then the current
  value; without the reserve it is closed). Decisions: 02 §0, §1.2, §4.2.

## Phase 4 — Provisional / blocked areas

- [x] **21. Composite block types — runtime + `types/` persistence** (03 §5–§5.1). The
  `graph:*group` wire commands were blocked (open question 4); only their model side is done
  here (the wire commands: task 21b).
  From task 17: `component:getsource` returns `code: ""` for every type (`cmd_getsource` in
  `src/protocol/dispatcher.c`): give a composite its authoring JSON there; the
  `component:component` broadcast of a new or changed type (02 §3.4.2, system-wide per §4.1)
  needs a broadcast to every connection with a live session (as the log mirror iterates
  them), built with `proto_msg_component`.
  From task 19: startup step 6 is a marked no-op in `engine_start` (`src/engine/engine.c`),
  between the built-in block types (step 4) and the graphs (step 7); `<datadir>/types/` exists
  by then (created in step 2) and its `.tmp` leftovers are gone.
  Done: `CompositeDef` in `src/graphs/block_type.h` (resolved inner blocks, edges, initials,
  port mappings; `BlockTypeDef.composite` is typed now); composite instances on the one
  generic runtime (`src/graphs/graph.c`, `block.c`: an instance is an ordinary block whose
  inner blocks are real blocks kept in the instance, `Block.inner`/`parent`; the structure
  stays on the instance, the dataflow maps through `block_input_target`/
  `block_output_source`; `block_input_value`/`block_output_value` read through it, used by
  the dispatcher's coalesced `network:data`); `src/blocktypes/composite_types.h` (parse,
  validate and register the 03 §5.1 JSON with every refusal and its message, the canonical
  document and `composite_types_source`, unregister/rename refused while in use, change
  description/icon, `composite_types_reset`, and `composite_types_assemble`, the 03 §5.2
  assembly from a selection); `src/app/type_files.h` (save, delete, startup loading in
  dependency order; `graph_files_read`/`graph_files_list` shared from `graph_files.c`);
  startup step 6 and the shutdown in `engine.c`; `component:getsource` returns a composite's
  canonical JSON. Tests: `tests/test_composite.c` (refusals, round trip through text and
  files, nesting, instances: values, initials, defaults, stale queued values, watches,
  rename, removal, a `timing/Interval` inside, the threshold override, a graph file with
  an instance, registry operations, loading `types/` with leftovers, the assembly),
  `test_composite` in `test_dispatcher.c` (list, getsource, snapshot, `network:edges`),
  `test_types` in `test_engine.c` (startup step 6 through `engine_start`). Decisions: 03 §5
  (runtime: mapping, inner naming, lifecycle, defaults, change threshold), §5.1 (shape,
  check order and messages, fan-in, canonical form, registry operations, description/icon
  changes allowed while in use), §5.2 (order, default names, what is left out); 01 §2.3,
  §3.3; 02 §3.4.2, §3.5; 05 §1.4 step 6 and shutdown, §2.3 (type files).
  For the group commands (task 21b): `graph:addgroup` is
  `composite_types_assemble` + `composite_types_register` + `type_files_save`;
  `removegroup` `composite_types_unregister` + `type_files_delete`; `renamegroup`
  `composite_types_rename` + `type_files_save` (new) + `type_files_delete` (old);
  `changegroup` `composite_types_change` + `type_files_save`; each new or changed type then
  needs a `component:component` broadcast to every connection with a live session (as the
  log mirror iterates them), built with `proto_msg_component`; the provisional messages of
  03 §5.1 become the `network:error` texts.
- [x] **21b. Group wire commands** (02 §3.4.2): `graph:addgroup`/`removegroup`/`renamegroup`/
  `changegroup` on the task-21 model functions, with their broadcasts and a `component:component`
  broadcast for new/changed types. Open question 4 is decided: "save as component" — the
  selected nodes are left unchanged.
  Done: the commands are `type_files_add_group`/`_remove_group`/`_rename_group`/`_change_group`
  in `src/app/type_files.h` (model + type file + events, like `graph_files_persist`), called by
  the dispatcher's `cmd_*group` (field checks); new events `GRAPH_EVENT_GROUP_ADDED/REMOVED/
  RENAMED/CHANGED` (graph-specific) and `GRAPH_EVENT_COMPONENT` (system-wide) through
  `graphs_notify_group`/`graphs_notify_component`, mapped in `proto_msg_event`;
  `composite_types_rename_check` (the rename's checks alone). Decisions in 02 §3.4.2 (scope,
  field order, refusal order, applied event shapes, no `component:*` for a removal, a failed
  save refuses the command and rolls back: `addgroup` unregisters, `renamegroup`/`changegroup`
  write the file before the model changes; a failed deletion is logged and stands), §1.2,
  §3.4, §3.5; 03 §5.1 (the messages are the documented texts), §5.2 (no explicit port
  names); 05 §2.3. Tests: `test_groups`, `test_group_refusals`, `test_group_storage` in
  `test_dispatcher.c` (broadcasts on a, b, v and the system-wide `component:component` on a
  connection scoped to another graph, every refusal to the sender only, the selected nodes
  unchanged, the files written/renamed/deleted, the rollback of a failed save),
  the group events' scoping in `test_graphs.c`, `test_groups` in `test_e2e_catalog.c`.
- [x] **21c. Drop the change-threshold override; add `process/Deadband`** (open question 7,
  01 §3.3, 03 §3, 02 §3.4, 05 §2.1): remove the per-instance `change_threshold` from node
  metadata handling (validation, merge, composites, snapshots, files — an old key becomes an
  ordinary opaque key) and add the `process/Deadband` block with type default threshold 0.
  Done: `BlockMetadata.change_threshold`, `BlockChange.threshold`/`change_threshold` and
  `enum threshold_change` are gone; `block_change_threshold` is type default → engine-wide
  (inner blocks alike); `graph_json` treats `change_threshold` as an opaque key (no
  validation, kept in its order after `x`, `y`). `process/Deadband` in
  `src/blocktypes/process.c` (after `process/Linear`, icon `filter`, no state, type default
  threshold 0). Decisions in 03 §3: START sets `out = in`; a `threshold` change alone
  re-evaluates; a NaN or negative `threshold` counts as 0; STOP changes nothing. Tests:
  `test_deadband`/`test_deadband_zero` and the opaque-key checks in `test_graph.c`,
  `test_graph_json.c`, `test_graphs.c`, `test_composite.c`, `test_graph_files.c`,
  `test_dispatcher.c`; the descriptor in `test_block_types.c`.
- [x] **21d. Remove `Metric`** (open question 9, 01 §2.1): drop the `Metric` value type,
  its parsing (`"<number> <unit>"` now gives 0.0 like any invalid number text), stringify,
  JSON/file forms and the `BlockCtx.error` flag, from the code and the tests.
  Done: `Metric`, `enum metric_category`, `LINKABLE_METRIC` and `linkable_from_metric` are
  gone from `graphs/linkable.h` (the heap strings now back only string values);
  `linkable_parse` of a `"number"` is f64 when wholly a number, else 0.0; `Block.error` and
  `BlockCtx.error` are gone. Tests: `test_exactly_five_types` and the `"4.2 V"` → 0.0 cases
  in `test_linkable.c`, `test_graph_json.c`, `test_graph_files.c` (from a file),
  `test_dispatcher.c` (`graph:addinitial`) and `test_e2e_catalog.c`; the back-pressure
  tests in `test_e2e_clients.c` stream large values into a string port of a test type.
- [x] **21e. Host-managed lifetime + local C API** (open question 12, 02 §6, 05 §1.4): the
  engine stops loading/starting graphs itself; the host (POSIX `main.c`, later the Zephyr
  app) does it through a local C API carrying the protocol's commands and events; the POSIX
  host reads `processes.json` (05 §1.2). The API is typed C functions + event structs over
  the same `graphs_*` command layer as the dispatcher (02 §6).
  Done: the public header `src/hakkas.h` (code `src/engine/hakkas.c`): `hakkas_create`
  (startup steps 1-6, 8 over `engine_start`), `_run`, `_run_once`, `_request_stop`,
  `_destroy`, `_add_tick`; `hakkas_process_load` (stopped, returns the id and the file's
  `started` flag), `_load_saved`, `_create`, `_delete`, `_rename`, `_start`, `_stop`,
  `_persist`, `_status` (a read, no event), `_count`/`_at`; `hakkas_block_*`,
  `_connection_*`, `_initial_*`, `_port_*`, `_group_*` (one per `graph:*` command, metadata
  as JSON object text, typed initial values); `hakkas_subscribe` delivering a `HakkasEvent`
  per `GraphEvent`, unscoped; refusals `HAKKAS_REFUSED` with the wire's messages
  (`"Invalid field: <wire field>"` for a NULL argument); model-changing commands from an
  event callback are `HAKKAS_ERR_BUSY`. `engine_start` no longer has step 7 (no
  `EngineParams.load`/`graph_files`; `engine_graphs`/`engine_files` accessors);
  `graph_files_load_text`/`_load` never start a graph and report the flag (`bool *started`),
  `graph_files_load_all` takes a per-graph callback, `graph_files_load_list` is gone (the
  host splits the list). The POSIX host `src/platform/posix/host.{h,c}`: `run process`,
  the new `run processes <file>` and `run daemon` load through the C API, then start in load
  order the processes whose list entry has `"start": true`, or without one whose file's
  flag is set; lifecycle events logged at info. The process list parser
  `src/app/process_list.{h,c}` (portable): both forms, paths relative to the list's
  directory, strict validation, unknown members warned; `bindings` and `links` logged at
  info and ignored. `describe topology` starts a graph whose flag is set, so it still prints
  the canonical form. Decisions: 02 §6 (header, API shape, results, events, threading,
  time), 05 §1.2 (`run processes`, process lifetime in the POSIX host, the process list
  file), §1.3, §1.4 step 7 and its failures, §2.1, §2.2, §2.3; 01 §5, §6; 00-README open
  questions 12, 13. Tests: `test_api` (every function's success and refusals with the exact
  messages, the typed events rendered from their fields equal the frames a logged-in
  WebSocket client receives, for commands through the C API and over the wire; busy
  callbacks, subscribing from a callback, a tick hook, load/load_saved/persist/delete with
  files), `test_process_list`, the host's modes in `test_cli` (`run process`, `run daemon`,
  `run processes` in both forms with start flags, relative paths, a missing or malformed
  list, a graph that does not load, `examples/example.json` through a list, the
  bindings/links log lines), `test_engine` (the engine starts no process by itself; the e2e
  helpers load processes through the C API), `test_graph_files` (the flag reported, nothing
  started).
- [x] **21f. Links between processes** (open question 13, 01 §2.2, 05 §1.2): explicit links
  from one process's outport to another's inport, declared in `processes.json` and created by
  the host through the C API; values travel like edges; stopped source → last value kept,
  absent source or removed link → default. Runtime link commands for the UI (wire + C API)
  and persisting UI-made links are still to be designed.
  From task 21e: `app/process_list.h` already parses `links` (an array of objects with
  non-empty strings `from`, `to`; only the count is kept, `ProcessList.link_count`) and the
  POSIX host (`platform/posix/host.c` `load_list`) logs `<file>: <n> link(s) ignored: links
  between processes are not implemented yet` — keep the links (split `from`/`to` on the last
  `.`, 01 §2.4) and create them through new C API functions after every process is loaded
  and before any is started (the host loads all first, then starts). Links in `run process`
  / `run daemon` mode have no source yet. The C API's events would need a link event type
  (`HakkasEvent`), and 05 §1.2's "Not implemented yet" bullet and 00-README open question 13's
  last sentence change.
  Done: the model in `src/graphs/graph_links.c` (declared in `graphs/graph.h` "Links between
  processes"): a `ProcessLink` (source graph + outport name, target graph + inport name, the
  resolved inner block/port of each) kept in the `Runtime` (`rt->links`, creation order), an
  entry of the outport's inner output's fan-out `Link`s and the inport's input's third kind of
  source, `INPUT_SOURCE_LINK` (edge machinery reused: `block_links_output`,
  `output_links_reserve`, `output_unlink`, `input_source_changed`, `input_clear_source`,
  `input_revert` are now shared in `graph_internal.h`). `graph_link_add`/`_remove`,
  `graph_links_remove_graph` (deletion), and internally `graph_links_remove_port` (port
  removal/rename, so also block removal) and `graph_links_drop_graph` (silent, in
  `graph_destroy`). `graph_add_initial` refuses a linked input; `graph_remove_block`'s
  outbound pass leaves links to the ports. Registry: `graphs_add_link`/`graphs_remove_link`,
  link events system-wide, `graphs_delete_graph` removes the links after the stop and before
  `GRAPH_DELETED`; new statuses `GRAPH_ERR_INVALID_LINK_DIRECTION`, `_LINK_EXISTS`,
  `_NO_SUCH_LINK`. Events `GRAPH_EVENT_LINK_ADDED`/`_REMOVED` (graph = the source, `.link`);
  `proto_msg_event` returns NULL for them (no wire message). C API: `hakkas_link_add`,
  `_remove`, `hakkas_link_count`/`_at` (`HakkasLink`), `HAKKAS_EVENT_LINK_ADDED`/`_REMOVED`
  with `to_process`/`to_port`. Process list: `ProcessList.links` (`ProcessListLink`, each
  reference split on its last `.`; a reference without a process or port is malformed).
  POSIX host: links made after loading and before starting, a refused link refuses startup,
  `link … made`/`removed` logged at info; the "ignored" log line is gone. Decisions: a linked
  port removed or renamed (also with its block) removes the link (reported before the port's
  event), a process may link to itself, block/process renames keep links, a link onto an input
  with a retained connection is refused, link events have no wire message (01 §2.2 "Links
  between processes", §4; 02 §6 "Links between processes", events, threading; 05 §1.2 links,
  monitoring, validation, "Not implemented yet"; 05 §2.1 inports/outports; 00-README open
  question 13). Tests: `test_links` (new: values and threshold, delivery on link, stopped
  source, removal with queued values dropped, deleting either process, port removal/rename and
  block removal with event order, renames, self-link, fan-in both ways incl. a retained
  connection, refusals, links left at shutdown), `test_api` (`test_links`: messages, host
  events, the wire client sees exactly the non-link events, values watched over the wire;
  `test_links_from_files`: two graph files chained by a process list's link),
  `test_process_list` (links split, malformed references), `test_cli` (`run processes` with a
  link: made before the starts; an unknown port or process refuses startup).
  **Still open** (open question 13): runtime link commands for the UI — wire commands and
  messages (`graph:*`-like or `runtime:*`), whether links appear in the `graph:connect`
  snapshot or `network:status`, their capability (02 §2.4) — and persisting a link made at
  runtime (UI or C API) into the host's `processes.json` (or another deployment file); until
  then a runtime link lives until shutdown and `run processes` recreates only the list's.
- [x] **21g. Hakkas terms in files + sister-project compatibility** (00-README Terminology,
  05 §2.1, 03 §5.1): graph files write `{"block","port"}` (connections and graph ports) and
  composite type files `"connections"`; the loaders also accept `"node"`, `"process"` (the
  sister project's `examples/example.json`) and `"edges"`, and ignore an extra `"data"` in a
  connection's `tgt`. Test with the files in `examples/`. Non-wire C identifiers may follow
  the same terms (process/block/connection) where that improves clarity.
  Done: `src/app/graph_files.c` saves `"block"` and reads any one of `block`/`node`/`process`
  (more than one: the entry is skipped as invalid, 05 §2.1); `src/blocktypes/composite_types.c`
  saves `"connections"` (also `component:getsource` and the assembled group) and reads
  `"edges"` when it is alone (both: `"Invalid field: edges"`, 03 §5.1). The wire is unchanged.
  `test_graph_files` loads `examples/example.json` and `empty.json` from the repository
  (`HAKKAS_EXAMPLES_DIR`) and checks their canonical save.
- [x] **22. Environment SPI + bindings + the POSIX socket adapter** (designed together with the
  user: 04 §0, §0.1, §1, §4; 05 §1.1; 00-README open questions 2, 3, 6, 11). Implement: the
  SPI types (`HakkasEnvironment`, the description with modules/metadata and addressable
  ports with `count`, the sink, values) handed to `hakkas_create`; applying bindings files
  (format and error rules of 04 §4) from `processes.json`'s `bindings` members — sensors as
  the bound inputs' one source with the engine-wide threshold, actuators written on every
  propagation of the bound output, one driver per actuator channel, missing channels skipped
  with a warning; the current-values-first rule; dispatching `WORK_IO_EVENT`; the wall clock
  from the SPI (replacing the interim `pal_wall_ms`); the POSIX adapter for the external
  environment program (Unix socket client at `environment.socket`, newline-delimited JSON,
  waiting for the description at startup, last values kept and automatic reconnect,
  identical-description check, actuator re-send). Tests use a fake environment server inside
  the test suite. Not in scope: the Colibri simulator (a separate project, later), the
  frontend/wire representation of the environment (deferred), the Zephyr firmware side.
  Earlier notes:
  `WORK_IO_EVENT` in `runtime_drain`.
  From task 19: startup step 5 is a marked no-op in `engine_start` (`src/engine/engine.c`),
  after `loop_init` (the handoff exists) and the authorizer; the provider would be a platform
  part handed in through `EngineParams` like the start/stop hooks, stopped in `engine_stop`
  before the loop. From task 21e: hosts create the engine through `hakkas_create`
  (`src/hakkas.h`), so the provider also needs a field in `HakkasParams`, copied into
  `EngineParams`. The process list's `bindings` member is parsed and resolved relative to the
  list's directory (`ProcessListEntry.bindings`, `app/process_list.h`) and the POSIX host logs
  `<graph>: bindings <path> ignored: environment bindings are not implemented yet` (`load_list`
  in `platform/posix/host.c`): apply the bindings file there, after the process is loaded and
  before it is started; update 05 §1.2's "Not implemented yet" bullet.
  From task 24: the wall clock is still the interim `pal_wall_ms()` (`platform/pal.h`), read by
  `loop_run_once` (`engine/loop.c`), `engine_start` and the C API's `enter`
  (`engine/hakkas.c`) into `runtime_set_wall_ms`; move it into the environment interface
  (04 §1: the environment provides the wall clock), drop `pal_wall_ms`, and switch the wire
  timestamps (02 §3.3) from uptime to it. Keep the runtime's injected wall clock and its step
  handling (01 §3.4).
  Done: the public SPI `src/hakkas_env.h` (`HakkasEnvironment` with `describe`, `start`,
  `stop`, `write`, `wall_ms` — `NULL` falls back to `pal_wall_ms`, which stays as that
  fallback — and `ctx`; `HakkasEnvDescription`/`HakkasEnvPort`/`HakkasEnvModule`; the opaque
  sink with `hakkas_env_sink_push` for changes from any thread and `hakkas_env_sink_current`
  for the current values within `start`, decided so they are there before bindings apply and
  processes start and cannot overflow the handoff), handed in by `HakkasParams.environment`.
  `src/drivers/`: `env_description.{h,c}` (validation: unique ids across both directions,
  counts 1–1024, types, min ≤ max, module port ids, limits; the JSON form; equality),
  `bindings_file.{h,c}` (the 04 §4 file, unknown members warned), `environment.{h,c}` (startup
  step 5; the sink; per-channel conversion and engine-wide threshold; actuator writes converted
  to the port's type; the wall clock; `environment_bind_all`, all or nothing with the skips).
  `src/graphs/graph_bindings.c`: the binding model as a fourth input source kind
  (`INPUT_SOURCE_ENV`, fan-in refused both ways) and actuator-marked outputs written on every
  push incl. the start push; bindings end with their block or process, a removed sensor binding
  reverts its input (severing), actuators keep their values; `GRAPH_EVENT_BINDING_*`, no wire
  form. Work queue IO events carry (sensor port, channel); `runtime_drain` dispatches them.
  Wire timestamps are the wall clock (`Graph.wall_started`, `GraphEvent.wall_ms`); the loop
  reads the environment's clock (`loop_set_wall_clock`). C API: `hakkas_bindings_apply`,
  `hakkas_binding_add`/`_remove`/`_count`/`_at`, `hakkas_environment`, BINDING events,
  `wall_ms` on events and `wall_started_ms` in the status. Config key `environment.socket`.
  POSIX: `platform/posix/env_link.{h,c}` — the Unix-socket client and its message set
  (hello/write; describe/value/clock), the startup wait for the description and every
  current value (stop request honoured), one link thread with reconnect, the
  identical-description check, actuator re-send, per-channel coalescing (no overflow drops),
  queued log messages logged by a tick hook; the host applies a process list's bindings right
  after each process loads (the "ignored" log path removed). Tests: `test_environment`
  (description, JSON, bindings file, sensor/actuator/fan-in/threshold/stopped-started rules,
  every bindings-file refusal and skip, ending bindings, the wall clock), `test_env_api`
  (startup and shutdown, a sink thread, the environment's wall clock on the wire and the
  fallback, the C API's bindings), `test_env_link` (a fake environment program in the test:
  startup wait, values, writes, clock, invalid messages, disconnect and reconnect with re-send,
  changed description, startup failures), `test_cli` (`run processes` with bindings end to
  end). Specs: 04 §0 (C types, rules), §0.1 (message set, startup, reconnect, overflow
  policy), §1 (wall clock), §4 (file form, applying, ending a binding); 01 §0, §2.2, §3.2,
  §3.2.1, §3.4, §6; 02 §3.3, §6; 03 §4; 05 §1.1, §1.2, §1.4; 00-README questions 2, 3, 11.
  Revised 2026-10-13 (user decision): hakkas no longer waits for sensor values at startup and
  has no timeout for them — only the description is awaited. Processes start from their
  inputs' defaults (the start push drives the actuators from them) and real values propagate
  as they arrive; start-up protection of the plant is the environment's job (on Colibri the
  Zephyr driver, which also reports a value for every channel, dead sensors included).
  `env_link.c` dropped the per-channel wait and its "waiting for the current values" log;
  values read together with the description are still handed over at `start`.
  `hakkas_env_sink_current` stays as an **optional** SPI call for values an environment
  already has at `start` (taken at once, no handoff overflow; useful for the Zephyr
  firmware), nothing requires it. Test: `test_env_link` `test_no_values` (start from
  defaults, later values propagate). Specs: 04 §0 rule 2, C types, §0.1 messages, startup,
  implementation; 05 §1.1, §1.2, §1.4 step 5; README.
- [x] **23. `process/PID`** — implement the built-in PID of 03 §6.1 (revised 2026-10-13: parallel
  `Kp`/`Ki`/`Kd`, windup protection, auto/manual, max D gain, output min/max). The user may
  refine it later with their own PID code.
  Done: `process/PID` in `blocktypes/process.c`, a `TIMER_PERIODIC` + `compute_on_input` type
  with per-instance state (integral term, derivative term, last measurement, last step time),
  registered after `process/Deadband`. Parallel form with the stored integral term, conditional
  integration that lands the output on a limit and never beyond, the max-D-gain filter on the
  measurement by backward Euler (`D_k = (Tf·D_{k−1} + Kd·Δy)/(Tf + dt)`, `Tf = |Kd|/max_dgain`),
  `dt` from engine time, bumpless manual → auto, non-finite inputs hold the output. A periodic
  type's input drives its period through the new `BlockCtx.period_ms` (applied by the runtime
  like `block_set_period`). Tests: `test_pid` (P step, integral per `dt`, closed loop on a
  first-order plant with and without the integral, derivative filtered/unfiltered and no
  setpoint kick, reverse acting, anti-windup at both limits, limits incl. NaN and swapped,
  manual and bumpless transfer, start in manual, stop/restart, `sample_ms` re-arm and idle,
  skipped ticks, NaN inputs), `test_block_types` (descriptor). Specs: 03 §3 table, §6 intro,
  §6.1 (port table, decisions); 01 §2.3 (`BlockCtx.period_ms`), §3.2 (periodic timers).
- [~] **25. Zephyr port** (`src/platform/zephyr/` + Zephyr module) — after phase 3.
  **Done 2026-12-03** (running on Colibri MCU6 + Colibri 8 rev B + Comm Ethernet, W5500; the
  editor logs in, creates processes and connects blocks; no environment yet):
  - The Zephyr module: `zephyr/module.yml`, `zephyr/CMakeLists.txt` (the same
    `HakkasSources.cmake` lists, `hakkas_version.h` generated as on POSIX, the third-party
    headers private to the library) and `zephyr/Kconfig`: `CONFIG_HAKKAS` and the per-build
    sizes `HAKKAS_WS_OUT_BUFFER_SIZE` (16 KiB), `HAKKAS_HTTP_HEAD_MAX` (4 KiB),
    `HAKKAS_WEB_OUT_CAP` (4 KiB), `HAKKAS_QUEUE_CAPACITY` (256), `HAKKAS_OPEN_FILES`,
    `HAKKAS_HANDOFF_CAPACITY`.
  - The Zephyr PAL in `src/platform/zephyr/`: `pal.c` (k_uptime, the realtime clock,
    `sys_csrand_get`), `storage.c` (fs_* with `.tmp` + `fs_sync` + `fs_rename`, a fixed
    table of open files), `socket.c` (zsock_*, non-blocking), `wakeup.c` (a Zephyr eventfd
    polled with the sockets, a spinlock-protected handoff), `log_console.c` (printk sink).
  - `zephyr_host.c/.h`, board-agnostic: the 05 §1.3 defaults and `config_load`, IPv4 from
    the `net.*` keys (DHCPv4 with the lease logged, or a static address), and the engine run
    like `run daemon`. colibri-runtime (`src/hakkas/hakkas-host.c`) calls them on a 16 KiB
    thread of its own.
  - Found on the device: the browser's 6 keep-alive HTTP connections took about 100 KiB of
    heap with the POSIX buffer sizes (now 4 KiB each on the MCU); the reply after login
    (about 29 KiB) did not fit the 16 KiB WebSocket buffer, so bursts are now streamed
    (02 §1.2, decided with the user).
  - Memory on MCU6: flash 570 KiB of 1 MiB with networking; heap (the C library arena) about
    140 KiB. Idle (no process, no client) was 63 KiB, 40 KiB of it the work queue's 1024
    entries; with `HAKKAS_QUEUE_CAPACITY` 256 on Zephyr it is 32 KiB, and a browser session
    (login, the streamed palette) peaks at 86 KiB.
  **Done 2026-12-04:**
  - The `net.*` defaults are per build on Zephyr (Kconfig `HAKKAS_NET_DHCP`, and with it off
    `HAKKAS_NET_ADDRESS`/`_NETMASK`/`_GATEWAY`; 05 §1.1); colibri-runtime sets a fixed bench
    address (192.168.100.250) for development. The file's keys still override them.
  - The Colibri environment on the device (04 §1 "Implemented on the device"): colibri-runtime
    describes the modules from the **module descriptors** in their EEPROMs
    (`colibri-sdk/module-descriptor.md`, decided with the user), made by
    `colibri-drivers/manufacturing.py` from the emulator's `module.json` (whose channels may now
    carry an `event` member, emulator §7.1); sensor values and actuator writes are Colibri events.
    Every channel is offered to hakkas for now (decided with the user). On the bench (FET in slots
    1–2, AIV in 3–4, AQV in 6–7) it describes 7 modules, 4 sensor and 12 actuator channels.
  - Fixed on the device 2026-12-04: after login the editor reconnected without end. The
    streamed login burst filled the whole 16 KiB buffer, and the `environment:describe` reply
    (about 5 KB) that came meanwhile closed the connection. The stream now leaves the reserve free,
    and `describe` waits for the drain when it does not fit (02 §1.2, §3.7). Frontend: logging out
    while reconnecting left the login form "Logging in..." and disabled (an e2e test covers it).
  - Fixed on the device 2026-12-04: the editor showed no environment. Building the description's
    cJSON tree (some 30-45 KB for a Colibri 8) ran out of heap while a browser logged in, and the
    message went out without its payload. The `environment:description` message is now made once,
    at startup (the description does not change), and a failed build is no longer sent empty.
  - Frontend 2026-12-04 (requested by the user): with *Watch all connections*, a bound process
    port's line shows its channel's value, from `environment:watch` shared with the device window
    (06 §4.7); an e2e test covers it.
  **Still open**: colibri-io (one owner of the slot I/O, the Lua/Hakkas split);
  `environment.pictures`; mDNS/DNS-SD and IPv4 link-local (04 §6); SNTP for the wall clock;
  TLS; a frontend upload path other than MCUmgr. The shell commands of
  05 §1.3 are not planned: users are provisioned with the POSIX `hakkas user` commands and
  an MCUmgr upload (decided 2026-12-03).
  Original scope: set a
  smaller `WS_OUT_BUFFER_SIZE` (e.g. 16 KiB) for the WebSocket connections' outgoing buffers (02 §0,
  "Outgoing buffer": 64 KiB × `max_connections` is too much SRAM).
  Decided with the user 2026-12-03:
  - The host is **colibri-runtime** (the integration project); no separate Zephyr host app and
    no `native_sim` build (customers test with the POSIX build and the Colibri emulator).
  - `WS_OUT_CAP` is renamed **`WS_OUT_BUFFER_SIZE`** (done) and becomes a build setting (default
    64 KiB; Kconfig `HAKKAS_WS_OUT_BUFFER_SIZE` on Zephyr, 16 KiB on the MCU). The connection
    limit stays `max_connections` in the configuration file.
  - Users on the device: no default credentials. The users file is made on a PC with the POSIX
    `hakkas user add|passwd|del` (salted SCRAM keys, no passwords) and uploaded with MCUmgr to
    `/carrier/config/users.json`; the frontend goes to `/mcu/web` (gzipped assets) the same
    way. No new file format and no device-side user command.
  From task 19: the boot builds a `Config` from `/carrier/config/hakkas.json`; the LittleFS
  volumes `/mcu` and `/carrier` (two W25Q128s; the file locations of open question 14,
  05 §1.3) are mounted and `pal_init` done before the configuration is read, and networking (which needs the
  `net.*` keys) comes up after it — e.g. in the `platform_start` hook (05 §1.4). From task
  21e: the Zephyr application is the host and uses the local C API (`src/hakkas.h`, 02 §6):
  `hakkas_create(&cfg, &params, &h)`, then its processes — by default like `run daemon`
  (05 §1.3): `hakkas_process_load_saved` with a callback that starts each process whose
  `started` flag is set (`platform/posix/host.c` `on_saved` does the same) — or a process list
  (`app/process_list.h` is portable), then `hakkas_run`, `hakkas_destroy`. The engine itself
  loads no process.

## Phase 5 — Frontend (06)

The browser editor, feature by feature. Rules for every task: a user action only sends a
command and the view changes only from the engine's events (02 §1.1, 06 §3); a refusal shows
the engine's `network:error` and changes nothing; every task adds unit tests where there is
logic and end-to-end tests (06 §6) for what the user does, and records its decisions in 06.
**The wire protocol is not changed without asking** (00-README "Protocol compatibility
policy"): a task that needs an addition stops at the decision below, one addition at a time.

Decisions (made with the user 2026-10-14; recorded in 06 §7, 02 §2.3.1 and §3.3, 03 §3):
- **D1. Saving**: a Save button and an "unsaved" mark; a discreet notice on success, a prominent
  error on failure. Protocol addition: `network:status` gains `unsaved` (02 §3.3) → tasks 45, 32.
- **D2. Starting at boot** is the saved `started` state, which the graph file already holds
  (05 §2.1): start/stop makes a process unsaved, saving stores it. The process list keeps
  showing only loaded processes. No protocol change → task 32 (task 33 merged into it).
- **D3. A process's description** stays read-only for now.
- **D4. Composite types** are view-only for now; editing a type's inside is wanted later and
  needs its own design → task 36.
- **D5.** The bitwise `math/And2`, `Or2`, `Xor`, `And4`, `Or4` are removed; the comparisons
  become `compare/*`, the old names load as aliases → task 47 (task 44 merged into it).
- **D6. Fewer logins**: a reload resumes the session with a resume key, never sent on the wire;
  kept in `localStorage`. Protocol addition (02 §2.3.1) → tasks 46, 39.

### 5.0 Engine prerequisites (C, with their tests and the spec)

- [x] **45. Unsaved state** (02 §3.3 "Unsaved state"): a per-process flag kept by the Graphs
  registry (`graphs/graphs.h`): structural changes since the last load or save, or a started
  state that differs from the file's flag (compared, so a process loaded saved-running and
  started by the host is saved); `network:status` carries it as its last member, broadcast
  whenever it changes and after every save and load; the C API's status event and
  `HakkasProcessStatus` carry it (02 §6). Tests: every kind of change, start/stop round trips,
  load, save, a failed save, a new process, and a restart that keeps a running process saved.
  Also fixed: `test_cli`'s `run process` step used the default port 8080 and failed whenever
  another engine was running there.
- [x] **46. Resuming a session** (02 §2.3.1): the resume table in the authorizer (bounded, LRU,
  checked against the users file at the challenge), the `resume` member of the login reply, the
  `resume` variants of `environment:challenge`/`login`, rotation, expiry with the chain's idle
  timeout and lifetime, revocation at logout, failures counted for the rate limits; logging
  never shows an id or key (02 §2.5 item 8). Then the frontend: keep `{user, id, ResumeKey}` in
  `localStorage`, resume on load before showing the login, forget it at logout or when a resume
  fails. Unit tests (the derivation against an independent implementation, 06 §6), protocol
  tests, and an end-to-end test that a reload stays logged in.
  Decisions made while implementing it are in 02 §2.3.1 (the chain keeps one key; a failed
  resume does not end the entry) and 06 §2 (a failed resume shows the login form without an
  error). The theme end-to-end test now logs out before its reload, which would resume.
- [x] **47. Block types** (03 §3): remove `math/And2`, `Or2`, `Xor`, `And4`, `Or4`; rename the
  comparisons to `compare/*` with the `math/*` names accepted as aliases by the graph and type
  file loaders (a save writes the new name); update 03's table, `describe`, the tests, and the
  palette's end-to-end expectations.
  Done as `src/blocktypes/compare.c` and `block_types_alias`, used by the graph file and type
  file loaders only (so `describe topology` prints the new names; `describe type` and commands
  take the current names). A graph file's bitwise block becomes a placeholder; a composite type
  using one does not load.

### 5a. Working with blocks

- [x] **26. Selection** (06 §4): select one block by click, more with Ctrl/Shift-click or the
  marquee (Rete's selector is already set up), clear with Escape or a click on the canvas,
  select all with Ctrl+A. Delete/Backspace removes the selection (`removenode` per block,
  connections go with them). Moving a selection moves every selected block: the editor blocks
  local moves and sends one `changenode` per pointer movement for the dragged block, so the
  other selected blocks probably stay put (to be checked first) — send each selected block's
  new position (throttled to one
  command per animation frame and per block, the final positions on release; 06 §7). The
  selection is local view state (not engine state); blocks removed by an event leave it.
  Checked first: the other selected blocks did move, but locally — Rete's `selectableNodes`
  moved them when the dragged block's event came back, without commands. It is replaced by
  `floweditor/selection/` (`blocks.ts`, unit tested; `editor.ts`, the wiring), 06 §4.0. The
  marquee is a Shift/Ctrl-drag on the canvas (a plain drag pans; changed by task 66) and adds
  to the selection; Ctrl/Shift-click on a selected block unselects it.
- [x] **27. Inspector panel**: a panel beside the editor for the selected block — its id, its
  type and the type's description, and every port with its type and description (from
  `component:component`); with several blocks selected, their count and the common actions.
  The base for tasks 28, 29 and 34.
  Done as `Inspector.vue` beside the editor (06 §4.2), from `inspector.ts` (unit tested) and the
  selection published as `vueModel.selectedBlocks`. Inputs first, then outputs, with each
  port's default; the common action for now is Delete.
- [x] **28. Renaming blocks**: in the inspector, with F2 and from the context menu;
  `graph:renamenode`, the new name shown when its event arrives; `"Node exists"`/`"Invalid id"`
  refusals shown at the field. Blocks added from the palette keep their `<Type>_<n>` names.
  Done in the inspector's name field (06 §4.2): Enter or leaving the field sends; the menu item
  is added to Rete's classic menu for now (task 30 replaces it). A refusal is matched to the
  pending rename by its message (`renaming.ts`), since `network:error` names no command; refusals
  go through `errorClaims` in the model before the error bar.
- [x] **29. Fixed values on inputs** (initials, 02 §3.4): in the inspector, each input shows
  whether it has a connection, a fixed value or its default; a fixed value is set with an
  editor fitting the port's type (a number field, a true/false switch, a text field) →
  `graph:addinitial`, cleared → `graph:removeinitial`. An input with a connection cannot take
  one (the engine refuses: no fan-in) — shown as such. Also from the context menu on an input.
  Done in the inspector (06 §4.2, `InputValue.vue`, `initials.ts`). Numbers are checked in the
  browser (the engine would read other text as 0). The context menu on an input moves to task
  30 (Rete's classic menu does not know which input was clicked). The engine sends no port
  `default` in `component:component`; decided with the user afterwards (2026-10-14): there are
  no per-port defaults, an absent value rests at 0/false/"" (03 §1), so the inspector shows
  that; `timing/Interval` and `process/PID` were changed to rest at those values.
  Then, at the user's request, fixed values drawn as value nodes (06 §4.3, `values.ts`,
  `ValueNodeView.vue`, `ValueDraft.vue`): a line dropped from a free input asks for a value; a
  double-click changes it; pulling the line off clears it. Placed beside the input, with no
  protocol change (the user's choice over upstream's `metadata` on `addinitial`).
- [x] **30. Context menus** (themed, 06 §4.1): replace the classic preset's menu by our own
  component. On the canvas: add block (with search, placed where the menu was opened), paste,
  zoom to fit, auto-layout (sends a `changenode` per moved block). On a block: rename, set
  inputs, watch values, duplicate, copy, delete, "create composite" with a selection. On a
  connection: watch value, delete. On a port: expose as process port (task 35). Keyboard
  accessible, closes on Escape.
  Done as `ContextMenu.vue` and `menus.ts` (06 §4.4), with the input and value-node items of task
  29 (06 §4.3) and "Edit inputs" for "set inputs". Watch values, duplicate, copy, paste, create
  composite and expose as process port join the menus with tasks 34–37. Also: a right-click no
  longer inserts a reroute pin (only main-button presses reach the reroute plugin), and the
  classic context menu plugin is unused (removed with the 3D template in task 43).
- [x] **31. Palette and sockets**: a search field over the block types; drag a type onto the
  canvas to add it at the drop point (today it lands at 100,100); tooltips with the type's
  description and ports; sockets colored by port type (number, bool, string) with a legend in
  the themes (new `--hk-*` variables in all three).
  Done (06 §4.5, `palette.ts`, `SocketView.vue`): one Rete socket per port type; a click now adds
  in the middle of the view; the search matches as the menu's Add block… does.

### 5b. Processes

- [x] **32. Process management** (02 §3.2–§3.4): rename (`graph:rename`, in place in the list),
  start/stop (`network:start`/`stop`, the running mark from the events; a start or stop makes
  the process unsaved, and saving stores whether it starts at boot, D2), save (a Save button
  and an "unsaved" mark from `network:status`'s `unsaved`, after task 45; a discreet notice on
  success, a prominent error on failure, D1), delete (`runtime:delete_graph`, with a confirmation
  naming the process), create (existing "New...": open the new process when its
  `runtime:new_graph` arrives from this client's request). The description shown, read-only
  (D3). Uptime from `network:status`.
  Done (06 §4.6, `Processes.vue`, `ProcessItem.vue`, `processes.ts`). No protocol change: start,
  stop and rename are followed by `network:getstatus`, since their own events reach only the
  process's subscribers. The e2e fixture gained `dataDir` and `allowedErrors` (a failed save).
- [x] **33. Startup activation** — merged into task 32 (D2: the saved `started` state).
- [x] **34. Live values** (`network:edges`/`network:data`, 02 §4.2): watch a connection (context
  menu, inspector, or a "watch all" toggle for the open process) and show its value as a label
  on the connection; watch a block's inputs, including unconnected ones with a fixed value.
  The client keeps the set of watches and sends it whole (a request replaces the previous set);
  the set is cleared when another process is opened and resent after a reconnect. Values as
  the engine sends them (strings), formatted by the port's type; a stale mark when the
  connection is lost.
  Done (06 §4.7, `watches.ts`, `floweditor/live.ts`, `ConnectionView.vue`, which now draws
  connections and value lines alike). The stale mark is set on a lost connection but is seen
  only once task 39 keeps the view while reconnecting.
- [x] **35. Process ports** (`graph:addinport`/`addoutport`/`remove…`/`rename…`, 02 §3.4): a
  process's inputs and outputs, through which processes are linked (01 §2.2): expose a block's
  input or output as a process port (context menu on the port, a name dialog), draw them as
  markers at the canvas edge connected to their block port, rename and remove them. The links
  themselves have no wire messages yet (00-README open question 13), so they are not shown.
  Done (06 §4.8, `ports.ts`, `port-layout.ts`, `PortNodeView.vue`). The client's port event
  types named the broadcast's `name` `public`; fixed.
- [x] **36. Composite types** (02 §3.4.2, 03 §5; "save as component", open question 4): create
  one from the selection (name, description, icon) → `graph:addgroup`; the palette lists
  composites in their category with a mark; change description/icon (`changegroup`), rename
  and remove (`renamegroup`/`removegroup`; refused while in use — shown); view the inside of a
  type read-only, drawn from `component:getsource`. Editing a type's inside is later (D4). Replacing the selection by
  an instance of the new type is a separate, later option (open question 4, "collapse").
  Done, revised with the user (2026-10-14): a type is defined as a **component graph**
  (upstream's `"main": false`; 02 §3.4.3) — engine: `graph:clear`, persist into the type,
  delete, one built per type file at startup, the group commands kept in step; frontend (06
  §4.9): *Create composite type…* with a port mapping dialog (crossing connections ticked,
  any block port can be ticked and named), opening a type from the palette, Save type, Delete
  type. Not yet: renaming a type or changing its description from the frontend; a type file's
  explicit port descriptions are not kept when the type is saved from its graph.
- [x] **37. Copy, paste, duplicate**: the selection with its inner connections and fixed values
  as a clipboard (in the page; also to the system clipboard as JSON), pasted into the same or
  another process as `addnode` + `addinitial` + `addedge` commands, with new names where
  taken and an offset position; each part appears as its event arrives.
  Done (06 §4.10, `clipboard.ts`, `floweditor/copypaste.ts`): Ctrl+C/V through the browser's
  copy/paste events (the system clipboard also on plain http), Ctrl+D and the menus' Copy,
  Duplicate and Paste here; the pasted blocks are selected as they arrive.

### 5c. The application

- [x] **38. Roles** (02 §2.4): from the login's capabilities — a viewer gets a read-only editor
  (no palette, menus without edit actions, no dragging), an operator also start/stop; the
  engine's refusals stay the guard, the UI only stops offering what would be refused.
  Done (06 §4.11, `roles.ts`). Also fixed: an input's pending value command was dropped when
  a connection reached the input meanwhile, and leaving the field sent it again. The two
  browser tests that provoked refusals as a viewer now use an editor (a clip of an unknown
  type; a command held back while another client connects the input).
- [x] **39. Connection resilience**: reconnect after a lost connection with back-off, resuming
  the session (task 46) rather than asking for the password, then reopen the process that was open and resend the watches (task 34).
  Dragging throttle for slow links if task 26 has not covered it.
  Done (06 §2): the editor stays read-only with stale values while it reconnects (1–30 s
  back-off), resuming the session; it is then rebuilt and reopens the process with its watches.
  The dragging throttle was task 26's. The e2e fixture gained `restart()` (same ports).
- [x] **40. Addresses**: the open process in the URL (`/process/<id>`; the web server's SPA
  fallback serves it, 05 §3), so a process can be bookmarked and the browser's back button
  works; after login the URL's process opens.
  Done (06 §2.1, `src/address.ts`) as `/?process=<id>` and `/?type=<name>`: in the query,
  since the web server takes a path's `%2F` and `.` as a file's and graph ids may hold both.
- [x] **41. Messages**: the log mirror (`network:output`/`network:error` from `log.mirror`,
  05 §4) in a collapsible panel; errors with their process named; the user name and role in
  the top bar; the runtime's label and version (`runtime:runtime`) in an "about" view.
  Done (06 §4.12, `messages.ts`, `MessagesPanel.vue`, `AboutDialog.vue`); the login event now
  carries the user name.
- [x] **42. Undo/redo** — later: the client's own commands, undone by their inverse commands
  (`removenode` for `addnode`, …) sent to the engine like any other, so other users see them
  too; an undo whose state was changed by someone else meanwhile is refused or skipped.
  Done (06 §4.13, `undo.ts`, `floweditor/history.ts`; decided with the user: sessionStorage,
  500 steps per process, a step changed by someone else skipped with a message). Ctrl+Z,
  Ctrl+Shift+Z / Ctrl+Y; steps checked before being undone or redone.
- [x] **43. A smaller bundle** (06 §5): drop the unused 3D editor template (three.js) and the
  icon fonts nothing uses, build `.gz` assets only for the device, and record the size
  against the flash budget.
  Done (06 §5): the templates, three.js, the unused Rete plugins, the icon fonts and Sass gone;
  elkjs loaded only for Arrange blocks; `npm run build:device` writes `dist-device`, gzip
  only, 518 KiB (about 3 % of the 16 MB flash). The whole browser suite passes against it.
- [x] **44. Block categories** — merged into task 47 (D5); the palette's sections follow the
  type names.

### 5d. Waiting for other decisions

- **Links between processes in the UI**: became plan task 79 (Phase 12, 2026-10-27).
- **Environment ports and bindings in the UI**: shown and bound since tasks 62–63 (06 §4.14);
  still open: letting users hide and organize environment ports (03 §4).
- **Connection routes**: Rete's reroute pins kept in the connection's metadata (`changeedge`,
  `route`), so a hand-routed wire survives a reload and is shared with other users.

## Phase 6 — More block types (03 §3.2–§3.9, §7.1)

Decided with the user 2026-10-15 and specified first; each type is one commit, in the order of
the 03 §3 table, in `src/blocktypes/process_more.c` (registered after `process/PID`), with its
behavior tested in `tests/test_process_more.c`.

- [x] **48. `process/Curve`** (03 §3.2): seven points, the non-rising ones skipped, linear
  interpolation, `min`/`max` outside the end points.
- [x] **49. `process/AutoMan`** (03 §3.3).
- [x] **50. `process/Alarm`** (03 §7.1): the transition table, `disable` over `block`, leaving
  them and `START` through `Normal`; `category` and `class` are for alarm views (none yet).
- [x] **51. `process/Delay`** (03 §3.4; `timing/Delay` since task 87).
- [x] **52. `process/Trigger`** (03 §3.5).
- [x] **53. `process/Limit`** (03 §3.6).
- [x] **54. `process/Hysteresis`** (03 §3.7).
- [x] **55. `process/Exponential` and `process/Logarithmic`** (03 §3.8).
- [x] **56. `process/Integrator`** (03 §3.9): exact for a piecewise constant input, so
  `sample_ms` only sets how often the output moves.

## Phase 7 — Requested 2026-10-15 (not started)

- [x] **57. Cut, copy and paste of a block selection across browsers** (06 §4.10; done
  2026-10-26: Cut with Ctrl+X and the block menu, one undo step; the clipboard suite passes in
  Chromium and Firefox, `HAKKAS_ALL_BROWSERS=1`; Safari/WebKit not tested, decided with the
  user: Chromium and Firefox are enough). Copy and
  paste already go through the system clipboard (`text/plain` plus
  `application/x-hakkas-blocks`, `frontend/src/components/floweditor/copypaste.ts`), but only
  Chromium is tested. To do: **Cut** (Ctrl+X / ⌘X and a menu item: copy, then delete the
  selection as one undo step, 06 §4.13), and copy/paste verified between different browsers
  (Chromium, Firefox, Safari/WebKit; e.g. Playwright's `firefox` and `webkit` projects for the
  clipboard suite), fixing what differs.
- [x] **58. Uploading a block type library over HTTP, not the WebSocket**: *Done 2026-10-26,
  decided with the user otherwise: over the WebSocket, as upstream's `component:source` command
  (capability `component:setsource`, editors), no HTTP upload and so no web-server login; in the
  process list's *Upload…*, which now takes several files, type files among them; a different
  type already on the device is kept (02 §3.5, 06 §4.16).* The original plan: one or more composite
  type files (03 §5.1, e.g. `library/schedules/`, today installed by copying them into
  `<datadir>/types/`, 05 §2.3) sent as an ordinary file upload to the web server, then
  registered as if loaded at startup, so every client gets `component:component`. The web
  server is already portable core (`src/engine/web_server.c`, on the engine loop and PAL
  sockets, 05 §3), so it runs unchanged on Zephyr and stays out of `src/platform/`. To decide
  first:
  - **Authentication**: the web server has none (05 §3) and the WebSocket session is not
    visible to it; e.g. a short-lived upload token issued over the authenticated WebSocket
    (which is a protocol addition, so the user decides), or the session's resume key. Only
    roles that may create types (02 §2.4) may upload.
  - **Request shape**: `POST`/`PUT` of one type file or `multipart/form-data` with several;
    a size limit per file and per request (MCU RAM); streaming into storage rather than
    buffering.
  - **Results**: each file validated exactly like a type file at startup (03 §5.1) with
    per-file refusals (`Component exists`, malformed), what happens to an existing type
    (refuse or replace, and `"Component in use"`), and how the reply reaches the uploader.
  - **Frontend**: where the upload lives (the palette, or the type's family) and how its
    result is shown (06).
  - **Zephyr**: whether the web server must share its port or listener with other Zephyr
    services (today it has its own port, the WebSocket `port + 1`, 02 §0); only that would
    affect the WebSocket side.

## Phase 8 — The environment on the wire, and the Colibri emulator (requested 2026-10-23/24, not started)

Designed with the user 2026-10-23/24: `emulators/colibri/specifications/00-README.md` (a separate
project), 02 §3.1/§3.7, 04 §1/§4, 06 §7.

- [x] **59. Login commands to the `auth` group** (02 §3.1): `environment:challenge`/`login`/
  `logout` become `auth:…` in the engine, the frontend (incl. the console redaction, 06 §2) and
  the tests; `environment` then answers the generic error until §3.7's messages exist.
  *Done*: `auth_commands` and an empty, gated `environment` table in `src/protocol/auth.c`
  (so an `environment` command is `"Not authenticated"` before login, the generic error
  after, 02 §3.7); the frontend's `environment.ts` became `auth.ts` (`AuthProtocol`,
  `conn.proto.auth`); the console redaction (`loggable`) has a unit test.
- [x] **60. Bindings warn and skip** (04 §4): a bindings file's `environment` mismatch is a
  warning; each inapplicable entry is skipped with a warning and the rest applied; a malformed
  file is not applied, with a warning; startup is never refused by bindings.
  *Done*: `environment_bind_all` makes each entry in file order as `environment_bind` does
  (so the file's own conflicts are checked against what it already made) and skips a refused
  one with `<file>: bindings[<i>]: <message>: skipped`; `hakkas_bindings_apply` warns about a
  mismatched `environment` and applies the file; the POSIX host logs a file that cannot be
  read, is malformed or has no environment as `run processes: <file>: <message>: not applied`
  and starts the process without it. Decided while implementing: running out of memory part
  way still refuses startup, as it does for a process that cannot load (04 §4, 05 §1.2).
- [x] **61. The carrier board in the environment description** (04 §1): `HakkasEnvDescription`,
  the link's `describe`, validation and the identical-description check gain the carrier
  (slots, built-in modules, power, communication slots with per-type parameters). Emulator
  spec §10 questions 9–11 were decided 2026-10-24, so nothing blocks it.
  *Done*: `HakkasEnvCarrier` (with `HakkasEnvPower`, `HakkasEnvComm` and the parameter groups
  `HakkasEnvIp`, `HakkasEnvRs485`, `HakkasEnvLoRaWan`) in `src/hakkas_env.h`; a module's
  `slot` is a number and it has `builtin`. Decided with the user 2026-10-25: I/O slots
  numbered from 0, 1–31 in all with the built-in ones; communication slots 1–4; the slots'
  structure is validated (built-in modules agree with the carrier's list), view-only values
  are not; the identical-description check leaves the communication parameters out (a DHCP
  lease). Nothing on the FBP wire yet (task 62).
- [x] **62. The `environment` wire group** (02 §3.7): the description, bindings, deployment —
  each message put to the user first.
  *Done* (the messages approved together, 2026-10-25): `environment:describe` →
  `description`, `getbindings` → `bindings`, `bind`/`unbind` with their events. Decided with the
  user on the way: `run process`, `run processes` (the process list) and `run daemon` removed —
  `run` is what `run daemon` was; a process's bindings are saved with it in
  `<datadir>/bindings/<id>.json` and the links in `<datadir>/links.json` (05 §1.2, §2.3), both
  applied by `hakkas_process_load_saved`; a binding change makes the process unsaved.
- [x] **63. Frontend: binding page, deployment with a mapping dialog** (06 §4.14).
  *Done*: the Environment panel (carrier, modules, channels and what each is bound to),
  *Bind to environment…* / *Unbind* in a port's menu, binding markers like process ports,
  loading a bindings file (applied at once when it fits, else the mapping dialog; it replaces
  the process's bindings), saving one, undo. Decided: *deploying* means, for now, applying a
  bindings file to an open process on the connected engine — **revisit with task 64**.
- [x] **64. Upload/download of processes, backup and restore** (06 §4.16).
  *Done* (decided with the user 2026-10-26: no protocol change, the existing messages over a
  second connection of the session; a process of the same id is replaced after asking; the
  composite types a process uses go with it, a different one on the device is kept with a
  warning; a backup is the processes, their bindings and the composite types, restored by adding
  or replacing; an uploaded process stays stopped and is saved). One file form, `hakkas/processes`,
  for a process and a backup; *Download* per process, *Back up* and *Upload…* in the process list;
  the bindings checked against the uploaded process, mapped with task 63's dialog when they do
  not fit — this is deploying. Not in the file: links between processes (no message carries them
  yet, open question 13), users, the configuration.
- [x] **68. Human-readable names in the environment description** (04 §1, decided with the user
  2026-10-25): an optional `name` (e.g. "Colibri Pt1000" for the type `colibri_pt1000`, from the
  module's EEPROM, or the emulator's module descriptor) for the carrier, each module and each
  communication slot: `HakkasEnvCarrier`/`HakkasEnvModule`/`HakkasEnvComm`, the JSON form and
  validation, the identical-description check, `environment:describe` (an addition to the
  `environment` group, which is not upstream FBP), and the Environment panel (06 §4.14) showing the
  name, else the type. Needed before the emulator's task E6.
  *Done* 2026-10-25: `name` in `HakkasEnvCarrier`, `HakkasEnvModule` and `HakkasEnvComm`, read,
  written and freed with the JSON form, at most `HAKKAS_ENV_TEXT_MAX` bytes (a carrier's and a
  communication slot's checked too, unlike their other view-only values), compared by
  `env_description_equal`; the tests use the new type strings (`colibri_8`, `colibri_ethernet`,
  `carrier`, `colibri_aiv`). The panel shows the name, else the type, with the type as the
  tooltip when a name is shown (06 §4.14); the browser test checks both.
- [x] **70. Bindings name process ports** (decided with the user 2026-10-25; 04 §4, 02 §3.7,
  06 §4.14): a binding connects a process's **inport** (to a sensor) or **outport** (to an
  actuator) to an environment channel, never a block port, so a process shows by its ports what
  it needs from outside (the environment or other processes). Decided: the environment port
  decides the direction (an inport and an outport may share a name); renaming a bound process
  port keeps its bindings (unlike a link); a bound inport counts as its input's one source (no
  link besides), a bound outport may also feed links; bindings files of the old form (`block`)
  are malformed and not applied; `examples/bindings-emulator.json` rewritten. Engine: the model
  (`graph_bindings.c`, ports' removal and renaming), the bindings file, the C API
  (`hakkas_binding_add(h, process, port, env, index)`), `environment:bind`/`unbind`/`bindings`
  without `block`. Frontend: *Bind to environment…* and *Unbind* on the process port markers;
  on a block port a shortcut that exposes it as a process port (a name asked, prefilled with the
  block port's) and binds that, one undo step, the port removed again if the bind is refused;
  the marker shows its binding; the Environment panel and the mapping dialog name process ports.
  Before the emulator's task E13.
  *Done* 2026-10-25: the engine's bindings name a process port (`EnvBinding.name`, resolved to
  the block port behind it; removed with the port, before its event, the input reverting; renamed
  with it, no event); `bindings[<i>]: block: block ports are not bound; bind a process port` for
  the old form; the C API, `environment:*` and the saved files without `block`; the C tests on
  process ports (rename and removal of a bound port, a shared name in both directions, a bound
  outport feeding a link). Frontend: no more binding markers — a process port's marker shows its
  channels (`⇄ slot1-ai[2]`, `+n` for more actuators), its line dashed; menus with one *Unbind*
  per channel; the bind dialog with the expose-first shortcut (`history.cancelGroup` when it comes
  to nothing); undo of a removed port brings its bindings back; unit and browser tests rewritten
  (a refused binding taking back its port, a renamed port keeping its binding, the old file form
  refused). The emulator's hakkas test binds process ports. The browser test *values, renames and
  pastes are undone* was already flaky before this task (2 of 6 runs without it).
- [x] **73. The MCU module in the environment description** (04 §1, decided with the user
  2026-10-26). The carrier's optional `mcu` — type, name, vendor, revision, serial,
  documentation, view only, no ports; on Colibri 8 `colibri_mcu2` (STM32H562RG), `colibri_mcu6`
  (STM32H735RG) or `colibri_mcu7` (RP2350). Its name at most 1024 bytes; static, so compared by
  the identical-description check. An addition to `environment:describe`, hakkas' own group.
  **Done 2026-10-26**: `HakkasEnvMcu` and `HakkasEnvCarrier.mcu` (`src/hakkas_env.h`), parsed,
  validated, compared and written by `src/drivers/env_description.c`; the frontend's Environment
  panel shows it (*MCU: Colibri MCU6*, 06 §4.14). The Colibri emulator names it from `--mcu`
  (default `colibri_mcu6`), its carriers listing the MCU types they take, the types being
  descriptors of their own (emulator spec §3.1, §5.4).
- [ ] **65. The Colibri emulator** (`emulators/colibri/`): its own plan,
  `emulators/colibri/docs/plan.md` (tasks E0–E16, with the questions still to decide).

## Phase 9 — Editor requests (requested 2026-10-24, done 2026-10-25)

- [x] **66. Left-drag selects, right-drag pans** (06 §4, "The marquee"). Today a plain drag on
  the empty canvas pans and a Shift- or Ctrl-drag draws the marquee. Wanted: a **left** drag on
  the empty canvas draws the marquee (the selection tool), a **right** drag pans, and a right
  click without a drag still opens the context menu (§4.4) — so the menu opens on the button's
  release, and only when the pointer has not moved beyond a small threshold. If possible
  (Rete's area plugin drives panning). Decided 2026-10-24: a **Shift**-left-drag adds to the
  selection; a plain left drag replaces it; on a trackpad a **two-finger scroll pans**. Rete
  zooms on the wheel today, and a trackpad's two-finger scroll arrives as the same wheel
  event, so zooming moves to the pinch (a wheel event with `ctrlKey`) and Ctrl+wheel; whether
  a mouse's plain wheel then pans or still zooms is to decide when starting. **Done 2026-10-25**:
  decided that the plain wheel pans (Shift+wheel sideways), no device guessing; a right drag
  pans from anywhere in the editor, also over a block or a socket; a `contextmenu` the browser
  sends on the press is held back until the release (`selection/navigation.ts`).
- [x] **67. *Create composite type…* in the canvas's context menu** (06 §4.4, §4.9). Today it is
  only in a block's menu (from the selection when the block is in it, else the block alone).
  Wanted also on a right-click on the empty canvas, from the current selection; **left out of
  the menu when nothing is selected** (decided 2026-10-24). **Done 2026-10-25.**

## Phase 10 — Later (requested 2026-10-25, not started)

- [x] **69. User labels for environment channels** (requested 2026-10-25, *done 2026-12-25*): let the user give each
  input and output channel of a slot a name of their own (e.g. *Boiler temperature* for
  `slot1-ai[2]`), **for display only**: no behaviour depends on it; bindings, ports and channels
  keep their ids. The slot's own information (type, name, vendor, serial, …; 04 §1) stays
  immutable: it comes from the device. Shown in the Environment panel, the bind dialog and the
  binding markers beside the channel label. Decided with
  the user 2026-12-25: the names are kept on the controller (`channel_names.json`), not with a
  process; they stay with the place, since what is named is the connected unit, which stays
  where it is when an I/O module is moved; and the wire gets `environment:setname` and the
  ports' `names` in `environment:description` (02 §3.7, 04 §1, 05 §2.3, 06 §4.14). A backup contains
  the names, but not the values blocks keep (06 §4.16).

## Phase 11 — The device view (requested 2026-10-25/26, not started)

The picture of the device and the state of its channels belong in hakkas' UI, not the emulator's:
they look the same whether hakkas runs against the emulator or a real Colibri (decided with the
user 2026-10-25). The emulator keeps choosing the hardware, the field-side controls and its
counters. Decided so far (2026-10-25/26): pictures come from an **https URL** in the description
(only https), with the **device's own copy** (from the module's EEPROM, the carrier's flash) as
the fallback for networks without internet; pictures are **WebP**; the frontend **caches** them
in browser storage (IndexedDB), keyed by its link (changed from type and revision in task 75); documentation opens in a **new
tab**, from the existing `documentation` links; I/O module renders are turned 90° clockwise to
match the carrier's orientation (connector down). Each wire or description change below is put
to the user first, one at a time.

- [x] **75. Pictures in the description** (done 2026-10-26; 04 §1 "Pictures"): a `picture`
  link for the carrier, each module, communication module and MCU module; a module's channel
  `positions` and the carrier's slot `places`, in fractions of the picture; view only, at most
  1024 positions; compared by the identical-description check. Caching a vendor's picture needs
  its host to send `Access-Control-Allow-Origin`: a requirement on vendors (CurrentMakers can
  host for one who cannot); CurrentMakers' server does not send it yet (checked 2026-10-26).
  Changed the same day: a picture is `{url, rotation?, crop?}`, so the vendor's published
  render is used as it is. The emulator's descriptors have `render`, `positions` and `places`,
  from CurrentMakers' products.json (its plan, E15). The frontend has the types only; drawing
  is task 78.
- [x] **76. Every channel's live value for the frontend** (done 2026-10-26; 02 §3.7):
  `environment:watch`/`unwatch` and `environment:values` — every channel with a value, then
  each change; an actuator's value is the last one written (none: not driven); lossy with a
  catch-up pass under back-pressure; capability `network:data`. The frontend's protocol module
  has the requests and the listener; the window that uses them is task 78.
- [x] **77. The device's own copy of a picture** (done 2026-10-26; 04 §1 "Pictures", 05 §1.1,
  §3): a picture's `copy`, a file name served without login at
  `/environment/pictures/<copy>` from `environment.pictures` (Zephyr: `/carrier/pictures`,
  filled by the firmware from the EEPROMs at boot). HTTP, not an `environment` message: a
  picture does not fit an MCU's WebSocket buffer. The emulator's `--pictures <dir>` publishes
  its WebP copies (one per type with a render) there.
- [x] **78. The device window** (done 2026-10-26; 06 §4.15): the Environment panel's *Device*
  button; a floating window that pops out into a browser window of its own; the carrier's
  picture with the modules', communication and MCU modules' in their places, every channel's
  live value as a badge (or listed when it has no position), Help links to the documentation.
  Pictures from the cache, the vendor's https url, then the device's copy. The Colibri 8's
  render is now cropped to its board (places measured again). The Colibri emulator's E14
  shrinks to what the emulator still needs (its own plan).

## Phase 12 — Links between processes in the UI (requested 2026-10-27, being designed)

- [x] **79. The process map** (requested 2026-10-27; 00-README open question 13; *done 2026-10-27*: the engine's `link` group, the map in `src/components/map/`, links in backups and uploads, the manual's Chapter 11): a view of
  the links between processes, opened by a button next to *New…* in the process list, in Rete,
  each node a process and each connection a link; double-clicking a process opens it.
  **Decided with the user 2026-10-27** (all recommendations accepted):
  - **Wire messages**: a new group `link` (02 §3.8): `list`, `add`, `remove`
    `{"src":{"graph","port"},"tgt":{"graph","port"}}`; the events are system-wide; read for
    `list`, `protocol:graph` for the others. Added after the first proposal (the user's choice
    of two options): `link:list` also carries every process's inport and outport names, and the
    process port events become system-wide, so the map runs on the editor's own connection.
  - **Saving**: a link change marks nothing unsaved; the engine writes `links.json` at once
    after every wire command that added or removed a link.
  - **Layout**: automatic every time (no stored positions).
  - **What it shows**: every process (also without ports, smaller), its running state, its
    ports with their channels; no live values yet.
  - **Undo** of link steps; **backups** hold the links and a restore makes them; a single
    process's download holds none.
  - **Names**: the button *Map*, the view "Process map", the group `link`.
  - **Found while building it**: the map's layout is its own (columns along the links), since
    the auto-arrange plugin did not keep the processes apart; uploading a process that replaces
    one deleted it and so ended its links, which are now written at once: the upload makes them
    again (06 §4.16); the process editor, hidden under the map, no longer takes keys.
- [x] **80. `math/Min` and `math/Max`**, 4 inputs each (decided with the user 2026-10-27;
  done 2026-10-27, 03 §3.10): an input fed by nothing is ignored (decided: the runtime tells a
  type which inputs have a source, `BlockCtx.sourced` for types with `reads_sources`,
  01 §2.3, also through a composite's exposed inputs); none fed gives 0; a NaN among the fed
  inputs gives NaN (decided while implementing). Tested in `tests/test_selecting.c`.
- [x] **81. The selectors** (names decided with the user 2026-10-27; done 2026-10-27, 03 §3.11,
  `src/blocktypes/select.c`, tested in `tests/test_selecting.c`; ports `select`, `in_false`/
  `in_true` or `in1`…`in8`, `input`, `output`, `out_false`/`out_true` or `out1`…`out8`): `process/SelectIn` (a
  bool chooses which of two inputs goes to the output), `process/SelectOut` (a bool chooses
  which of two outputs the input goes to), `process/MultiplexIn` and `process/MultiplexOut`
  (the same with a number choosing among 8). Decided 2026-10-27: numbers only; an unfed
  selector is 0/false (a multiplexer chooses none, SelectIn/SelectOut take the false side);
  the outputs not chosen are 0; a number selector outside 1–8 chooses none (0), a fractional
  one is rounded to the nearest whole number; the choices are numbered 1–8.

## Phase 14 — Blocks known from IEC 61131-3 (decided with the user 2026-12-24)

What the IEC 61131-3 library has and hakkas lacked, most needed first.

- [x] **82. `process/Counter`** (done 2026-12-24, 03 §3.13, `src/blocktypes/counter.c`, tested in
  `tests/test_counter.c`). Decided: `target` 0 is no target; the count's start value comes on
  `preset`, to be fed by a retaining block's `powerup` (replaced by `retain`, task 86). Found while building it: `preset` could
  then not also be the value `reached` compares with, as IEC's `PV` is, so `target` was added.
- [x] **83. `process/Latch`** (done 2026-12-24, 03 §3.14, `src/blocktypes/counter.c`, tested in
  `tests/test_process_more.c`).
- [x] **84. `timing/Pulse`** (done 2026-12-24, 03 §3.15, `src/blocktypes/delay.c`, tested in
  `tests/test_process_more.c`); its length is on `ms`.
- [ ] **85. Port descriptions in a popup** (06 §4.5; to wait, the user 2026-12-24): hovering over a port in the editor shows its
  name, type and full description. Includes going through every built-in type's port
  descriptions and completing the short ones (03 §1).
- [ ] **86. Retained values** (05 §2.4, decided with the user 2026-12-25; no retaining block, but
  a `retain` input on the block types that have a state to keep). In steps:
  - [x] 86a. (done 2026-12-25) The core: rings, throttled writer, `retained.json`, the compute context's kept value
    and `block_ctx_retain`, `retain.max_write_interval_s`; the POSIX store; tests incl. a write
    cut short (`tests/test_retain.c`, `tests/test_engine.c`).
  - [x] 86b. (done 2026-12-25) `retain` on `process/Counter` and `process/Latch` (03 §3.13, §3.14), the manual.
  - [ ] 86c. The Colibri store in colibri-runtime (the carrier's EEPROM, `0x18000`–`0x1FFFF`).
    Written 2026-12-25 (`src/hakkas/retain-store.c`), builds for MCU2, MCU6 and MCU7, tested on
    native_sim's simulated EEPROM (`tests/retain-store/`).
    A Counter kept its count over a real power cut and several MCU resets on the bench
    Colibri 8 rev B (2026-12-25), but **in the wrong EEPROM**: rev B's carrier has none, and the
    firmware's `eeprom0` (0x50/0x51) is there the Ethernet module's. **Left**: on rev C, make
    `eeprom0` the carrier's own EEPROM (0x52/0x53, zephyr-cm's `colibri_carrier` shield), never
    a comm module's, and repeat the power-cut test there (new hardware, week of 2026-12-28).
- [x] **89. Links from inside a process, values on process ports, type warnings** (requested and
  done 2026-12-25): *Link to process…* in the process editor's menus, with the other end shown on
  the markers (06 §4.18); live values on every process port's line, outports through the protocol
  addition `network:edges` without `tgt` (02 §4.2, approved by the user); the bind dialog says
  what becomes of a value of another type than the block port's (06 §4.14). Live values
  on the process map's links: task 90.
- [x] **90. Live values on the process map's links** (requested, the protocol approved and done
  2026-12-26): `link:watch`/`unwatch`/`values` (02 §3.8), one watch per linked outport and
  connection, following links made and removed; the map shows each link's value (06 §4.17).
- [x] **91. The I/O on the process map** (requested and done 2026-12-26; no protocol change):
  bindings are drawn like links, between the processes and boxes of the I/O modules in use, with
  their live values, made and ended by drawing; long lines go past the boxes between their ends
  (06 §4.17).
- [x] **92. Binding events to every client** (the protocol change decided with the user and done
  2026-12-26): `environment:bind`/`unbind` are system-wide like the process port events (02 §4.1),
  so the map shows every binding at once. Same messages; a client that shows one process ignores
  the others'.
- [x] **93. Collapsible side panes** (requested and done 2026-12-26; 06 §4.19): each pane open,
  collapsed into the page's side, or automatic, coming out over the canvas while the mouse is at
  the edge.
- [x] **94. The Download dialog** (requested and done 2026-12-26; 06 §4.16, no protocol change):
  *Download…* beside *Upload…*, in the place of *Back up*, asks for processes, bindings and the
  environment, the last as a file for the Colibri emulator.
- [x] **95. Managing users from the editor** (requested, the protocol approved and done
  2026-12-26; 02 §3.9, 06 §4.20): an admin adds and removes users and changes roles and passwords,
  every user their own password. A new password's record is encrypted with the session's key.
- [x] **96. The role `editor` is `programmer`** (decided by the user and done 2026-12-26; 02 §2.4):
  in the users file, on the wire, in the commands and in the texts. The manual has the full list
  of permissions (10.1).
- [x] **87. Renames** (decided with the user and done 2026-12-24, 03 §3):
  `process/Delay` is `timing/Delay`, and `milliseconds` of it and of `timing/Interval` is `ms`.
  The examples and the manual use the current names.
- [x] **88. No support for earlier versions' files** (decided with the user and done 2026-12-25:
  nothing is deployed but the examples): the former type and input names (tasks 47 and 87), the
  `"node"` block references and the type files' `"edges"` (task 21g) are no longer read, by the
  engine or by *Upload…*. The sister project's `"process"` references still are
  (`examples/example.json`).

## Phase 15 — The desktop as a package (requested 2026-12-27)

One package with hakkas, its editor, the Colibri emulator and Node.js, and a launcher that starts
and connects them (decided with the user 2026-12-27; `packaging/README.md`, 05 §1.2).

- [x] **97. Debian and RPM packages** (done 2026-12-27): `packaging/linux/build.sh`. Tried unpacked,
  also on Ubuntu 22.04's libraries. Open: installing it on each system, arm64.
- [ ] **98. macOS**: `packaging/macos/build.sh` makes an installer for Apple silicon and one for
  Intel; GitHub's Macs build, test, install and start both on every push that changes the code
  (`.github/workflows/macos.yml`). What the systems do differently is in `platform/posix/sys.c`.
  Both passed there 2026-12-27. Open: a try by hand on a real Mac.
- [ ] **99. Windows**: `platform/windows/`, and `packaging/windows/build.sh`, which makes an
  installer (Inno Setup); GitHub's Windows builds, tests, installs and starts it as for macOS
  (`.github/workflows/windows.yml`). The environment link is a named pipe there (decided by the
  user 2026-12-27, 04 §0.1). Passed there 2026-12-27. Open: a try by hand, with the first start's
  question for a user and the hidden password; arm64.
- [x] **100. One page for every build** (done 2026-12-27): `docs/building.md`.
- [x] **105. The licence** (decided by the user and done 2026-12-27): GPL-2.0-only, in `LICENSE` and at
  the top of every source file. The Apache-2.0 parts it is used with (Zephyr,
  mbedTLS) are no obstacle, the user's decision. elkjs (EPL-2.0) is replaced by our own layout
  (`arrange.ts`, 06 §4.4), which also leaves room for fixed values and cuts the editor to a quarter.
- [x] **109. The Alpha page** (requested and done 2026-12-27): GitHub puts the packages of the last
  commit where every system passed on one release page, `releases/tag/alpha`
  (`.github/workflows/packages.yml`); Linux is built and tried there too, on x86_64 and arm64.
- [ ] **106. Signing the Linux packages** (deferred by the user 2026-12-27). Suggested: a GPG key for
  CurrentMakers packages, its main key offline and a signing subkey in use; first the RPM and a file
  of checksums, then our own apt and dnf repositories, whose signature is what apt checks.
- [ ] **107. Signing and notarizing the macOS installer**, so that macOS opens it without a detour
  through its settings. Needs an Apple Developer account (paid yearly) and its two *Developer ID*
  certificates, as secrets of the GitHub repository.
- [ ] **108. Signing the Windows installer**, so that Windows does not warn. Needs a code signing
  certificate or a signing service (paid yearly).

## Phase 16 — The playground on currentmakers.com (requested 2026-12-27, not designed yet)

Hakkas with the Colibri emulator, to try in the browser without installing anything. Two levels,
as the user asked for them; the numbers are first ideas, to be settled in the design (task 101).

- [ ] **101. Design**, with the user. To settle:
  - how visitors reach an instance: today the editor connects to the page's port + 1, without TLS;
    behind the site's https it needs one address, and `wss` (02 §0: ask first);
  - the communal login: a role that may edit processes but not manage users. Every user may change
    their own password (02 §3.9), which would lock the others out: it needs a way to be off;
  - `max_connections` (4 by default) and the login's rate limits, with many visitors behind one login;
  - isolation: each instance in a container of its own with limits on memory, CPU and disk, and no
    network to the outside (the emulator's *Copy from device…* fetches from an address it is given);
  - the emulator's page and control channel have no login and listen on localhost only;
  - where it runs, what it may cost, and the terms and the privacy text for registered users.
- [ ] **102. The communal instance**: one running system, open to anyone with the user name and
  password shown on the page. It resets itself to its examples after an hour or two, and says when.
- [ ] **103. Dedicated instances**: a small builder to assemble a Colibri (the carrier, and a module
  in each slot, from the emulator's catalog), which then launches an instance of one's own. Limited
  in number per IP address, and reset after about a week.
- [ ] **104. Registered users**: a permanent instance, kept after the week.

## Section X — Examples (requested 2026-10-27, being designed)

Worked examples in `examples/`, each a set of process files (06 §4.16) with its bindings for the
Colibri emulator, so it runs as it is. They show the block types in real use and are the
material of the User's Manual (Section U); building them will show which block types are
missing.

- [ ] **X1. Air Handling Unit** (being designed with the user, who knows the real-world
  functions; 2026-10-27). One process for now; making composite types out of parts of it is a
  later exercise (and material for the manual).
  - **Equipment**: supply fan and exhaust fan, on/off (the dampers follow the fans; no
    inverters, no flow regulation); a rotary heat exchanger (an analog signal: rotor speed, or a
    shunt group for a run-around coil); a heating coil with its valve, an on/off pump and a
    water temperature sensor (frost protection); a cooling coil with its valve and an on/off
    pump; a room temperature sensor; an Extended operation button.
  - **I/O on one Colibri 8** (all 7 slots): Pt1000 (outdoor air, supply air), Pt1000 (extract
    air, exhaust air), Pt1000 (heating coil water, room), AQV (heating valve, cooling valve),
    AQV (heat exchanger, 1 spare), DIO1 (supply fan, exhaust fan, heating pump, cooling pump),
    DIU (Extended operation button, 3 spare).
  - **Out of scope** (the user's reasons): fire and smoke (outside AHU controls by regulation);
    filter change (service companies, on a yearly schedule); run and fault indications (they
    catch only some faults: alarms are put on the goals instead, temperatures and efficiency;
    flows need flow sensors, which this unit has not); a hard-wired frost thermostat (outside
    the automation if a project requires one: the frost algorithm avoids the risk, and its
    failure shows as a failed function).
  - **Operation**: a week schedule, or 2 hours after a press of Extended operation.
  - **Supply air temperature setpoint**: a curve over the outdoor temperature, compensated by
    a room PID whose output is limited to a few degrees either way (its `min`/`max`).
  - **Seasons instead of a cascade** (decided 2026-10-27): three seasons by date, which do not
    overlap (in Scandinavia): the *heating season*, the *cooling season* and *neither*. In
    *neither*, the heat exchanger alone regulates the supply air (heating only, 0–100 %), the
    heating and cooling valves closed; in the heating and the cooling season the heat exchanger
    is at 100 % and the season's valve regulates. Dates: heating season 15 September – 15 May,
    cooling season 1 June – 31 August; both at once raises an alarm (a configuration error).
  - **Needs new block types** (Phase 13, tasks 80–81, before X1): `math/Min`, `math/Max` (the
    heating valve as the larger of the supply air and the frost regulator) and the selectors.
  - **Pumps**: the heating pump runs while it is the heating season and the unit runs
    (schedule or Extended operation), the cooling pump likewise in the cooling season; each
    stops when either is no longer true. A weekly exercise run for both.
  - **Frost protection**: when the heating coil's water temperature drops below 5 °C, the fans
    stop, an alarm is raised and the heating valve regulates the water to 20 °C. The unit does
    not restart until the alarm is acknowledged (by a person) **after** the water has reached
    20 °C. No pre-heating start sequence (too advanced for this example), no rotor defrost (a
    minor detail, for later).
  - **Alarms** on the goals: **to be discussed with the user** (deferred 2026-10-27): supply and
    room temperature deviations, the heat exchanger's efficiency, both seasons at once.
  - **Values for the example** (proposed and accepted 2026-10-27, the user adjusts later):
    schedule Monday–Friday 06:00–18:00; curve −20 → 22, 0 → 20, +20 → 18 °C; room 21 °C,
    compensation ±3 °C; pump exercise Monday 10:00–10:05; placeholder PID settings.
  - *First version done 2026-10-27* (`examples/ahu/`, its README; tested against the emulator by
    `emulators/colibri/tests/ahu.test.ts`). Added while building it: every sensor through a
    0.1 °C deadband (a process inport feeds one input); a 10 s start delay after power-up
    (regulators switched to auto before the first sensor values would start far off); frost
    must last 5 s (a sensor reads 0 °C until its first value arrives); a frost reset button on
    the DIU's spare input 2; the DIO1's `dir` channels driven true.
- [x] **X2. Thermostat with a schedule** (decided 2026-10-27, the manual's simple example): a room
  sensor, a Hysteresis, a week schedule, a relay; its own small emulator environment. *Done
  2026-10-27* (`examples/thermostat/`: a Colibri 8 with a Pt1000 and a relay; 21 °C Monday–Friday
  07:00–18:00, else 17 °C, through `process/SelectIn`; tested by
  `emulators/colibri/tests/thermostat.test.ts`, which shares `tests/example-rig.ts` with the AHU's).
- [x] **X3. An intermediate example** (between the thermostat and the AHU): **a heating circuit**
  (proposed 2026-10-27; the user's "go ahead with the rest"). *Done 2026-10-27*
  (`examples/heating-circuit/`): an outdoor curve with a night setback, the shunt valve's PID as
  the composite type `heating/ShuntGroup` (carried in the process file), summer stop, a start
  delay, the pump's weekly exercise; tested by `emulators/colibri/tests/heating-circuit.test.ts`
  (the rig installs the file's composite types). The test also shows that the start delay — an
  unfed `logic/Not` into a `process/Delay` — does not depend on the blocks' order.

## Section U — User's Manual (requested 2026-10-27, being designed)

- [x] **U1. Decisions** (2026-10-27, with the user):
  - **Audience**: automation engineers who have used some PLC system, maybe IEC 61131-3;
    physical processes, regulators and real time need no explanation; diagram programming may
    be new. Short "Coming from IEC 61131-3" notes, out of the way of readers without it.
  - **Built around three examples**: a thermostat with a schedule (simple, X2), an intermediate
    one (X3, to be chosen), the Air Handling Unit (X1).
  - **Format**: Markdown in `docs/manual/`, built into a static HTML site (VitePress, the
    frontend's toolchain), a PDF export possible later; **English only**.
  - **Screenshots** made by Playwright scripts against the engine and the emulator, so they are
    made again whenever the UI changes; diagrams as hand-made SVG.
  - **The block type reference is generated from 03**, so that it cannot drift from the spec.
  - **Outline** (the user's approval 2026-10-27; Part IV added for the intermediate example):
    - Part I Getting started: 1 Introduction; 2 Concepts (blocks and types, connections and
      dataflow, values, processes and ports, the environment and bindings, composite types,
      live editing, coming from IEC 61131-3); 3 First contact (device or emulator, logging in,
      a tour of the screen).
    - Part II Example 1, the thermostat: 4 Building it step by step.
    - Part III Working with hakkas: 5 The process editor; 6 Processes; 7 Composite block
      types; 8 The environment; 9 Moving work between systems; 10 Users, roles and sessions;
      11 Links between processes and the process map (after task 79).
    - Part IV Example 2, the intermediate example: 12.
    - Part V Example 3, the Air Handling Unit: 13 (the unit and its I/O, structuring a larger
      process, operation, seasons, the setpoint, one regulator per season, frost protection,
      pumps, start-up behaviour, testing against the emulator, composite types as an exercise,
      alarms).
    - Part VI Patterns and reference: 14 Design patterns; 15 Block type reference (generated);
      16 Administration. Appendices: A IEC 61131-3 cheat sheet, B glossary, C troubleshooting,
      D the Colibri emulator.
- [x] **U2. The manual's frame** (done 2026-10-27; served under `/hakkas/user-manual/` by default, `HAKKAS_MANUAL_BASE` at build time for another path, the user's decision 2026-10-27): `docs/manual/` with VitePress 1.6.4 (its
  README), every chapter a page of the outline (unwritten ones say so), the screenshot scripts
  `frontend/tests/manual/*.shot.ts` (`npm run manual:screenshots`, the end-to-end fixtures,
  numbered markers, the light theme) and environments described by the emulator's own code.
- [x] **U3. Part I** (chapters 1–3, done 2026-10-27; diagrams `dataflow.svg`, `bindings.svg`;
  screenshots `login`, `main-screen`).
- [x] **U4. Part II**, the thermostat (done 2026-10-27: Chapter 4, built step by step by
  `frontend/tests/manual/thermostat.shot.ts`, ten screenshots; Chapter 3's tour now shows the
  thermostat, the user's request; the device window shows the emulator's picture copies, so the
  screenshots need no network). The process list's header buttons now wrap instead of being cut
  off (*Back up*).
- [x] **U5. Part III** (chapters 5–10 done 2026-10-27; 11 completed with task 79, with the
  process map): screenshots by `frontend/tests/manual/working.shot.ts` (menus,
  marquee, composite type, process list, Environment panel, device window, mapping and upload
  dialogs, a viewer, About). Found while taking them: an engine without an environment put its
  expected `"No environment"` reply into the messages panel as a refusal, with an unread count;
  it is now a quiet reply (`quietReplies` in `model.ts`, 06 §4.14, a unit test).
- [x] **U6. Part IV**, the heating circuit (done 2026-10-27: Chapter 12, a diagram
  `heating-circuit.svg`, screenshots by `frontend/tests/manual/heating.shot.ts`).
- [x] **U7. Part V**, the Air Handling Unit (done 2026-10-27; its alarms, 13.12, after they are
  designed): Chapter 13, part by part. `frontend/tests/manual/ahu.shot.ts` shows the whole unit
  running, then cuts each part out as a process of its own (crossing signals as process ports)
  for a readable picture. The AHU's columns are now 380 px apart (positions only), so value nodes
  no longer overlap the blocks to their left. Noticed: *Arrange blocks* ignores value nodes, so
  its layout puts them over neighbouring blocks.
- [x] **U8. Part VI** and the appendices: patterns, the generated block type reference,
  administration (done 2026-10-27). Chapter 15 is generated by `docs/manual/scripts/block-types.mjs`
  (`npm run reference`): the types and sections from 03 §3's table, checked against the engine's
  registered types; descriptions and ports from `hakkas describe type`; short user notes per type
  kept in the script. Diagram `sr-latch.svg`. Found while writing Chapter 16: the bindings file
  form in `README.md` and 05 §2.3 still named block ports (before task 70); corrected.
- [x] **U9. The manual on currentmakers.com** (the user's request 2026-11-15): under
  `/software/hakkas/manual/`, next to the site's Hakkas page. `npm run build:currentmakers`
  (`HAKKAS_MANUAL_SITE=currentmakers`) gives it the site's logo, navigation and dark slate and
  emerald look (`.vitepress/theme/currentmakers.css`, only under `html.cm-site`); the plain build
  is unchanged. The site's server builds it from this repository (the infrastructure's `site_cm`
  Ansible role) and Apache serves it as static files.

## Known issues (noted 2026-10-25, to evaluate later; not critical)

- [x] **71. Flaky browser test: *values, renames and pastes are undone; the history survives a
  reload*** (*done 2026-10-27*: the undo was applied at once, ~20 ms after the key; the test's
  `inputLabels` counted a value node, then waited for its text, which the undo had just removed,
  so it waited for good. It now reads the text in one call that does not wait; 60 of 60 runs pass) (`frontend/tests/e2e/undo.spec.ts`). It fails intermittently (2 of 6 runs, with and
  without the changes of task 70) with "Timeout 5000ms exceeded while waiting on the predicate":
  after the reload, one of the three undos does not show its effect in time. Find whether the
  undo after a reload is sometimes lost or applied late (the history read from sessionStorage,
  the editor not yet settled, a step waiting for its events), and fix the cause rather than the
  timeout.
- [x] **72. Compiler warning in `tests/test_process_more.c:167`** (*done 2026-10-27*: the buffer is 16 bytes; a clean debug build has no warning): `-Wformat-truncation`, a `%d`
  written into a 3-byte buffer (`snprintf`), seen with the debug preset. Harmless in the test as
  it stands, but the build should be warning-free: size the buffer for any int, or narrow the
  value.
- [x] **74. `test_pal_posix` failed once under the asan preset** (*done 2026-10-27*: not ASan nor load but the wall-clock check, which bracketed `pal_wall_ms` (`CLOCK_REALTIME`) with `time()`, a coarser clock that shows the previous second up to ~5 ms into the next; 10 of 1500 runs failed, in any preset. It now brackets with `CLOCK_REALTIME` itself; 0 of 3000 runs fail) (2026-10-26), in a full
  `ctest --preset asan` run during plan task 73; it passed in the rerun of the whole suite and 16
  runs on its own, so likely timing under load. The failing check was not captured: when it
  recurs, run `ctest --preset asan -R test_pal_posix --output-on-failure` repeatedly with load,
  find the check, and fix the cause.
