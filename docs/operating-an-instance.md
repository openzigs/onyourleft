# Operating an instance

What a person running an On Your Left instance has after the deploy command
([#791](https://github.com/openzigs/onyourleft/issues/791)): how to see into it, how big a box it
needs, how to back it up and put it back, how to upgrade it, and what the operator owes the people
who use it. The first deployment — the owner's own Windows machine behind a Cloudflare Tunnel — has
its own guide, [`self-hosting/home-machine.md`](self-hosting/home-machine.md); everything here
applies to it and to any other box.

Every command below runs inside the instance's image. From the home deployment's directory
(`apps/instance/deploy/home`) that is `docker compose run --rm --no-deps --entrypoint node migrate
src/operator/cli.ts <command>`; on a clone with Node 26, it is `node src/operator/cli.ts <command>`
from `apps/instance`, with `OYL_INSTANCE_DATABASE` and `OYL_INSTANCE_BLOBS` pointing at the data.

## Is it up, and may riders be sent to it?

| Ask | Answers | Means |
|---|---|---|
| `GET /health` | `200 {"status":"ok",…}` | the process is answering. Liveness, and nothing more: the image's own `HEALTHCHECK` asks it |
| `GET /ready` | `200 {"status":"ready","checks":{…}}`, or `503` with the same body and `"not_ready"` | the database answers, its migrations are at the head this build expects, and every room worker is alive. **Room sockets are refused (`503`) until it is ready** — which is what a box coming back from a reboot, mid-migration, looks like |
| `GET /metrics` | Prometheus text, only with `OYL_INSTANCE_METRICS=on` | see below |

The `checks` say which of the three failed: `"database": false`, `"migrations": "migrating"`
(the migrate step is running — wait), `"behind"` or `"ahead"` (see [Upgrading](#upgrading)), or
`"rooms": false` (a room worker died; the instance starts a new one by itself and says so in its
log as `room-worker-died`).

## Metrics

`OYL_INSTANCE_METRICS=on` serves `GET /metrics`, and **only to a request carrying
`OYL_INSTANCE_METRICS_TOKEN`** as `Authorization: Bearer <token>` (32 characters or more). With
`OYL_INSTANCE_SECRETS_DIR` set, as the home compose file sets it, and the token left empty, the
instance makes one on its first start in `secrets/metrics-token` ([The instance's
secrets](#the-instances-secrets)); otherwise make one with `openssl rand -hex 32`, and the instance
refuses to start with metrics on and no token. Any other
request gets `404`, as if metrics were off. It names no rider, but it is not for the public: scrape
it from the box with the token, and keep the token in the box's `.env` beside the tunnel's.

| Metric | What to watch |
|---|---|
| `oyl_room_tick_lateness_ms{worker,quantile="0.99"}` | **the first thing to go when a box is full** — spike 0013 §4 measured tick lateness p99 as what failed at saturation. A room ticks once a second; a p99 heading towards hundreds of milliseconds is a box that needs fewer rooms or more cores |
| `oyl_room_connected_riders{worker}`, `oyl_rooms{worker}` | how many riders and rooms each room worker holds |
| `oyl_room_worker_resident_bytes{worker}` | memory per worker — see [Sizing](#sizing) for what it should be |
| `oyl_room_refusals_total{worker,reason}` | sockets refused or let go: `ticket-refused`, `room-full`, `room-closed`, `instance-full`, `hello-expected`, `replaced`, `too-slow` (a client that stopped reading) … the reasons are [the close codes](#room-close-codes). `worker="router"` counts what the main process refused itself, before any worker: a socket or a room past [its ceiling](#ceilings-on-rooms) |
| `oyl_instance_room_sockets`, `oyl_instance_rooms_running`, `oyl_instance_riders_seated` | the instance's counts against [its ceilings](#ceilings-on-rooms), and `…_ceiling` beside each one you set |
| `oyl_http_requests_total{route,status}`, `oyl_http_refusals_total{route,reason}` | requests by route PATTERN and status, and every refusal by its error code. The sync API (#776) is counted here by its routes as it lands |
| `oyl_mail_sent_total`, `oyl_mail_failed_total`, `oyl_mail_budget_refused_total`, `oyl_mail_queue_dropped_total`, `oyl_mail_recovery_capped_total` | with SMTP configured only (#3734), and with no label at all: mails sent, mails the transport failed, mails the [daily budget](#email-recovery) refused before connecting, mails dropped because the mail queue was full (#3781), and recovery codes not mailed because one account reached its cap while the recovery share was under pressure (#3781). Alert on any failure, budget refusal, drop or cap |
| `oyl_phone_alerts_sent_total`, `oyl_phone_alerts_failed_total` | with `OYL_INSTANCE_SECRETS_DIR` set only (#5124), and with no label at all: [pushes to your phone](#alerts-on-your-phone) that the push server took, and that it did not. Alert on any failure |

⚠️ **No label is ever an athlete id, a display name, a room id or a coordinate.** A label value is
only a route pattern, a status, an error code or close reason, a worker's index or a quantile —
`apps/instance/src/metrics.ts` refuses anything else, and `instance.test.ts` scrapes the endpoint
after riders with names have joined a room and fails if any of those appears.

## Logs

One JSON line per event on standard output (`docker compose logs instance`). **Every line goes
through one function** (`apps/instance/src/log.ts` §`redacted`): only a fixed list of keys is
written, each with a number, a boolean or a short string, and anything else — a token, a
signature, a latitude, a display name, an object — is replaced by `[redacted]`. A request is logged
by the route PATTERN it matched, never its path, query, headers or body; an exception by its name,
never its message (ADR 0004 decision D).

**The last 200 problem lines are also kept in memory** ([#2614](https://github.com/openzigs/onyourleft/issues/2614)),
for the owner's Operate area (`GET /v1/operate/logs`, the app's **Recent problems**): exactly the
line standard output got, after that one redaction, so it never holds what standard output did not.
A line is a problem when it is one of a closed list (`log.ts` §`isProblem`): a request answered
`5xx`, an `unhandled` exception, `room-worker-died`, `room-write-failed`, `rooms-sweep-failed`,
`history-index-failed`, `voice-failed`, `refusing`, `hosted-ai-release-failed` (a job on a rider's
own key whose reservation on the project's key could not be released; its own end settles it at
zero, #3991), `hosted-ai-no-credit` (the model service refused a call on the project's shared key
because it has no credit left, #4002), an `analysis-job` that `failed`, the
`analysis-model`, `picture-model` or `history-index` `off` for a reason other than `not-set` (each is
optional, so one never set is not a problem, #2859), `instance-keys` not `ready`, a
`hosted-model-key` that is `no-secret` or `unreadable`, `voice` off for a reason other than
`not-set`, a `room-socket-closed` for `room-lost`, and a `mail` that `failed` or was `refused` by the
daily budget (#3734), and a `phone-alert` that `failed` (#5124). Every other line, a `200` request included, is
not kept. They are **gone when the instance restarts**, and are never written to the database or a
backup. Only the main process's lines are kept: a room worker writes its own to standard output, and
`room-worker-died` is the main process's. Reading them is not an operator action and logs nothing.

## Alerts on your phone

Optional, and off until you give the instance a topic ([#5124](https://github.com/openzigs/onyourleft/issues/5124)).
With one, it pushes a fixed sentence to your phone, through [ntfy](https://ntfy.sh) or an ntfy server of
your own, when somebody signs in to the [admin pages](#admin-pages), a passkey for them is added or
confirmed, a signed-in session is refused a change, several sign-ins are refused, or a new report or
notice arrives. Every sentence and
its limit is in [the VPS guide, 7.5](self-hosting/vps.md#75-what-the-instance-pushes). A push never
holds a name, an account id, an address, a link or a word of a report.

On a VPS, follow that section: the instance gets a topic of its own, never the one the box's login pushes
go to. On any other machine, make a topic with a long random name, used for nothing else (**whoever
knows it reads every push and can send their own**), subscribe your phone to it in the ntfy app, and
write its `https` URL, alone on the first line, into the file `ntfy-url` in the instance's secrets folder,
readable by the user the instance runs as. Then send a test:

```bash
docker compose exec instance node src/operator/cli.ts phone-alerts test
```

No restart is needed, then or after a new topic. Remove the file to turn the pushes off. With no file the
instance contacts nobody for this.

## Behind Caddy on a VPS: the client's address and the logs

[#3733](https://github.com/openzigs/onyourleft/issues/3733). The VPS deploy
([`self-hosting/vps.md`](self-hosting/vps.md)) has Caddy end TLS on the box and pass each request
to the instance. Four things follow from that.

- **The client-address header.** The instance sees every request arrive from Caddy, so it reads the
  rider's own address from `X-Forwarded-For` (`OYL_INSTANCE_CLIENT_ADDRESS_HEADER=x-forwarded-for`),
  and believes it **only** from Caddy's two fixed addresses on the compose network
  (`OYL_INSTANCE_TRUSTED_PROXIES`, which `compose.yaml` sets to exactly Caddy's IPv4 and IPv6
  address), and only when it holds one address. Caddy trusts no proxy in front of it (the
  Caddyfile sets no `trusted_proxies`), so it writes the header from the connection itself and
  throws away any copy a client sent. Do not add `trusted_proxies`, or put a CDN or another proxy in
  front, without changing both sides: a header Caddy passes through is one any client can write,
  and with it any client picks its own rate-limit bucket. `smoke.sh` sends a forged header and
  checks that it is ignored.
- **The IPv6 note.** The compose network has IPv6 on (`enable_ipv6`), and Caddy publishes 80 and 443
  on `::` as well as `0.0.0.0`. Without both, Docker would carry an IPv6 rider to Caddy through its
  userland proxy, from one IPv4 gateway address, and every IPv6 rider would share one rate-limit
  bucket. The instance counts an IPv6 address by its /64, because one subscriber is usually handed a
  whole /64 (`auth/rate-limit.ts` §`addressKey`). `smoke.sh` checks that an IPv4 and an IPv6 client
  land in separate buckets. Keep `/etc/default/ufw` at `IPV6=yes` and Docker's IPv6 on: the bootstrap
  and `check.sh --inside` hold both.
- **Caddy's error log.** On every 5xx answer Caddy logs the whole request, the client's address and
  headers with it, **even with no access log configured**. So the Caddyfile's `log` block throws away
  Caddy's error and access logs and its handlers' logs (`exclude http.log.error http.log.access
  http.handlers`), and keeps only Caddy's own start-up and certificate lines. `smoke.sh`'s last test
  stops the instance, gets 5xx answers through Caddy, and checks that Caddy's output holds neither
  the client's address nor a marker header. Run it again after any change to the `log` block.
- **No addresses in logs, and why.** A rider's IP address says roughly where they are, often their
  home connection, and a log line outlives the request it describes: it is copied into journals,
  backups and screenshots. The privacy policy says no address is written to a log, so a line that
  writes one is a defect, not a convenience. The instance logs a request by its route pattern and
  never its address (`log.ts`), its rate-limit counts live in memory only and are swept at the end of
  each window, and `check.sh --inside` fails if a public address is in `/var/log`, the journal or
  any container's logs. That is also why there is no fail2ban, no CrowdSec and no error tracker that
  captures requests: each of them works by keeping addresses. Abuse is limited in the instance's own
  code instead.

## security.txt

[#3733](https://github.com/openzigs/onyourleft/issues/3733). `GET /.well-known/security.txt` (RFC 9116)
tells a researcher where to report a vulnerability in this instance. It is built from three settings,
and there is **no default**:

| Setting | Field |
|---|---|
| `OYL_INSTANCE_SECURITY_CONTACT` | `Contact`: an `https:` URL, such as a private vulnerability-reporting form, or a `mailto:` address |
| `OYL_INSTANCE_SECURITY_EXPIRES` | `Expires`: an RFC 3339 time, such as `2027-06-01T00:00:00Z` |
| `OYL_INSTANCE_ORIGIN` | `Canonical`: this file's own address on the origin |

- **Neither set: `404`.** An instance never publishes a contact its operator did not choose.
- **One without the other, or no origin, is a refusal to start**, naming what is missing.
- **An `Expires` more than a year ahead is a refusal to start**, naming
  `OYL_INSTANCE_SECURITY_EXPIRES` (RFC 9116 asks for less than a year).
- ⚠️ **An `Expires` that has passed is not a refusal to start**
  ([#3882](https://github.com/openzigs/onyourleft/issues/3882)): an expired file must not be served,
  so from that moment the instance answers `404` for it, and keeps running. It compares the date with
  the clock on each request, so an instance started before the date stops serving the file at it. The
  first time it does, at start or at the first request after, it logs one line, `"event":"security-txt"`
  with `"state":"expired"` and the variable's name, which the Operate area lists among its problems.
  Renew it well before: on the VPS deploy, `check.sh --inside` (which the daily check runs) and
  `check.sh --outside` fail once 30 days or fewer are left, and `deploy.sh` refuses to deploy with a
  date that close, before it changes anything. Set the new date in `.env`, start the instance again so
  it reads it (on the VPS deploy, [`self-hosting/vps.md`](self-hosting/vps.md) section 5.1 says how),
  then run `check.sh --outside`.

## Inside the container: there is no shell

The instance image is moving to a **Docker Hardened Image**
([#3776](https://github.com/openzigs/onyourleft/issues/3776)), which has no shell and no package
manager, so `docker compose exec instance sh` (or `bash`) will not work and nothing in this guide
asks for it. Every operator command is Node, which the image does have:
`docker compose exec instance node src/operator/cli.ts <command>`, as each section here shows.

To look around inside a running container anyway, use **Docker Debug**
(`docker debug <container>`), which attaches a toolbox shell to the container without changing the
image. Where Docker Debug is not available (Docker Engine on a server, without Docker Desktop), start
a throwaway container that shares the instance's processes, network and volumes, from an image that
has a shell:
`docker run --rm -it --pid container:<container> --network container:<container> --volumes-from <container> <an image with a shell> sh`.
Either one leaves the running instance as it was.

## Sizing

From [spike 0013](spikes/0013-race-rooms-on-a-small-linux-box.md) and
[ADR 0037](adr/0037-instance-runtime-hosting-and-transport.md) D-7 — **both memory bounds, the
pessimistic one first**:

| Bound | Figure |
|---|---|
| CPU, one room worker (one core) | healthy at about **6 000** riders (51 % of a core), saturated at **~11 000–12 000** |
| Memory, compression on, **over an hour** | **~3.3 MiB per rider** — about **2 000 riders in ~7 GB**. The pessimistic bound, and the only one with an hour behind it |
| Memory, compression on, 180 s runs | ~0.67 MiB per rider — about 10 000 riders in ~7 GB |
| Memory, compression off (the default), 180 s runs | ~0.14–0.29 MiB per rider. ⚠️ No hour was run with compression off |

**Plan on ~2 000 riders — 40 rooms of 50 — on a 4-core, ~8 GB box**, with compression off or on,
until [#792](https://github.com/openzigs/onyourleft/issues/792) runs many rooms for an hour on Node.
⚠️ Every figure here was measured under `workerd`, and the instance runs on Node (ADR 0037 D-1):
memory per rider is the figure most likely to differ. The instance runs **one room worker per
core** by default (`OYL_INSTANCE_ROOM_WORKERS` to change it) — one event loop uses one core,
whatever the box has.

**On a home connection the upload is the first limit**, before CPU or memory: one 50-rider room at
1 Hz sends about **0.36 Mbit/s** with compression off and **0.18 Mbit/s** with it on (spike 0013
§5; ADR 0037 D-8.3). At an upload of *U* Mbit/s that is at most about *U* ÷ 0.36 rooms of 50
uncompressed — ~27 rooms at 10 Mbit/s — before any headroom and before the tunnel's own framing.

## Ceilings on rooms

Three settings bound the instance as a whole, so that a box past what it can carry **refuses the
next room or rider** instead of slowing every room it already holds (#3749). Each is empty by
default — **no ceiling**, which is how an instance ran before them — or a whole number; anything
else stops the instance at start-up, naming the variable.

| Variable | What it counts | Range | What it protects |
|---|---|---|---|
| `OYL_INSTANCE_MAX_RIDERS_SEATED` | riders seated across every room: connected, or dropped and holding their seat inside the rejoin window | 1–100000 | **CPU and upload.** Every seated rider is simulated every tick and sent in every frame of their room |
| `OYL_INSTANCE_MAX_ROOMS_RUNNING` | rooms running on a room worker | 1–10000 | the tick: each room is a timer of its own, and a room is the unit a rider can make. At the ceiling, **making a room** answers `503 instance_full` and stores no route |
| `OYL_INSTANCE_MAX_ROOM_SOCKETS` | room sockets held, seated or not | 1–100000 | **memory and file descriptors**: every socket holds buffers whether or not its rider is seated. Set it above the riders ceiling, to leave room for riders joining |

At a ceiling the next join is refused **before anything in the room changes**: the app is sent
`refuse instance-full` and the socket is closed `4007` ([close codes](#room-close-codes)), and it
tells the rider *"This instance is full. Try again in a few minutes."* and asks nothing more until
they try again. A rider who already holds a seat in the room is the exception: the app reads the
refusal as a lost connection and tries again with its backoff, inside the seat's rejoin window. An app from before the ceilings (room protocol 5, still seated until the next store
release) cannot read that refusal: it is sent the `4007` close alone, reads it as a lost
connection, and tries again with its backoff until it gives up. **A rider rejoining the seat they hold is not kept out by a ceiling**: their held
seat is already counted, and a socket past the socket ceiling is still taken, one per held seat,
on condition that it rejoins one, in a room that is running. The app puts a **rejoin token** on such
a socket, which the instance sent it beside the ticket: by it the instance knows the rider before
their hello, lets the oldest stranger's socket in those places go (`4007`) for them at once, and
never lets theirs go for a stranger. The token is not the ticket and seats nobody; it is in the
socket's address (`?rejoin=…`), so a proxy's access log may show it, and it is worth nothing once
its ticket is used or 30 seconds old. An app from before the token, and any socket whose token
proves no held seat, is treated as a stranger until its hello: when those places are all taken the
oldest such socket that has not said hello is let go (`4007`) for the newcomer, so a stranger
keeping quiet cannot keep a rider out of their seat. A socket is known by its token only while its
rider's seat is still held: once the rider is seated again, any other socket they left open with the
token is a stranger's. An app from before the token bears one cost: a rider known by their token may
take its socket's place in its first 2 seconds, before its hello arrives, at most once per held seat
in any 2 seconds; it reads the `4007` as a lost connection and tries again. A stranger's socket
in such a place is not let go for another stranger in its first **2 seconds**, so that a burst of new sockets cannot
push out a rider who is still saying hello (the newcomer is refused instead, and a rider who
holds a seat tries again), and a socket for a
room that does not exist or is over, or whose room worker was not ready, lets nobody go. A socket
that is not seated **10 seconds** after it opens is closed `1008 hello-expected`, so the socket
ceiling is spent on riders; a socket the room closes whose app does not answer the close within
**1 second** is cut off, so it stops counting then. `/metrics` shows each count
and each ceiling you set ([Metrics](#metrics)).

**How to choose them.** Start from [Sizing](#sizing), then measure:

- **From tick lateness.** Run the box with rooms on it — #792's load run is the way to find its
  knee — and watch `oyl_room_tick_lateness_ms{quantile="0.99"}`. **Alarm when it is above 100 ms
  for five minutes**: a room ticks once a second, and a p99 that late is a box carrying more than
  it can. Set `OYL_INSTANCE_MAX_RIDERS_SEATED` below the riders seated (`oyl_instance_riders_seated`)
  at which that happened, with headroom.
- **From upload.** At home the upload binds first: one 50-rider room sends about 0.36 Mbit/s with
  compression off. At an upload of *U* Mbit/s, `OYL_INSTANCE_MAX_RIDERS_SEATED` of about
  *U* ÷ 0.36 × 50 is the most it can send before headroom — 10 Mbit/s carries ~27 rooms of 50, or
  ~1 400 riders — and half of that leaves room for everything else on the connection.
- **Rooms and sockets follow.** `OYL_INSTANCE_MAX_ROOMS_RUNNING` near the riders ceiling ÷ the
  riders you expect in a room; `OYL_INSTANCE_MAX_ROOM_SOCKETS` the riders ceiling plus a margin
  for riders joining at once.

The hosted beta's ceilings, set by the owner on 2026-12-05, are **200 room sockets, 150 riders
seated and 30 rooms running**, with rooms of 50, by estimate until #3516 measures it; #3729 sets
them on the box, and the defaults above stay empty. These ceilings apply to the Node server only: on the Durable Object
adapter each room is an object the platform bounds by itself (`room/durable-object/room-object.ts`).

## The compression dial

`OYL_INSTANCE_WS_COMPRESSION` — `off` by default (ruling Q16). `permessage-deflate` **halves the
bytes a room sends and roughly doubles the memory it holds, and leaves CPU unchanged** (spike 0013
§5, ADR 0037 D-3). Turn it on where the upload binds before memory — a home connection — and leave
it off on a rented box with bandwidth to spare. Restart the instance to change it
(`docker compose up -d instance`). A client offers compression on every socket; with the dial off,
the handshake simply answers without it.

## The history index

With `OYL_INSTANCE_EMBEDDING_URL` set, the instance keeps a searchable index of each rider's synced
history for the post-ride write-up ([ADR 0040](adr/0040-a-history-index-on-the-riders-instance.md)).
It is an **index, never a store of record**: every row is cut from an item a rider's device synced,
it goes with that item and with the account, it is not in a rider's export (the export says which
model built it), and it can be thrown away and made again.

| You see | It means |
|---|---|
| `"event":"history-index","state":"on","model":…` at start | the index is on, with that model |
| `"event":"history-index","state":"off","code":"not-set"` | no embedding address is set: history is off, and nothing else changes |
| `…"state":"off","code":"not-local"` | the address was refused: it must be localhost, a loopback or private address, or a single-label (Compose service) name. Standard error has the sentence |
| `…"state":"off","code":"tls-by-name"` | an `https:` address by a name was refused: each request goes to the checked address, so a certificate issued to the name cannot verify. Use `http:` on the private network, or `https:` at the address itself (#1248) |
| `"event":"history-indexed","indexed":n,"failed":f,"stopped":null` | a catch-up indexed `n` items and nothing is waiting. `f` of them the model refused or answered wrongly for: each is marked, gone past, and tried again an hour later (#918) |
| `…"stopped":"unreachable"` (or `not-local`, `unresolved`, `unavailable`) | the model could not be reached, or answered about itself — `unavailable` is a 404 (a model not yet `ollama pull`ed), or a 429; the items wait, and nothing is embedded anywhere else. It is tried again every five minutes, at the next sync and at the next start, so a model started after the instance is picked up on its own (#918) |
| `…"stopped":"server-error"` | the model server answered 5xx for every item in a page of sixteen (or for every item waiting, if fewer), and answered about none of them: look at the model server's own log. A 5xx can be about one input rather than the server — Ollama answers 500 for a text its model makes a NaN of — so the sweep holds each such item unmarked and goes on to the next. The first time the model answers about any item, every held item is pinned: marked `failed`, counted in `f`, and tried again an hour later. Only a page with no answer at all stops the sweep, so an outage costs at most sixteen requests a sweep; until then nothing is marked, and it is tried again every five minutes (#928) |

**How often a rider may search.** `POST /v1/history/search` embeds a query on this machine, so it
is limited per rider: 30 a minute, then `429 rate_limited` (#918). The count is kept in memory by
rider, not by address, and forgotten when its minute ends, as every other limit is.

**Changing the model** (`OYL_INSTANCE_EMBEDDING_MODEL`, or either prefix) re-embeds every item at
the next start. Until it has finished, a search returns fewer passages, never rows of two models.
**Throwing the index away** — `DELETE FROM history_passage; DELETE FROM history_source;` on a
stopped instance's database — loses nothing: the next start makes it again from the synced items.

⚠️ **Nothing is measured on the owner's box yet**: the ingest rate (passages a second) and one
query's time, CPU-only and on a GPU if present, are owed by #835.

## Analysis model

With `OYL_INSTANCE_ANALYSIS_MODEL_URL` and `OYL_INSTANCE_ANALYSIS_MODEL` set, the instance can
reach a model for the post-ride write-up's agent
([ADR 0046](adr/0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md) D-8, D-9;
#1096). The agent runs from the job engine, #1095 ("Analysis jobs", below).

**On a fresh install, the setup page can do this for you**: its optional AI step finds Ollama, downloads
the model you name and saves it ([The first-run setup page](#the-first-run-setup-page), step 7). The
lines below are the same thing by hand.

**Running Ollama beside the instance, in Compose.** The home deployment's `ollama` service serves
the history index and the analysis model both. Set `COMPOSE_PROFILES=analysis` (or
`history,analysis`) in `.env`, start it once with `docker compose up -d ollama`, pull the model you
chose with `docker compose exec ollama ollama pull <model>`, and set:

```
OYL_INSTANCE_ANALYSIS_MODEL_URL=http://ollama:11434/v1
OYL_INSTANCE_ANALYSIS_MODEL=<the model you pulled>
```

**A model that reasons before it answers** (a `deepseek-r1` tag, for example) spends part of each
turn thinking. By default the instance finds this out from the model's replies and gives it more
room on the turns after (ADR 0046, Amendments, #1268). To say so up front, set
`OYL_INSTANCE_ANALYSIS_MODEL_REASONING_TOKENS` to the tokens a turn may spend reasoning, 1 to
16384; every turn then gets that room beside the answer's own 1 024. Anything else turns analysis
off with `"code":"bad-reasoning"`. A rider sets the same for their own hosted key with the
`reasoningTokens` field of `POST /v1/analysis/hosted/key`.

**Since #2840 a write-up asks the local model not to reason at all** (version 2 of its template:
`reasoning_effort: "none"`, which Ollama reads as `think: false`), at a low temperature. Left to
reason, the model on the owner's box used its whole allowance reasoning before it finished an
answer on 4 of 12 fixed rides; told not to, it wrote all 12, in 3 to 13 s each. A model that reasons anyway is
still found out and given the room above. A hosted service is sent nothing for it.

**No model is recommended, and none is named in this repository** (ADR 0031 D-4): there is no
default, and an address with no model name leaves analysis off and says so. Two things to check of
the model you choose. **It must support tool calling**: the agent lets the model choose its tools,
and a model whose server answers *"does not support tools"* fails every job with a sentence saying
so — there is no fallback (ADR 0046 D-7). **Its licence must be one ADR 0031 D-2 admits**, as
ADR 0040 D-5 requires of any model these documents would name. And give Ollama a context window
larger than its default of 4 096 tokens (its `OLLAMA_CONTEXT_LENGTH`): a tool-calling run re-sends
the whole conversation every turn, and Ollama cuts an over-long prompt silently, from the front,
where the instructions are.

**Tell the instance the same length** (#2840): `OYL_INSTANCE_ANALYSIS_MODEL_CONTEXT_TOKENS`, a whole
number from 2048 to 1048576. The agent then stops a write-up, with `out-of-context` and a sentence
saying the model cannot read that much at once, **before** a turn would pass it, so nothing is lost
silently; empty, and no turn is checked. The home Compose file sets both from this one variable,
16384 unless you say otherwise, so they cannot disagree. Measured on 2026-11-19 (Ollama 0.40.16): a
4 220-token prompt at a 1 024-token context was read as 1 027 tokens, with no error, and the system
prompt was gone. A write-up's first turn is 1 000 to 2 300 tokens, and a model that reasons may
then write 3 000 more in one turn, so 4 096 does not hold one write-up of a long ride; 16 384 holds
every ride of the scored set with room for its tools. Anything else turns analysis off with
`"code":"bad-context"`. It is `.env` only: the context is the model server's, which the app does
not set.

**The address rule** is the history index's (ADR 0040 D-6, `history/address.ts`): loopback,
`localhost`, a private, link-local, shared or unique-local address, or a single-label name such as a
Compose service. A public name and a `.local` name are refused when the configuration is read, and
analysis stays off. Where a name resolves to is checked again on **every** request, and the request
goes to the address that was checked. ⚠️ **Never publish Ollama's port, or point the tunnel at
it**: its API has no authentication.

| You see | It means |
|---|---|
| `"event":"analysis-model","state":"on"` at start | the model connection is ready. The model's name is not logged |
| `"event":"analysis-model","state":"off","code":"not-set"` | no address is set: analysis is off, and nothing else changes |
| `…"code":"not-local"` | the address was refused; standard error has the sentence (`instance: analysis is off: …`) |
| `…"code":"tls-by-name"` | an `https:` address by a name was refused: each request goes to the checked address, so a certificate issued to the name cannot verify. Use `http:` on the private network, or `https:` at the address itself |
| `…"code":"no-model"` | an address is set and no model is named: name the model you pulled |
| `…"code":"not-a-url"`, `"not-base-url"`, `"bad-model"`, `"bad-reasoning"`, `"bad-context"` | the setting is malformed; standard error says which |

**Setting it from the app** (#2609, ADR 0046's amendment of 2026-11-14). The owner — the athlete
of `OYL_INSTANCE_OWNER_KEY`, never the deputy — can set the local model's address, its name and its
reasoning tokens from the Operate area, sealed (`GET`, `POST` and `DELETE /v1/operate/analysis`;
`unavailable` without `OYL_INSTANCE_SECRET_KEY`). **While a field is set there, the database wins
over `.env` for that field**; a field it leaves unset is still the `.env` line's, so setting only the
model keeps `.env`'s address. A change applies **from the next job, with no restart**; a job already
running, a re-plan included, finishes on the model it started with. An address set in the app is
held to the rule above when it is saved — a name must resolve, then and there, to local addresses
only (`unresolved` or `not-local` otherwise), and nothing is saved when any field fails — and again
on every request. Every save is an entry in the operator log, `analysis_settings_set`, naming which
fields changed and never their values.

**Which sources riders are offered, and the switch for other riders.** The same settings say
whether the instance offers its local model and a hosted service at all (both, unless turned off),
and whether **riders other than you may use the local model: off by default, on an existing
instance as on a new one**. While it is off, another rider's local job — post-ride or re-plan — is
refused `local_unavailable` when it is started, and nothing is queued. With hosted turned off, every
hosted job and test question is refused `hosted_unavailable` — a job when it is started, before the
consent it names is checked, and again when it would run — before any key is read, and nothing is
deleted. A job already queued when a source is turned off is refused when it comes to run. A rider's hosted job still runs only on their own key, under their own consent naming the
endpoint; the switch does not change that.

**AI bots in a lap race (#2709, ADR 0071).** A rider may race bots whose tactics your **local**
model picks — never a hosted one — once they consent, naming this instance and the local model's
address. The switch for other riders gates it the same way. **Changing the local model's address
withdraws every rider's consent**: their next race asks again. One such race runs at a time on the
instance, and **while it runs, post-ride write-ups wait** (queued, not failed; one already running
is not stopped; re-plans do not wait). They start when the race ends, after 30 s with no tactics
request, or 2 hours after the race began, whichever is first.

**An AI pacer (#2712, ADR 0072; #2835, ADR 0083).** The same consent lets your **local** model
write for a rider's pacer during a solo ride: at the start and then about once every 30 to 60
seconds it is told what the pacer is doing
and writes one short line of encouragement, which the instance screens before it answers. It no
longer picks how the pacer rides: the rider's app does. It takes the same slot as an AI-bots race,
so while such a ride runs, post-ride write-ups wait, and an AI-bots race on the instance waits for
it. When a rider turns the AI pacer on in the ride menu, one short call loads the model ahead of
the ride; it takes no slot and holds up nothing. Nothing of it is kept on the instance.

**Back to `.env`.** Clear the settings from the app (`DELETE /v1/operate/analysis`), or on the host:

```
docker compose exec instance node src/operator/cli.ts analysis-settings clear
```

Every field then falls back: the model to `.env`, both sources to offered, the switch to off. The
switch alone can be set on the host too, which is how an instance with no `OYL_INSTANCE_OWNER_KEY`
turns it on: `node src/operator/cli.ts analysis-settings others on` (or `off`). Both are logged in
the operator log as the CLI's. Rolling the database back past migration 0043 removes the settings,
which is the same as clearing them.

| You see | It means |
|---|---|
| `"event":"analysis-model","state":"on","setIn":"app"` after a save, or at start | the settings from the app give a model; its name and address are not logged |
| `…"state":"off","code":"…","setIn":"app"` | the app's fields and `.env`'s together leave it off, for the code given (the table above) |

What the agent sends the model and what it may read is in
[`docs/architecture.md`](architecture.md) §"The analysis agent on the instance".

## A model for the side camera's pictures

A rider signed in to your instance can switch on, in their app, sending their side camera's
pictures here instead of having their tablet look at them (#1106;
[ADR 0050](adr/0050-side-camera-pictures-to-the-riders-instance-sealed.md)). Your instance then shows each picture to a model and answers where the model found
the rider's joints. **It takes no picture unless you name a model for them**:

```
OYL_INSTANCE_PICTURE_MODEL=<a model you pulled that reads images>
```

on the same server as the analysis model (`OYL_INSTANCE_ANALYSIS_MODEL_URL`, by the same address
rule). No model is recommended and none is named in this repository (ADR 0031 D-4), and the
analysis model is never used in its place: name one that reads images, and whose licence ADR 0031
D-2 admits. ⚠️ **Your model server's list is not a reliable "no"**: on 2026-10-12 an Ollama listed
one model with no `vision` capability, and that model read a picture (spike 0025 §8). To find out,
ask it. From a checkout of this repository, in `apps/instance`, `node
tools/side-picture-round-trip.ts --loopback --picture drawn --model-url http://localhost:11434/v1
--picture-model <name> --pictures 1` starts a throwaway instance on your machine, shows the model a
drawing of three shapes, and prints what it said under `answers`. **Nothing under `answers` means
the model did not take the picture**, whichever code is under `refused`: `model_without_pictures`
when its server's refusal is worded in a way this software recognises (one such sentence has been
seen from a real server), and `picture_model_failed` otherwise, which is also what a model that is
merely slow or broken gives.

**What your instance does with a picture, and what you must not make it do.** A picture arrives
sealed to your instance's key and signed by the rider's device; it is checked (a JPEG of at most
64 KiB, carrying no location or device metadata), shown to the model, and dropped when the answer
is sent. It is **not written anywhere**: not to the database, not to a file, not to the log, and
`operator backup` therefore holds none. The riders who switch this on were told so in those words,
with one more sentence: that whoever runs their instance controls that machine. ⚠️ **Do not turn on
request or prompt logging in your model server, or in anything in front of it**: a prompt here is
a photograph of a rider, and what your model server writes is outside what this software controls.

**It is sealed, or refused.** `POST /v1/camera/side-pose` is reached only inside `POST /v1/sealed`
— on an instance with no `OYL_INSTANCE_SECRET_KEY` too, which answers its other sealed routes in
plaintext and answers this one `sealed_required`. So an instance without the secret takes no
picture.

**A hosted model, on a rider's own key.** A rider who stored their own key (`POST
/v1/analysis/hosted/key`) may have your instance send their pictures on to that service instead,
after agreeing in their app to a sentence that names it. Your instance uses that rider's own key
and no other — never yours — and sends the service the picture and one fixed question.

| You see | It means |
|---|---|
| `"event":"picture-model","state":"on"` at start | a local model is named for pictures. Its name is not logged |
| `"event":"picture-model","state":"off","code":"not-set"` | none is named: a rider who asks for the local model is answered `pictures_off` |
| `…"code":"no-server"`, `"bad-model"` | `OYL_INSTANCE_PICTURE_MODEL` is set and unusable; standard error says why (`instance: pictures are off: …`) |
| a rider reports *"The model answered that it does not take pictures"* | the model's server refused the picture (`model_without_pictures`): name a model that reads images |
| a rider's pictures are refused `rate_limited` | one of theirs was still with the model, their session passed 120 sealed requests a minute, or they have held the local picture model for half of this clock hour (#2175; a hosted model on their own key is not counted). The app sends at most one a second, waits longer after each refusal, up to 30 s, and counts the refused pictures on its screen |

## Road routing

A rider's route planner draws straight lines between their waypoints unless their instance runs a
routing engine (#2008; [ADR 0010](adr/0010-map-tiles-and-routing.md) D-4). With one, each leg
follows roads by bicycle, and the planner shows its length, its surface and the climbing along it.
**It is optional**: with it off, a rider loses the roads and nothing else, as a rider with no
instance does (ADR 0036 D-3).

The engine is Valhalla (MIT), in the home deployment's `compose.yaml` as two services behind
their own profiles, so `deploy.sh` starts neither:

1. **Build the graph, once** — and again whenever the map should be newer. Put an OpenStreetMap
   extract (`.osm.pbf`) for your area on this machine (Geofabrik publishes one per US state), and
   name it in `.env`, then build. Stop `routing` first if it is running: the build replaces the
   graph it reads.

   ```
   OYL_ROUTING_PBF=/path/to/your-area-latest.osm.pbf
   ```
   ```
   docker compose --profile routing-build run --rm routing-build
   ```

   It builds Valhalla's tiles, downloads the terrain tiles covering them, builds the tiles again
   with their heights, and prints how long each step took, the most memory the build held and the
   disk it used. `OYL_ROUTING_THREADS` (4 when empty) is how many threads it uses.
2. **Run it**: add `routing` to `COMPOSE_PROFILES` in `.env`, set
   `OYL_INSTANCE_ROUTING_URL=http://routing:8002`, and run `deploy.sh` again.

**What one state cost on the development Mac** (Apple M4 Pro, Docker Desktop's VM at 12 CPUs and
3.8 GiB, 8 threads, 2026-11-24): a 22.3 MB extract built in **11 s** (tiles 4 s, terrain 3 s,
tiles with heights 4 s), held at most **755 MiB**, and left **133 MiB** on disk, 74 MiB of it
heights. The running engine held 35 MiB, and answered a 13 km route in 1 to 3 ms. That is one
small state on one machine, not a figure for a large one: the whole-US extract is 12.2 GB, 550
times this one, and was not built (#53 holds the record).

**What your instance does with a route.** A request arrives sealed to your instance's key and
signed by the rider's device, is answered from the engine, and is not written anywhere: not to the
database, a file or the log. The log line says how a call went and how long it took
(`"event":"routing-call"`), never where. The rider's app sends no waypoint inside one of their
privacy zones. ⚠️ **Do not publish the engine's port, or put it behind a remote path**: its API has
no authentication and answers anything about any place; your instance is the only thing that
should reach it. ⚠️ **Do not turn on Valhalla's own request logging**: a request is the places a
rider means to ride.

**It is sealed, or refused**, as the picture route is: `POST /v1/routing/route` and `POST
/v1/routing/heights` are reached only inside `POST /v1/sealed`, on an instance with no
`OYL_INSTANCE_SECRET_KEY` too, which therefore offers no routing. A rider may ask for 120 routes
and 30 height profiles a minute.

**The data, and the notices that travel with it.** The graph is derived from OpenStreetMap
(ODbL; [`docs/odbl.md`](odbl.md)): the app already credits OpenStreetMap on its map. The heights are
Tilezen's terrain tiles, downloaded by `valhalla_build_elevation` from their public bucket for the
graph's area; in the United States their source is the USGS 3D Elevation Program
(*"3DEP data courtesy of the U.S. Geological Survey"*), with SRTM and GMTED2010 (*"… data courtesy
of the U.S. Geological Survey"*) elsewhere and other national datasets beyond, each named in
Tilezen's own attribution list. A route records the dataset its heights came from.

| You see | It means |
|---|---|
| `"event":"routing","state":"on"` at start | an engine is named. Its address is not logged |
| `"event":"routing","state":"off","code":"not-set"` | none is named: a rider's leg is answered `routing_off` and stays a straight line |
| `…"code":"not-a-url"`, `"not-origin"`, `"not-local"`, `"tls-by-name"` | `OYL_INSTANCE_ROUTING_URL` is set and refused; standard error says why (`instance: routing is off: …`) |
| `"event":"routing-call","state":"unreachable"` | the engine did not answer: is the `routing` service running, and was the graph built? |
| `"event":"routing-call","state":"no-route"` | no road joins a rider's two waypoints, or one is off the graph's area |

## Analysis jobs

A rider's device asks the instance to write a ride up as a **job** (#1095,
[ADR 0046](adr/0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md) D-11): the
request answers at once, the instance's one worker runs the agent over the model, and the device
follows the job's progress on a stream it can reconnect to. Every job route is reached only sealed
(ADR 0047 D-7), so on an instance without `OYL_INSTANCE_SECRET_KEY` they answer in plaintext, and
through the tunnel that means readable at Cloudflare's edge: set the secret before you let other
riders analyse.

**Off unless there is a model.** With no analysis model and no hosted key held, every start answers
`analysis_off` (503) and nothing else changes; the instance starts and serves as usual.

**A re-plan during a workout ride** (ADR 0048) is a job of the same table. ⚠️ **The trainer
rule: no model output sets a target.** A re-plan's model answers one word from a closed list — a
move and a reason, or *keep* — and on a model on this machine its answer is held to a JSON Schema of
exactly those lists (#2841), so it cannot write a watt, a share or a sentence; the instance reads it
again and copies nothing else. The rider's device alone turns that word into a target, inside its
own bounds — +5 % a move, +10 % in total, never above the workout's own peak, and one press to undo
(`@onyourleft/domain` §`validateProposal`) — and nothing on the instance can reach a trainer.

As a workout ride with re-plans on starts, the device asks `POST /v1/analysis/replans/warm`, and the
instance sends the model one call shaped as a re-plan's first, about a fixed workout nobody rode, so
the ride's first re-plan does not wait for the model to load: measured on the owner's box, a
re-plan took 14.6 s with the model unloaded and 2.3 to 3.7 s with it loaded. It sends nothing of
the rider's, runs no tool and keeps nothing, at most six an hour a rider. A re-plan's budgets
were measured the same day (`apps/instance/tools/replan-measure.ts`): 4 turns, 3 tool calls,
45 s, 16 000 tokens and 128 an answer.

**Refusing hosted re-plans: `OYL_INSTANCE_REFUSE_HOSTED_REPLANS`** (`off` by default, #3992). The
app asks only for a re-plan on this machine's model, but the API also takes `instance-hosted` on a
rider's own key, so another client could send a re-plan's blocks to the service that rider named.
On, every re-plan and warm-up that names `instance-hosted` is refused `hosted_unavailable` before
any setting, consent or key is read, and nothing is queued. Write-ups are not touched. The hosted
deploy (`deploy/vps/compose.yaml`) sets it on, because its privacy pages say a re-plan never goes
to a hosted service; turning it off there needs those pages changed in the same step.

**What is kept, and for how long.**

| What | Kept until |
|---|---|
| The job row: whose it is, its source, its status, when it was made and ended, and why it failed | seven days after the job ended (the owner's Q5 ruling), deleted by the hourly sweep, **unless it holds a write-up**: that row stays with it |
| The ride input the device sent: numbers and the input's own words, never a coordinate, date, name or picture | with the job row |
| The job's events: progress (a step, or a tool by name), each screened section, withdrawals, the result | the device acknowledges the write-up, or seven days after the job ended. A job that did not succeed keeps no section's text from the moment it ends |
| The write-up itself | kept (ADR 0046 D-12, the owner's ruling 8) so another device can read it, erased with the account, and included in the account export as `analysisResults` |

A job that is still queued or running when the instance stops — a restart, an upgrade, a power cut —
is ended `failed` with the failure `interrupted` at the next start, and is **never run again**: the
rider asks again if they still want it. Each athlete may have one job queued or running at a time,
and may start twelve an hour. There is one worker for the whole instance, so a job waits behind
another athlete's, for up to the agent's run budget.

**What the log says.** One line per change of status, `"event":"analysis-job"` with `state` (and
`code`, the failure, when it failed). A write-up's last line also says what its run came to
(#2840): `turns` (model turns), `toolCalls`, `toolsUsed` (how many of the tools), `tokensIn` and
`tokensOut` (as the model server reported them, or the instance's estimate where it reported
none) and `ms`, whole numbers all. Never a job's id, its input, a tool name or any of the
write-up.

**How it is erased.** Erasing an account (`DELETE /v1/account`) deletes every job and event of the
athlete with everything else of theirs. Rolling the database back past migration 0020 drops both
tables, rows and all.

**The heartbeat.** A quiet stream writes a comment every 25 s so Cloudflare's tunnel (which cuts a
response it has seen nothing of for 100–125 s) keeps it open. `OYL_INSTANCE_ANALYSIS_HEARTBEAT_MS`
changes it — up to 60000; `0` sends none, **only** to measure the tunnel cutting a stream that has
none (#1105), never to run with.

## A hosted model key

Besides a model on the box, a hosted, OpenAI-compatible model service may analyse a ride — **on the
rider's own key, and nobody else's** (#1097, #1199,
[ADR 0046](adr/0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md) D-9 as the owner
ruled it on 2026-10-09: *"Operator key is not shared with riders. If it is hosted they need to bring
their own key."* D-9's Share mode, and with it the operator's switch for other riders, is
withdrawn). A hosted job runs only when all of these hold, and is refused `hosted_unavailable`, with
nothing sent, otherwise:

- the rider's device asked for the hosted source for that job — the source is chosen per job, never
  by the instance;
- the rider's own consent is recorded on the instance and names the **origin** their key goes to
  (ADR 0046 Q10), checked before the key is read. Storing a key at another origin withdraws it; a key
  rotated at the same origin keeps it;
- the rider holds a key of their own: one they stored from the app (`POST /v1/analysis/hosted/key`,
  sealed only), or — for you alone — the key `model-key set` holds for you;
- the rider's masking item can be read (#1101): everything sent is masked first.

**A rider's own key** is encrypted under `OYL_INSTANCE_SECRET_KEY` exactly as yours is, one per
rider, erased with their account and named in their export only as `"a hosted model key is held"`,
beside `hostedConsent` (the origin and when). An instance with no secret refuses to store one. ⚠️
**You could technically read a key a rider stores here** — the secret is yours — and the app is to
tell the rider so (ruling 5, in #1104's wording). Since #1251 the app does: a rider stores, removes
and agrees on the Instance screen, under *A hosted model service, on your own key*, and the sentence
is beside the key box.

**The test question.** A rider who has stored a key and agreed can press *Send a test question*
(`POST /v1/analysis/hosted/test`, sealed only). Your instance sends the service two fixed sentences
on the rider's key — no ride, nothing the rider wrote — and tells the app only whether it answered.
It passes the same checks as a job, so it sends nothing where a job would be refused. It is an
outbound request from your machine to an address a rider chose, as every hosted job is. Since #1796
stopping the instance ends a test question that is out at once, rather than leaving it for its 30 s.

**A hosted job names its service** (#1796). The app sends the origin of the service it showed the
rider beside the press, and your instance refuses the job (`validation_failed` on `endpoint`) unless
the rider's recorded consent names that origin, so a key replaced on the rider's other device never
sends a ride to a service the pressing device did not name.

**Yours is held for you, the operator, and for nobody else.** The instance also hosts group rides
and races, so it has other riders, and holding a key changes nothing about them: they register and
ride as before. The owner's ruling 5 on #1092 *"REPLACES ruling 3's 'single-rider only'"*. The key is
held for the operator, who is, in the owner's Q9 ruling, *"the athlete whose device holds
`OYL_INSTANCE_OWNER_KEY`, the key that already makes them moderator"*: `model-key set` looks that
athlete up, and is refused when the variable is unset or your device has not signed in to this
instance yet. It serves your own jobs only — an operator using their own key for their own account
is a rider bringing their own key — and only once your own consent naming its origin is recorded. A
key you store from the app replaces it for your jobs.

**The key stays with the athlete it was set for.** It is stored against your athlete, not against
the variable. If you change `OYL_INSTANCE_OWNER_KEY` to another athlete's device key, or your device
key is revoked, the key does not move: run `model-key clear`, then `model-key set` again as the new
operator. The job engine does not look the operator up again at job time (#1199 decided it: the key
is that athlete's own). Erasing your account (`DELETE /v1/account`) erases the key with it. Your
account export says only `"hostedModelKey": "a hosted model key is held"`; another rider's says
`null` unless they stored one of their own.

**Metering the operator's key** (#3513, ADR 0105 D-6.4). Leave this off on your own instance: it is
for the project's hosted instance, whose operator's key the project pays for. Setting
`OYL_INSTANCE_AI_SPEND_CEILING` turns it on (`.env.example` lists the seven settings). A hosted job on
the operator's key — never a rider's own key, never a local model — is then admitted only if its
worst case fits: its token wall (40,000 for a write-up, 16,000 for a re-plan) with every token at the
higher of `OYL_INSTANCE_AI_INPUT_PRICE` and `OYL_INSTANCE_AI_OUTPUT_PRICE`. In one transaction it is
reserved against what is left of the month's ceiling after `OYL_INSTANCE_HOSTING_BILL` and counted in
the rider's quota: a new account's free write-ups (given once), a paying rider's write-ups a month,
or the month's re-plans. A job that would pass either is refused `hosted_quota_used` or
`hosted_ceiling_reached` before it is queued and before any key is read. When the job ends, its
reservation settles to the tokens it reported, and the rest is released; a job that sent nothing
gives everything back, and one whose spend cannot be known is settled at an estimate (below). **With
the ceiling set, an unset quota is zero**, and a price of `0` stops the instance starting. Whose key
a job runs on is decided in one place (`hosted-key.ts` §`jobKeyHolder`) for the admission and the
run alike, and at run time the operator's key is opened only for a job that holds a reservation on
it. The reservations and counters are in the database (migration 0060), so a restart keeps them. A
new account's free write-ups follow the rider's confirmed recovery addresses as well as the account
([#3987](https://github.com/openzigs/onyourleft/issues/3987), migration 0065): the instance keeps an
HMAC of each address that used one, under a key it makes in the database the first time, with the
count and nothing else, and erasing the account leaves that row, so registering again with the same
address gives none back. An open reservation holds the fingerprint of an address cleared mid-job
until the job settles. `OYL_INSTANCE_AI_RIDE_MINUTES_PER_MONTH`
([#4004](https://github.com/openzigs/onyourleft/issues/4004)) is the monthly minutes of the AI pacer
and AI bots on the operator's key, read only with Share mode on (below): each of their calls is
admitted on its own, reserving its worst case (a 32,888-token wall), counting the minute it falls in
once (migration 0062), and settled as soon as it answers. Unset or `0`, neither runs on the
operator's key. A call is never run on it unmetered: on an instance that meters nothing, it is
refused. `GET /v1/analysis/hosted` tells each rider whose jobs run on the operator's key what they
have left (`allowance`; `null` for anybody else), which the app shows in the Instance screen's
hosted section ([#4319](https://github.com/openzigs/onyourleft/issues/4319)), and `/metrics` carries
the month's figures as `oyl_hosted_ai_*`, with no rider in them.

**What is estimated** ([#5167](https://github.com/openzigs/onyourleft/issues/5167)). The model service
may bill a call it never answered. So a call that was sent and gave no figure for what it read and
wrote (it timed out, the connection dropped, the service answered with an error not named below, or
the answer left the figures out) is never settled at nothing. The job it belongs to, and every
re-plan, every job a restart interrupted and every job the rider cancelled after it started, is
settled at the whole worst case it reserved, or at the most its calls can have been billed where
that is more: a token for every byte sent, and the whole of the answer's limit. Only a call the
service did no work for is settled at zero: one that never left the instance, one whose connection
was never made (refused, or a name that does not resolve), and one the service refused with `401`
(the key), `402` (no credit), `403` (not allowed) or `429` (too many requests). So a wrong key does
not use up the month. The rider's own count is kept for these, so a rider who has calls refused on
purpose runs out of them; of the calls that were sent, only a first one refused for want of credit
on the shared key gives its write-up back. `oyl_hosted_ai_estimated_dollars` on `/metrics` is how
much of `oyl_hosted_ai_spent_dollars` is such an estimate (migration 0077); it counts from the day
you update to this version. An estimate is high rather than low, so the month may read more than
your bill, and hosted jobs may stop a little before the ceiling.

**How far the ceiling can be passed.** A job whose calls all give their figures stays within what it
reserved, or passes it by a little where its last call reads more tokens than expected. If your
model service leaves the figures out, a job stops once what it may have cost reaches its
reservation, so each job open when the month is nearly full can be recorded above its reservation by
one call at most. On such a service a write-up that looks several things up may end with no text:
choose one that reports what each call read and wrote. **Set a monthly spending limit at the model
service as well**: this instance counts what it was told and what it estimates, and only the service
knows what it billed.

**What one rider may keep and make** ([#4318](https://github.com/openzigs/onyourleft/issues/4318),
ADR 0105 D-3.3). Leave all three empty on your own instance: empty is no limit, and `0` stops the
instance starting. `OYL_INSTANCE_STORAGE_PER_RIDER_MB` is what one rider's synced rides (each
original file and signed record) and items (write-ups, notes, goals, documents) may hold, in
megabytes of a million bytes; `OYL_INSTANCE_RIDES_PER_MONTH` the rides one rider may sync in a UTC
calendar month, counted from the rides they hold that arrived in it; `OYL_INSTANCE_ROOMS_PER_DAY` the
rooms one rider may make in any 24 hours, private and public together. Each is counted in the
transaction that writes, so two requests at once cannot each see room for one more. An upload or a
room past one is refused with its own code (`storage_limit_reached`, `ride_limit_reached`,
`room_limit_reached`) and **nothing is written and nothing is removed** (ADR 0105 D-3.4): every ride
the rider synced before stays, the device keeps its copy and sends it again later, a ride already
held answers as the duplicate it is, the masking guard every hosted job needs is always taken, and
deleting, reading and exporting are never refused. A ride's
file size is recorded with it (migration 0067); a ride synced before that is measured from its file
the first time an instance with a storage limit counts that rider; one whose file is gone is
recorded as holding nothing. The count leaves out a rider's tombstones (deleted items), the derived
history index, analysis job rows and room routes: each is small or capped elsewhere.

**Extra request fields on the shared key**
([#4002](https://github.com/openzigs/onyourleft/issues/4002)). `OYL_INSTANCE_SHARED_MODEL_REQUEST` is
one JSON object whose fields are added to every request sent on the operator's key in Share mode
(below): write-ups, the AI pacer and the AI bots, the operator's own included. It is never added to a
request on a rider's own key or to a local model. It takes `provider` and `reasoning` and no other
field, each a JSON object, at most 2,048 characters in all. What goes in them is your model service's
own, and this project does not check it: read its documentation, and check there that it took them. The
shape, with made-up options:

```
OYL_INSTANCE_SHARED_MODEL_REQUEST='{"provider":{"some_option":"value"},"reasoning":{"some_option":"value"}}'
```

The model, the messages, the tools, the token limit and the key cannot be set here. The instance
**refuses to start** on anything else, naming the setting and the reason and never what it held, and
on a value set while Share mode is off. It is sent as it is written, so never put a key in it. A
change needs a restart. Nothing set here raises a call's token limit, and a request for more reasoning
is not in the worst case the ceiling reserves: the settled spend shows what it cost.

The AI bots' answers are bounded at 48 tokens and the pacer's at 120. A model that reasons first can
spend all of that and answer nothing: the call is billed and settled to what it used, the bots ride
their own tactics and the pacer says nothing, and the device asks again. If your log shows
`tactics-call` lines with `state` `invalid` and `tokensOut` near 48, turn reasoning off in the setting
above, or use a model that does not reason first. The operator's key has no reasoning allowance to
raise the bound with. A write-up needs none: it asks again once, with room to reason. The setting is
one value for every call on the shared key, so turning reasoning off turns it off for write-ups too:
ask for a few and read them before you open the instance to riders.

**When the shared key has no credit left** (#4002). A model service answers `402`. The request was
sent, so a write-up or re-plan ends as refused by the model server, and a pacer or bot call as one
that gave no answer. The call is settled at zero, since nothing was run; a write-up refused before
any of it was answered gives its count back, and a minute of the pacer or bots already counted is
not given back. The instance writes one `hosted-ai-no-credit` line, with nothing of the rider's in
it, adds one to `oyl_hosted_ai_no_credit_total` on `/metrics`, and pauses that kind of call on the
shared key for 5 minutes: write-ups, re-plans, and the pacer and bots together are three kinds, each
paused on its own, because a service may refuse a large request and still run a small one. In a
pause nothing of that kind is sent: a new one is not admitted, and a job already queued is checked
again before the key is opened and ends there. Those are told that the service is not available to
them now, and on that the device stops asking for the pacer, the bots and re-plans for the rest of
the ride. After it, one call goes through as a trial, the first one that is admitted within its
rider's own allowance, while the others are still refused: if it is answered the kind is open again,
if it is refused `402` the pause starts over, and if it ends any other way the next one asked is the
trial. So with the balance still empty each kind has at most one `402` every 5 minutes, and at most
one write-up that was sent gives its count back in that time, whoever asks. After you add credit it
starts again by itself.

**Share mode, on the project's hosted instance only** (#3512, ADR 0105 D-6). There, and only
there, the operator's key may serve other riders: `OYL_INSTANCE_HOSTED=true` declares the hosted
instance, and `OYL_INSTANCE_SHARED_MODEL=on` turns Share mode on. Set anywhere else, or without
`OYL_INSTANCE_AI_SPEND_CEILING`, the instance refuses to start: whether a self-hoster may share
their key is ADR 0105 Q3, still open. With it on, a rider with no key of their own reads your key's
service as `instance-shared`, and their write-up runs on it only once their **own** consent names
that service, behind their own masking guard, and within the allowance above. Nobody holds the paid
entitlement while checkout is closed, so that means a new account's free write-ups. A key of their
own still takes its place, and is never metered. Setting your key at **another origin**, or clearing
it with `operator model-key clear`, withdraws every consent to the old one of every rider with no key
of their own and deletes their masking lists; rotating it at the same origin withdraws nothing.
Setting it **for the first time**, or at a new origin, withdraws the same way every consent to that
origin of every rider with no key of their own but yours, on any instance, Share mode or not: none
was given while your key was on offer there. With Share mode off such a consent could serve no job,
so withdrawing it sends nothing anywhere; it costs a rider who agreed before storing a key of their
own at that origin one more agreement when they do. It runs on every instance because `operator
model-key set` runs apart from the instance and is not told whether Share mode is on, and so that a
consent given before your key was on offer is never there to read when Share mode is later turned on
(#4032). Setting it again at the same origin **for another
athlete** (the owner key changed) withdraws the former holder's consent, unless they hold a key of
their own (#3991). Each start with Share mode on withdraws every consent to your key's origin of a
rider with no key of their own, but yours, that was not given to the shared key, with their masking
list, so turning Share mode on over a key already set carries none of them over (#3991). That
withdrawal is tidying: a job runs on your key for anybody but you only on a consent given to the
shared key at its origin, so a start whose withdrawal fails lets no other consent through. A
rider who removes a key of their own and falls back to the shared key loses the consent they gave to
their own key's service, and is asked for the shared consent; one who stores a key of their own
loses a consent they gave to the shared key, at its origin too, and is asked again under the words
for a key of their own (#4032), and is asked for the shared consent again if they later fall back to it. Riders read only the shared key's
origin and model, never its full URL. The test question never runs on the shared key, and a
side-camera picture never goes on it. **Leave `OYL_INSTANCE_HOSTED` empty on any other instance.**

**The secret.** The key is encrypted at rest with AES-256-GCM under `OYL_INSTANCE_SECRET_KEY`, 32
bytes of base64. On the home deployment the instance makes it on its first start
([The instance's secrets](#the-instances-secrets)). Making it yourself is **optional, for an
existing install** or a deployment with no secrets folder: make it once and keep it in the
deployment's `.env`, beside nothing else:

```
openssl rand -base64 32
```

Every write draws a fresh nonce, and the athlete, the URL and the model are bound into the
encryption, so an edited URL in the database makes the key unreadable rather than sending it
somewhere new, and an edited athlete makes it unreadable rather than somebody else's. The server and
the operator's commands both read the variable; a value that is not 32 bytes of base64 stops the
server starting.

```
printf '%s' "$KEY" | node src/operator/cli.ts model-key set --url https://… --model <name>
node src/operator/cli.ts model-key status    # url, model, "a key is held", whether this secret opens it
node src/operator/cli.ts model-key clear
```

On the home deployment (#807) the variable goes in the `.env` beside `compose.yaml`
(`instance.env.example` lists it), and `compose.yaml` hands it to the `instance` service and to no
other: the `backup` service never sees it. Run the commands in that service, with `-T` so the key
reaches standard input through the pipe:

```
printf '%s' "$KEY" | docker compose run --rm --no-deps -T instance node src/operator/cli.ts model-key set --url https://… --model <name>
docker compose run --rm --no-deps -T instance node src/operator/cli.ts model-key status
```

`set` reads the key from **standard input and nowhere else**: a key given as an argument is refused,
because `ps` and a shell's history would show it. The URL must be `https:`, with no user name,
query or fragment; it is the only host the hosted model may reach. The key is never logged, never
in `/metrics`, never in an error and never in `status`.

**What a backup holds.** `operator backup` copies the database with `VACUUM INTO`, so a snapshot
holds the key's **ciphertext only**. Keep the secret out of the backup's destination: a snapshot and
its secret together are the key. A snapshot restored onto a box with a different secret — or none —
leaves the key unreadable, and the instance says so and carries on with its local model, or none:

| You see | It means |
|---|---|
| `"event":"hosted-model-key","state":"none"` | no key is held |
| `…"state":"held"` | a key is held and this secret opens it |
| `…"state":"unreadable","hostedKeyProblem":"the hosted key cannot be read with this secret"` | restored under another secret: set the key again, or put the old secret back |
| `…"state":"no-secret"` | a key is held and `OYL_INSTANCE_SECRET_KEY` is not set |

**What clearing leaves.** `model-key clear`, replacing a key with `set`, and erasing the account all
run with SQLite's `secure_delete` on, so the old ciphertext is overwritten with zeros in the
database file rather than left in a free page, and then checkpoint and truncate the write-ahead log,
which held copies of the old pages. Since #1796 every sync delete does the same — a rider's masking
list when they withdraw, a ride, a note — because an item can hold a place. Since #1944 so does every
sync write that **replaces** a held item with a different one, of any kind: the app sends its
masking list again before every hosted job, so a privacy zone the rider removed is scrubbed from the
file and the log by the next job. The cost is one truncating checkpoint per replaced item, which
can wait up to the busy timeout (5 s) while another connection reads; a first write, a write of an
unchanged item and a write over a deleted one replace no body and pay nothing. ⚠️ Two copies are beyond that: **a snapshot taken while the key
was held** still holds its ciphertext, and opens with the secret, so delete those snapshots or
rotate the secret; and if another connection (the running server, when the command is run beside it) is reading at
that moment, the truncation does not happen and the log's old pages stay until SQLite next writes
the log over from its start. Neither is the key in clear.

**Rotating the secret.** There is no re-encryption command, because the key itself is the thing to
re-enter: stop the instance, set the new `OYL_INSTANCE_SECRET_KEY`, run `model-key set` again with
the key (which seals it under the new secret), and start the instance. Snapshots taken before then
need the old secret to read their key; the rest of a snapshot needs no secret at all.

## The instance's secrets

[#2781](https://github.com/openzigs/onyourleft/issues/2781), ADR 0080 D-4. A fresh install needs no
`openssl` and no `.env` edit for its secrets.

- **Made on the first start.** With `OYL_INSTANCE_SECRETS_DIR` set (the home compose file sets it
  to `/run/secrets/onyourleft`, the `secrets/` folder beside `compose.yaml`), a secret that `.env`
  leaves empty is made there on the first start: `OYL_INSTANCE_SECRET_KEY` in
  `secrets/instance-secret-key`, and, with metrics on, `OYL_INSTANCE_METRICS_TOKEN` in
  `secrets/metrics-token`. Each is 32 random bytes, written whole and owner-only (`0600`). Every
  later start reads the same file and never makes another, and the operator's commands read it
  too.
- **`.env` wins.** A secret set in `.env` is used, and no file is read or written for it, so an
  existing install is unchanged. Making a secret yourself with `openssl` is optional, for an
  existing install.
- **Never in the data volume.** The `backup` service copies the database and the blobs off the
  box. A snapshot holds the instance's keys wrapped under the secret, so a copy with the secret
  beside it would be the instance's identity. The instance refuses to start if
  `OYL_INSTANCE_SECRETS_DIR` is inside the database's folder or the blobs. Only the `instance`
  service mounts `secrets/`, and since #2781 it mounts it writable; `backup`, `migrate` and
  `tunnel` do not mount it.
- **Owner-only, or no start.** A file that others than its owner can read stops the instance, with
  a line that names the file and never its content. Make it `chmod 600` and start again. On Linux
  the folder must be writable by uid 1000, the image's user: `sudo chown 1000 secrets`, once, before
  the first start (not on macOS or Windows, where Docker Desktop maps the owner itself). A release
  bundle ships the folder, empty and owner-only, and `deploy.sh` makes a missing one, because a
  folder Docker makes is owned by root, which the instance cannot write
  ([#2818](https://github.com/openzigs/onyourleft/issues/2818)).
- ⚠️ **A folder that keeps no permission bits.** A Windows folder bind-mounted by Docker Desktop may
  report every file as readable by everyone. The instance checks a file that looks open against a
  probe it makes `0600` in the same folder. If the probe looks open too, the folder cannot show
  permissions: the instance starts, and logs `"event":"secret",…,"permissions":"not-kept"`. There,
  the folder's own access on the host is what keeps the secret: keep `secrets/` in your own user
  folder, not one shared with other accounts. **Not measured on Windows yet** (#2781): until it is,
  read that log line after the first start on a Windows machine.
- **The log says where each came from**, and never what it is:

  | You see | It means |
  |---|---|
  | `"event":"secret","variable":"OYL_INSTANCE_SECRET_KEY","from":"generated"` | this start made it |
  | `…"from":"file"` | read from the file an earlier start made |

- **The emergency kit.** Once you are signed in to the admin pages **on the server machine**
  ([below](#admin-pages-on-the-server-machine)) with a passkey, the Keys
  page offers **Download the emergency kit**. It is one text file holding each secret read from
  `secrets/`, the `OYL_INSTANCE_ORIGIN` they are bound to, and the instance card. It asks your
  passkey again, writes `emergency_kit_downloaded` to the operator log, and is never offered
  through the tunnel, where its address answers as if there were no such page. Keep it in a
  password manager or on paper, **never beside the backups**. With it, a backup can be restored on
  a new machine and every device keeps trusting the instance. Without it, a restore makes new keys
  and every device has to pin again. A secret set in `.env` is not in the kit: `.env` is your copy
  of it.
- **Restoring with the kit.** On the new machine, put each secret alone in its file in `secrets/`
  (or in `.env`), set the same `OYL_INSTANCE_ORIGIN`, then [restore](#restore) the backup.
- ⚠️ **Rolling back to an image from before #2781** starts with no secret if the secret is only in
  `secrets/`, because that image reads `.env` alone: no instance keys, no sealed routes. Copy the
  secret into `.env` before rolling back that far.
- **The setup page offers the kit once** per setup session, with no passkey (ADR 0080 D-4,
  [The first-run setup page](#the-first-run-setup-page)), and writes `emergency_kit_downloaded` from
  the source `setup`. **A secret this start made** is a `secret_generated` entry from the source
  `start` (#2784's migration 0048), naming which secret and never its value.

## Where secrets live

[#3724](https://github.com/openzigs/onyourleft/issues/3724). A hosted setup creates many
credentials: provider API tokens, MCP server keys, the B2 application key, the restic password, the
instance secret key, the metrics token, ping URLs, the ntfy topic, the Resend key and SSH keys. None
of them goes in this repository, and a pushed commit is permanent whatever a later commit deletes.

- **On the box**, in its secrets directory (`secrets/` beside `compose.yaml`; for the VPS deploy,
  `apps/instance/deploy/vps/secrets/`), each in its own owner-only file.
- **In the owner's password manager**, so losing the box loses no credential.
- **MCP credentials go in the user-scope Claude config**, outside the repository, never in the
  project's `.mcp.json`.
- **Git refuses the rest.** `.gitignore` ignores the MCP configs (`.mcp.json` at any depth,
  `mcp.json` under `.cursor/` and `.vscode/`, `.claude.json`), `*.pem`, `*.ppk`, SSH keys
  (`id_rsa*`, `id_dsa*`, `id_ecdsa*`, `id_ed25519*`, `*_ed25519`; a `.pub` only outside the deploy), any `*.env`
  or `.env.*`, every deploy's `secrets/` and `.deployed`, restic's password file under its usual
  names, `rclone.conf`, the B2 CLI's account file, `*.tfstate*`, `*.tfvars`, `*.tfvars.json`,
  `.dev.vars`, `.netrc`; since [#3726](https://github.com/openzigs/onyourleft/issues/3726) also
  setup, drill and check logs (`setup-log.txt`, `setup-log-*.txt`, `setup-log-*.md`,
  `*.setup-log`, `drill-*.txt`, `*.check.log`), `*.token`, `grafana-*.json` exports, the deploy's
  `known_hosts`, `ssh_config` and `*.pub`, Caddy's `caddy_data/` and `caddy_config/`,
  `tailscaled.state` and exported Tailscale policy files; a `.bak` or `~` backup of any of them;
  and anything under a directory with one of those names. A committed template holds
  placeholders only, and only these names are allowed: `*.env.example` (`instance.env.example`),
  `.mcp.json.example`, `restic-password*.example` and `*.tfstate*.example`. Nothing under a
  `secrets/` directory is ever a template. The list is `scripts/hosted-secret-paths.txt`.
- **Three checks hold it, in any letter case.** `scripts/check-repo-rules.sh` rule `REL003` fails
  the build if any such path is **tracked**, so a `git add -f` past the ignore is still caught. CI
  also fails if **any commit** of a pull request adds one, even a commit a later one undid, because
  the history is published too. And the tracked hooks refuse it before it leaves your machine: run
  `git config core.hooksPath .githooks` once in your clone, and a commit or a push that adds such a
  path is refused. The hooks refuse a real deployment value (`REL004`, below) the same way. If one reaches a pushed commit anyway, treat the credential as leaked and rotate
  it.
- **No value from the real deployment goes in a template.** `apps/instance/deploy/`,
  `docs/self-hosting/`, this guide, `docs/agents/`, `.github/` and the files directly inside
  `apps/instance/` are host-neutral: rule `REL004` fails on a public IP address, a healthchecks
  ping URL, an ntfy.sh topic, a `*.ts.net` or `*.grafana.net` name, a Backblaze or Resend key, or
  the project's real hostname there, and on that hostname anywhere in source and tests. The one
  exception is the hosted instance's card the app compiles in, `apps/web/hosted-instance.card`:
  the hostname is admitted there on the file's one card line, when that line is a well-formed card,
  and nowhere else in it (#3965). The rule checks that line's shape and keeps deployment values out
  of every other line and file, but **it does not check which host the card names** (#3978). What
  does is the release step in `apps/mobile/RELEASE.md` §8 (#3510), which compares the committed card
  with the one the live box itself prints before every release build, and the app, which refuses a
  card whose key does not match the instance's loudly (ADR 0047 D-6). A file
  there that is not plain UTF-8 text (UTF-16, as a PowerShell `>` writes it, or any file with a NUL
  byte) is refused too, because no pattern can read it. Write a
  placeholder (`<machine>`, `${TS_CERT_DOMAIN}`, `your-tailnet`). Pipe a pull request's text
  through the same patterns with
  `gh pr view N --json title,body,comments,reviews,commits | bash scripts/check-pr-text.sh`
  (the title, reviews and commit messages are as public as the body); inline review comments come from
  `gh api repos/openzigs/onyourleft/pulls/N/comments --jq '.[].body'`, piped the same way
  (`.body` only: each comment's `diff_hunk` quotes the diff, which `REL004` already reads).
- **One key-shaped item may be committed: the public release-signing key's fingerprint**, the trust
  anchor a self-hoster checks a release with (`git verify-tag`). It is public by design, and no
  `REL004` pattern matches it. The key itself, as a `*.pub` file under the deploy, is still refused.

## The instance's keys

An instance holds two long-term keys of its own (#1189,
[ADR 0047](adr/0047-end-to-end-encryption-between-the-app-and-its-instance.md) D-4, D-5): an
**identity** key (Ed25519), which riders' devices pin and which only signs, and an **encryption**
key (X25519), which devices seal requests to. The encryption key is published only inside a
statement the identity key signs, at `GET /v1/instance/keys`. Devices seal requests to it at
`POST /v1/sealed` (#1191, below); the app's pin is #1190.

**They need `OYL_INSTANCE_SECRET_KEY`**, the same secret a hosted model key uses (above) — never a
second one — and `OYL_INSTANCE_ORIGIN`, which they are bound to. Both private halves are stored in
the database wrapped with AES-256-GCM under a key derived from the secret, so a backup holds them as
ciphertext only, and a restore keeps every device's pin. **With no secret the instance makes no
keys**: `/v1/instance/keys` and `POST /v1/sealed` answer `unavailable`, naming the variable, and
every route is served in plaintext as before — including the ones a keyed instance serves only
sealed (below, #1192). With a secret, the keys are made on the first start.

**The numbers, ruled by the owner (ADR 0047 D-14 Q3)**, all on the box's own clock:

| | |
|---|---|
| a new encryption key | every **30 days**, made by the running server |
| a statement for the current key | lives **48 hours**, and is signed again once fewer than 24 hours are left — about daily |
| an old key's private half | kept **7 days** after its successor is made, then **deleted** — gone from the database and from every backup taken afterwards |
| a key's serial | `max(now, the highest serial ever issued + 1)` |

At start, before it serves its keys, the instance rotates if the current key is past its 30 days and
signs a fresh statement if none is in date — so a box that was off for days comes back serving
statements that verify. It logs what it did:

| You see | It means |
|---|---|
| `"event":"instance-keys","state":"ready",…` | the keys are in date; `made`, `rotated`, `signed` and `deleted` say what this pass did |
| `…"state":"no-secret"` | `OYL_INSTANCE_SECRET_KEY` is not set: no keys, no sealed routes |
| `…"state":"no-origin"` | `OYL_INSTANCE_ORIGIN` is not set |
| `…"state":"unreadable"` | this secret does not open the keys held — restored under another secret, or the origin changed |
| `…"state":"busy"` | an `instance-key` command is changing the keys this moment; the instance tries again in five seconds |

⚠️ **The box's clock must be set by NTP** (ADR 0047 D-9). A statement's `notAfter` is the box's
time, so a clock running ahead lengthens how long a superseded key's statement is still believed. A
home machine running Docker already keeps its clock this way; check it does.

**The commands**, run where the secret and the origin are set (on the home deployment, in the
`instance` service, as for `model-key`):

```
node src/operator/cli.ts instance-key init                     # make the keys now, if there are none
node src/operator/cli.ts instance-key show                     # the fingerprint and the instance card
node src/operator/cli.ts instance-key rotate [--drop-old] [--serial-above <n>]
node src/operator/cli.ts instance-key rotate-identity [--compromised]
node src/operator/cli.ts instance-key reset
```

- **Every command is safe on a running instance.** `init`, `rotate`, `rotate-identity` and `reset`
  write from a second process, so each first takes the database's **key lease** — the same one the
  instance's own maintenance pass takes — and gives it back when it is done (ADR 0047 D-5 has one
  writer at a time). While the instance is in the middle of a pass, a command is refused, writing
  nothing, with *"Another process is changing this instance’s keys right now: run the command again
  in a moment."* — run it again. While a command holds the lease the instance logs
  `"event":"instance-keys","state":"busy"` and tries again five seconds later. A lease whose holder
  died is free after 60 seconds. `show` only reads, and takes no lease.
- `show` prints the identity key's full fingerprint and the **instance card**,
  `oyl-instance:<origin>#<52 characters>` — what the first device pins from (ADR 0047 D-6). It holds
  nothing secret, and is never truncated.
- `rotate` makes a new encryption key now. `--drop-old` also deletes every older one at once: the
  answer to a suspected leak of the encryption key. `--serial-above <n>` issues a key whose serial is
  above `n` — the number a rider's app names when it was offered an older key than it has seen (a
  restore from before a key the box made while its clock ran ahead).
- `rotate-identity` makes a new identity key and deletes the old one. Planned, the old key signs an
  endorsement of the new one; `--compromised`, nothing does. **Either way every device pins again
  from the new card** (D-14 Q8).
- `reset` deletes every key and makes new ones. **Every device pins again.** It is several writes,
  not one (#3950): a crash or a kill part-way can leave the identity key alone, or no key at all,
  and with no X-Wing key where there was one. Run `instance-key show`: with no keys, run
  `instance-key init` first; then, if the instance held an X-Wing key before ([Post-quantum
  sealing](#post-quantum-sealing)), run `instance-key rotate --hybrid`. Devices pin from the card `show` prints
  then, as after any reset.

⚠️ **A lost operator secret loses the keys.** Without it neither private half can be unwrapped: the
instance logs `unreadable` and serves no keys. The remedy is a new secret and `instance-key reset`,
after which **every device must pin again from the new card**, and every hosted model key must be
set again. Keep the secret somewhere other than the backups, and somewhere you will not lose it.

**A restore rotates the encryption key** as its last step, once the data is checked and in place:
a snapshot from before the latest rotation would otherwise bring back a key older than one every
device has already seen. The identity key comes back unchanged, so every pin holds. `restore`
reports what it did under `keys`; with no secret set it says so and restores the data all the same.

## Sealed requests

`POST /v1/sealed` (#1191, [ADR 0047](adr/0047-end-to-end-encryption-between-the-app-and-its-instance.md)
D-8, D-9) is the one endpoint a sealed request arrives at: the inner method, path and body travel
inside the ciphertext, signed by the device's key, and the answer goes back sealed. It needs the
accounts (`OYL_INSTANCE_ORIGIN`) and the keys (`OYL_INSTANCE_SECRET_KEY`); without either it answers
`unavailable`. Three things about it are the operator's:

- ⚠️ **The box's clock must be set by NTP, and right to within two minutes.** A sealed request signed
  more than **120 seconds** from the box's clock is refused `stale_request`, and nothing runs. The
  app re-signs once with the box's time and remembers the difference, so a phone a few minutes off
  costs one extra round trip; but a box whose own clock wanders makes **every** sealed request fail,
  revoking a device and recovering an account included, and the app then tells the rider *"Your
  instance's clock looks wrong; ask its operator to check it."* A home machine running Docker keeps
  its clock by NTP already; check it does.
- **The clock rule, stated once.** Each request carries its signing time (`issuedAt`), checked
  against the box's clock with **120 s** either way; and the SHA-256 of each request's ephemeral key
  is kept in the database for **10 minutes**, so the same request sent again is refused `replayed`
  without running — across a restart too, because the record is a table (`sealed_replay`, migration
  0017), not memory. Its rows name no athlete, and rows older than ten minutes are deleted as new
  ones arrive.
- ⚠️ **The per-client limit needs `OYL_INSTANCE_CLIENT_ADDRESS_HEADER` and a trusted proxy, or it is
  one shared bucket.** A sealed request with no session (registering, linking, recovering) is
  counted against the client's address before the instance does any cryptography — 30 a minute.
  Behind `cloudflared` every request arrives from the tunnel's address, so the limit is per rider
  only when the instance is told to read `cf-connecting-ip` and the tunnel's address is loopback or
  in `OYL_INSTANCE_TRUSTED_PROXIES` (the home deployment's `compose.yaml` sets both). Without them,
  one busy client uses up registration, linking and recovery for every rider. A signed-in rider's
  sealed requests are counted against their session instead — 120 a minute — and are not affected.

**A sealed body over the instance's body limit is refused only after it is opened**, as a sealed
`payload_too_large` sent with 200, not as a plaintext 413. Padding (ADR 0047 D-9) hides how large
the inner body is, so the envelope's own limit has room for it, and the instance learns the size
only once it has decrypted the request. A plaintext 413 means the envelope itself was too large.

### Which routes are sealed, and what an instance without the secret exposes

**Since #1192, on an instance that holds keys, every route ADR 0047 D-7 puts in phase 1 is reached
ONLY sealed**, and a plaintext request to one is refused `sealed_required` before its session is
read or anything is run: minting a link code, linking, recovering and asking for a recovery mail,
giving, confirming and clearing a recovery address, the full reset, the device list and revoking a device, the account
export and deleting the account, **every** moderator route (the queues and the log included),
**every** sync route, history search, and a side-camera picture (#1106, which is refused
unsealed on an instance without the secret too).

**Since #1210 (phase 2), every other route that reaches a rider is sealed-only as well**: signing in
— a key the instance already holds as well as a new one — the account summary, the display name,
the adult confirmation, a suspended rider's way-out session, a rider's own blocks and reports, the
room routes' HTTP side (making, joining, a room's route and result, its ticket and starting a race),
reading and ending a session, and another rider's profile. Since #1382 so are a rider's statements
of reasons and their appeal against one (a suspended rider reaches both sealed through the way-out
session), a report from inside a room, and a host removing a rider from their room. So a rider's bearer token, which the
edge sees in every request's header, opens nothing on its own. What is left in plaintext carries
nothing personal: `/health`, `/ready`, `/source`, `/openapi.json`, `/licences/third-party.txt`,
`/instance`, `/v1/instance/keys`, `/metrics` and the sign-in challenge. **The room sockets are not
sealed** (ADR 0047 D-14 Q5); a socket is opened with a single-use ticket, which is now minted only
sealed. `apps/instance/src/sealed/phase-one.ts` and `phase-two.ts` are the lists, and
`GET /openapi.json` marks each route `x-oyl-sealed`. **A rider needs the instance's card to sign
in at all** (D-14 Q1): the app says so on the Connect screen, and offers sealed features only in
the Android app or a copy opened from the rider's own device — never in a copy a website served
(D-11).

⚠️ **An instance with no `OYL_INSTANCE_SECRET_KEY` has no sealed routes.** It signs in and registers riders
and serves every one of the routes above in plaintext, as it did before #1191, so whatever sits between
the rider and the box — Cloudflare's edge, for the home deployment's tunnel — reads them: new
riders' recovery codes, link codes, moderators' actions and reads, and every synced ride, write-up
and note, and it holds the bearer token that would let it call them as the rider. The app cannot
seal to such an instance, so the features above are not offered on it. Set the secret.

**A pasted hosted-model key** (#1199) is accepted only sealed, signed by a device whose pin came from
a card, from any address — ADR 0047 D-13 lifted the home-network-only rule when phase 1 shipped. No
plaintext key route exists. `model-key set`, the operator command, is unchanged.

## Post-quantum sealing

Since #3913 ([ADR 0109](adr/0109-a-post-quantum-hybrid-kem-for-sealed-requests.md)) an instance
can hold a third key, an **X-Wing** (MLKEM768-X25519) key, and an app from that build seals to it
(`v: 2`, suite `0x647a / 0x0001 / 0x0002`) so that a request recorded through the tunnel stays
sealed against a future quantum computer. It is made and rotated with the X25519 encryption key,
under the same serial, and wrapped under `OYL_INSTANCE_SECRET_KEY` as the others are.

- **Making the first one (phase 1).** The instance does not make it by itself yet. Run
  `node src/operator/cli.ts instance-key rotate --hybrid` (with `docker compose exec instance`
  in front on a home or VPS deployment). It is a **rotation**: a new X25519 key and the X-Wing key
  together, at a higher serial. From then on every rotation makes both, a `reset` included, and the
  card that `instance-key show` prints ends `-hybrid`: a device that pins from it seals post-quantum
  from its first request. An app older than the build cannot pin a card that ends `-hybrid`; apps
  already pinned keep working, classically.
- **The start check.** The instance needs Node's WebCrypto `MLKEM768-X25519` (Node 26.10 or later,
  OpenSSL 3.5 or later; the image has it). Without it an instance that has never made an X-Wing
  key starts and seals classically, and logs `instance-keys` `no-hybrid-algorithm`; one that
  **holds** an X-Wing key **refuses to start**, naming the reason, because devices that hold the
  key's mark would refuse to seal to it anyway. Restore a Node that has it.
- **Refusing classical requests early: `OYL_INSTANCE_REFUSE_CLASSICAL_SEALING`** (`off` by default). On,
  every classical (`v: 1`) sealed request is refused with the plaintext `sealed_version_refused`,
  except the probe (below). At start, with the setting on and no X-Wing key, the instance makes one
  first (a rotation), and refuses to start if it cannot; until that key is made it still serves
  classical requests, so nothing is refused while there is no X-Wing key to send them to. Turn it on only once every rider's app is
  from the build: an app older than it shows its generic error, and telling those riders to update
  is yours to do.
- **What `/metrics` counts for that decision.** `oyl_sealed_classical_requests{app_version}` counts
  the classical sealed requests of the **current UTC day** by the version the app states
  (`older` for an app that states none, which is any app older than the build; `other` for a value
  that is not three numbers of at most four digits, or a new value past the day's 64 distinct
  ones). `oyl_sealed_probes{app_version}` counts probes, apart, under their own cap of 64.
  `oyl_sealed_counts_period_start_seconds` says which UTC day the counts are for: **every count
  starts again at 00:00 UTC.** The version is never logged. ⚠️ A classical request is counted
  before its signature is checked, so anyone can fill the day's 64 distinct versions with made-up
  ones: read a day whose `other` count jumps with care, and never as proof of what riders run.
- **The probe.** A device pinned before your instance had an X-Wing key sends one sealed request
  first, `POST /v1/sealed/probe`, with no session and no body, and learns from the sealed answer
  whether to seal post-quantum. It counts against the same per-address limit as signing in, and the
  app backs off when it gets no answer.
- **The tripwire.** A device key that has sealed post-quantum once is refused, sealed, with
  `sealed_downgrade_refused` if it ever seals classically again: an app reinstalled at a version
  older than the build, on the same device key, is locked out until it is updated. The instance
  keeps those device public keys in `sealed_hybrid_device`, recorded only for a request that
  passed the freshness and replay checks. A key no account holds live (revoked, or never
  registered) is forgotten once a day has passed since it was first recorded — or since it next
  sealed `v: 2` after that day was up (#3953) — at the next `v: 2`
  request after that, and not exactly a day on: the instance prunes the record at most once a
  minute, at a `v: 2` request, so with no such request a key stays until one comes (#3950). An
  erased account's keys go with the account.
- **A restore** from a backup older than the X-Wing key leaves an instance without one, and every
  device that sealed post-quantum refuses to seal to it: rotate at once with
  `instance-key rotate --hybrid` (phase 1).

## Email recovery

Email recovery is off unless you configure SMTP; with `OYL_INSTANCE_SMTP_HOST` empty, every
email-recovery route answers `not_found` (#1194, ADR 0047 D-8).

**Turning it on (#3734).** Set `OYL_INSTANCE_SMTP_HOST`, `OYL_INSTANCE_SMTP_TLS` (`implicit` or
`starttls`), `OYL_INSTANCE_SMTP_USER` and `OYL_INSTANCE_SMTP_FROM`, and put the SMTP password, alone,
in the file `smtp-password` in `OYL_INSTANCE_SECRETS_DIR`: never in `.env`. `.env.example` says what
each one takes. Anything wrong refuses to start, naming the variable and never its value. The mailer
(`apps/instance/src/mail/smtp-mailer.ts`, over `nodemailer`):

- **always uses TLS with the certificate verified.** There is no plaintext setting; with `starttls`, a
  server that does not offer STARTTLS is refused before the password or any address is sent. Connecting,
  the greeting and a stalled send each time out.
- **keeps a global daily send budget**, `OYL_INSTANCE_MAIL_DAILY_BUDGET` (80 unless set; keep it under
  your provider's daily limit). Every mail counts, confirmations and recovery codes alike, per UTC
  day, in the database, so a restart does not reset it. Over it, a send is refused before any
  connection, nothing is stored for it, and the rider's request answers exactly as an unknown address
  does. A send that fails still counts: the provider may have counted it. Why the budget sits under
  the provider's cap, what its refusal alert means and what to do about it are in
  [vps.md 5.5](self-hosting/vps.md#55-email-recovery-optional) (#3735).
- **keeps a share of that budget for recovery codes, and a share for notices.** A confirmation mail
  goes to an address the caller chose, so confirmations stop short of the budget: recovery codes stop
  a tenth short (72 of 80), which is the notices' alone, and confirmations a further quarter short (52
  of 80), which is the recovery codes'. However many confirmations go first, a rider who has lost
  their devices can still be mailed a code, and a rider whose account was recovered is still told. One
  account may also give at most three addresses a UTC day; over that, or once the confirmations' share
  is spent, the answer is `rate_limited`, the same as the hourly limit's. And once the day's count
  has reached half the recovery codes' share (36 of 80), one account is mailed at most three more
  recovery codes that UTC day, whichever of its addresses was asked for (#3781): a few addresses asked
  for in turn cannot spend the recovery codes' share. Below that count nobody is capped, because the
  route needs no sign-in: a stranger who knows a rider's address cannot stop her recovery mail by
  asking for it a few times. The cap is counted after the request is answered, so a request over it
  answers as every other does, no mail goes, and it is logged as `refused` `athlete-cap` and counted
  in `oyl_mail_recovery_capped_total`. Seeing either means somebody was pushing the recovery share.
- **logs a line per send**, `mail` with `state` `sent`, `failed` (and a fixed `code`: `timeout`,
  `connection`, `tls` (a certificate refused is `tls`), `auth`, `refused-by-server`, `protocol` or
  `other`) or `refused` (`budget`, `athlete-cap` above, or `queue-full` below). Never the address, the code, the subject, the body or the server's own words,
  which quote the address. A recovery request whose mail failed answers as an unknown address does
  and stores no code.

**Every mail goes out after its request is answered (#3743).** `POST /v1/auth/recover/email`
answers `204` at once, the same way and in the same time whether or not the address is a rider's:
looking it up, making the code, talking to the mail server and storing the code all happen afterwards,
in the instance's mail queue, one mail at a time. A failure there is swallowed and logged without the
address. At most 100 mails wait; one more is dropped, logged as `refused` `queue-full` and counted in
`oyl_mail_queue_dropped_total`. Stopping the instance waits up to 3 seconds for the queue to empty
(#3781), well inside Docker's stop grace, so a mail in hand usually goes and its code is stored; a mail
still waiting after that is lost with the process.

**A mail asked for by an address is limited per requester and per address (#4201).** A recovery mail
by address (`POST /v1/auth/recover/email` with `address`), and a billing mail by address or username
(`POST /v1/billing/mail`), are limited to three an hour from one client address for one address or
name, and six an hour for it from every client address together, each kind counted apart. A request
the client address's own limits refuse counts against neither, and one the three refuse is not counted
against the six; one the six refuse still spends one of the three. A stranger who knows a rider's
address spends their own three and not the rider's, though enough client addresses still spend the
six. The answer is the same whether or not the address or name is held.
It tells requesters apart only where the instance can tell client addresses apart: behind a proxy
with no client-address header configured, every request shares one requester's three (see
[Behind a proxy or a tunnel](moderation.md#behind-a-proxy-or-a-tunnel)).

**A notice outside the app on recovery (#3743, NIST SP 800-63B-4).** When a key is added to an
account by recovery (a recovery code or a mailed code), the account's recovery codes are replaced
(the full reset, or a recovery that chose it), or its username is set or changed (#4149: a sign-in
name; the mail does not carry it, and setting the name it already has mails nobody), every address
that was established at that moment
gets a mail saying what happened and when, in UTC. That includes the addresses a reset has just
removed. It carries no code and no link. Each notice counts against the daily budget, and may use the
tenth of it nothing else can reach, except a notice of a username alone, which stops where a recovery
code does so that ordinary renames cannot spend that tenth. **Only the first three renames of an
account in a UTC day are mailed** (`usernameNoticesPerAthletePerDay`): a fourth that day is made and
shown in the app's account-change log, but mailed to nobody and not owed either. The count is kept in
memory, so a restart starts it again. A notice the budget still refuses is not lost: it is kept in the
database as owed, with the moment of the change, and sent when the budget allows (the instance tries
every hour, so at the latest within the first hour of the next UTC day). Erasing the account erases
what it was owed. **A notice still owed after 7 days is deleted unsent** (#3781), with SMTP turned off
too: the row holds the address, so a long mail outage, or mail switched off, cannot keep it for good.
A later change owed to the same address joins the row and restarts its 7 days, so it is not deleted
with an older one; the notice then gives the moment of the newest change.

**Before the first send, lock down the mail provider account** (#3743). Write down that each step
is done, but never the values: no key, key ID, account ID or DNS record goes in the repository, an
issue or a pull request.

1. Make an API key or SMTP credential that **can only send**, restricted to the one sending domain,
   and use it as `OYL_INSTANCE_SMTP_USER` and `smtp-password`. Never use an account-wide key, and keep
   none in the account at all, nor any team member you do not need (#3906): such a key, or another
   member, can read the sent mail the provider keeps, codes still live among them.
2. Turn on **two-factor authentication or a passkey** on the provider account.
3. Publish **SPF**, **DKIM** and a **DMARC** policy for the sending domain, and confirm with the
   provider's own check that all three pass before the first rider's mail.
4. Check **what the provider keeps of sent mail.** Many keep every message, body included, for weeks
   (a 30-day retention is common). A recovery code lives 30 minutes and a confirmation code 24 hours,
   so a kept copy is nearly always expired, but anyone who can read that store inside the window can
   use the code. Where the provider allows it, turn off or shorten the storage of message content, and
   make sure the sending credential from step 1 cannot read sent mail.

Email recovery is a way back into an account, **not a way to sign in**: say *recover*, never "sign in
by email", wherever it is described (NIST SP 800-63B-4 does not count a mailbox as an
authenticator).

The mailer refuses, before any send, an address that nodemailer's parser would read as a different
mailbox (a comma, semicolon, quote or angle bracket
that changes who receives it). It greets the server (EHLO) with the domain of
`OYL_INSTANCE_SMTP_FROM`, never the machine's host name, which relays copy into a header every
recipient can read.

Whoever writes another mailer, read the rest of this section first.

**A mailer sends the text the instance gives it, as it is.** `RecoveryMailer.send` and `.confirm`
(`apps/instance/src/auth/identity.ts`) receive the address, the token, and a subject and a plain-text
body the instance wrote (`apps/instance/src/auth/recovery-mail.ts`); `.notice` (#3743) receives the
address and the text alone, with no token, and a mailer whose budget refused it throws an error named
`MailBudgetSpent`, so the instance keeps the notice owed. The token is a **code the rider
types into the app**. The mail must hold **no link of any kind**: no `https:` URL on the instance's
origin or any other, no custom URL scheme, no Android App Link. A link opened in a browser sends the
code through whatever sits between the rider and the box (Cloudflare's edge, behind the tunnel) in
plaintext, and that edge could redeem it in a sealed `recover` signed with a key of its own: an
account takeover. Any app on a phone can claim a custom scheme (RFC 8252), and an App Link opens in a
browser wherever the app is not installed or the link is not verified. So do not add a "click here",
do not wrap the code in a URL, and do not let a mail template turn the code into a link.

**The one exception is a box where TLS ends** (#3509, ADR 0105 D-2.3). Set
`OYL_INSTANCE_TLS_ENDS_ON_BOX=true` only where TLS ends on this machine with nothing in front of it
that terminates it — Caddy on a VPS, never a Cloudflare Tunnel or a proxied DNS record — and only on an
`https:` origin. Then the recovery and confirmation mails also carry an `https:` link on the
instance's own origin, `/app/recover#<code>` or `/app/confirm#<code>`: the code is in the link's
**fragment**, which a browser never sends, so it reaches no access log. The page the link opens shows
the code and says to type it into the app, sends `Referrer-Policy: no-referrer` and
`Cache-Control: no-store`, loads nothing from another origin, and redeems nothing. Every mail still
carries the typed code. If the box is ever put behind an edge that ends TLS, unset it: the links stop
and the typed code alone remains. The same setting turns on the web account page's billing sign-in
(`POST /v1/billing/mail`, `POST /v1/billing/session`): a billing code of its own kind, redeemed only by
a POST, and a session that reaches billing alone.

**Usernames** (#3509, ADR 0105 D-2.2). `OYL_INSTANCE_USERNAMES` is `off` unless you set it. `on` lets
a rider choose a username — 3 to 30 of `a-z 0-9 - _`, unique here compared case-folded, never a
reserved word — and ask for a sign-in mail by it (`POST /v1/auth/recover/email` with `username`),
which mails a recovery code to each established address of that account and answers the same whether
or not the name exists. Those requests are limited to three an hour from one client address for one
name, and ten an hour for the name from every address together (#4190). A request the client address's
own limits refuse counts against neither, and one the three refuse is not counted against the ten; one
the ten refuse still spends one of the three (#4288). A stranger who knows the name spends their own
three and not the rider's, though enough addresses still spend the ten. `required` is the project's hosted sign-up: a new rider must give a username, an
email address, the 18+ declaration and the consent to health data. The username is a sign-in name and
never shown to another rider; the one answer that says a name exists, sign-up's `username_taken`, is
rate-limited per client address, which slows a list of names and does not stop it (ADR 0105 D-2.2).
`required` needs mail: an instance with `required` and no `OYL_INSTANCE_SMTP_*` settings refuses to
start and says so (#3918), since every sign-up would otherwise be refused.

> ⚠️ **Set `required` before the first rider registers.** Under `required` the instance keeps nothing
> new from an account until it has a confirmed email address and a consent to health data (#3910):
> syncing, segments, rooms, AI write-ups and coaching, and the side camera all answer
> `account_unconfirmed`. A moderator needs the consent and not the address. Switching an instance that
> already has riders to `required` holds each of them that lacks either. A missing address a rider can
> add and confirm under Recovery addresses. A missing consent, which an account made under `off` or
> `on` usually lacks, the rider gives on the Instance screen: after a sync the instance held, the sync
> panel offers it, in the sign-up's own words (`POST /v1/auth/health-data-consent`,
> [#3974](https://github.com/openzigs/onyourleft/issues/3974)). The same route takes a later wording
> (#3982): one this instance lists after the one held supersedes it, the same or an older one is kept,
> and so is a held one this instance does not list. Until both are there their rides stay
> on their own devices, and they can still read, export, make private and delete what this instance
> already holds.

Who can learn that a name is taken depends on the registration mode (#3918). The count of tries is
kept in memory, so **a restart resets it** ([#3514](https://github.com/openzigs/onyourleft/issues/3514)).

| Registration mode | Who meets `username_taken` |
| --- | --- |
| `open`, `approval` | **Anyone on the internet**: whoever can sign up can ask, a few names a minute per client address |
| `invite` | Only the holder of an invitation that can still be spent |
| `closed` | Nobody but a moderator's key |
| Any mode | A signed-in rider choosing a name (`POST /v1/auth/username`), rate-limited per athlete |

**The project's hosted box runs `invite` with `required`**: a stranger with no invitation can never
ask whether a name is taken.

**Whoever carries the mail can read the code** (ADR 0047 D-8). Mail is outside the instance's
sealing: the mail provider, every relay on the way and the rider's own mail host hold the code in
plaintext while it still works, and a provider that keeps sent mail holds it longer. Choose the mail
provider as you would the box's host, and guard its account as you guard the box
([vps.md 5.5](self-hosting/vps.md#55-email-recovery-optional)). **A mail service run by the same company as
the instance's edge undoes the edge protection** (#3508): sealed requests keep the code from the edge,
but a code that the same company also carries by mail is one its edge can redeem. The same goes for
the company that runs the instance's DNS, which can point the name at a box of its own.

⚠️ **Do not route the instance's mail through Cloudflare Email Routing** — on your sending domain or
any other. Mail is outside the instance's sealing: whoever carries it reads the code, and a code
Cloudflare reads is a code its edge can redeem. Tell riders the same: a rider whose own address domain
uses Cloudflare Email Routing should not rely on email recovery against an edge they do not trust, and
should keep their recovery codes on paper. Nothing in the app can see how a mail travelled.

What riders meet: an account holds at most **two** recovery addresses. A newly confirmed address is
**held for a week**, in which it recovers nothing and steps nothing up, and revoking the device that
gave it clears it; after that it is established. A recovery code is mailed only to an established
address, and a mailed code is refused `address_unbound` at redemption if its address has since been
cleared. Clearing an established address (`POST /v1/auth/recovery-email/clear`) and the full reset
(`POST /v1/auth/recovery/reset`) each need a recovery code or a code mailed to an established address.

**A recovery code is twenty-four characters, in six groups of four: 118.9 bits** (#3744). It lives
until it is used or replaced, and the instance keeps only its SHA-256, which OWASP ASVS 5.0 V6.5.2
allows for a secret of 112 bits or more. The sixteen-character codes issued before #3744 (79 bits)
still work as they are; a rider who wants the longer kind replaces their codes with the full reset.

## Voice on Discord

With `OYL_INSTANCE_DISCORD_BOT_TOKEN_FILE` and `OYL_INSTANCE_DISCORD_GUILD_ID` set, the instance's bot
makes a temporary voice channel in your Discord server for a private room, and deletes it when the
room is over (#874; [spike 0017](spikes/0017-voice-chat-for-rooms.md),
[spike 0018](spikes/0018-discord-terms-for-a-self-hosted-voice-bot.md)). It is REST only, through
Node's own `fetch`, with no gateway connection and no dependency. Leave both empty and there is no
voice: nothing else changes.

- **You are the developer under Discord's terms.** Register your own Application in the Discord
  Developer Portal, add its bot to a server of its own, and give it **Manage Channels** and **Create
  Instant Invite**. Turn **Membership Screening off** in that server: with it on, riders would join
  unable to speak, so the instance turns voice off.
- **Who is given the link.** A rider a **private** room admits, in the room's welcome (#875), and
  nobody else: a rider the room refuses is never told it. A public room has no voice until account
  linking exists (#877), because a link alone cannot remove a banned rider from a channel they are
  already in. The app shows it while a race waits on its line (on a tablet) and for the first
  seconds of a group ride.
- **What reaches Discord.** A channel named `oyl-ride-` and the first twelve hex digits of the
  room's random id; a temporary, single-room invite for at most the room's riders, for a day. No
  topic, no category, no audit-log reason, no ride data and nothing a rider typed.
- **What the instance keeps.** Which channel is which room's is held in memory only: nothing about
  Discord is in the database or a backup. After a restart, or when Discord refused a delete, the
  room sweep (at start and every ten minutes) deletes every `oyl-ride-…` voice channel this instance
  process does not hold. That is why the bot needs a server of its own.
- **The token is a file, never an environment variable** (#2146). Put the token, and nothing else,
  in a file your deployment's secret store holds, and name its path in
  `OYL_INSTANCE_DISCORD_BOT_TOKEN_FILE`. The instance reads it once at start and never writes it
  anywhere: not to the database, a backup, a blob or a log. A file that is named but cannot be read
  refuses to start, naming the variable and nothing the file holds. The environment is not used
  because every child process inherits it and `docker inspect` prints it.
  - **The home deploy** (`apps/instance/deploy/home/compose.yaml`) mounts `secrets/` beside the
    compose file at `/run/secrets/onyourleft/`, on the instance only (the `backup`
    service does not mount it). It was read-only until #2781, which made it writable so the
    instance can make its secret key there ([The instance's secrets](#the-instances-secrets)). Git ignores the directory. On the box, beside the compose file
    (the token is typed at a prompt that does not echo it, so it is in no shell history, and the
    file is made readable by you alone before anything is written to it):

    ```
    mkdir -p secrets
    (umask 077; read -rs -p 'Bot token: ' t && printf '%s\n' "$t" > secrets/discord-bot-token)
    sudo chown 1000 secrets/discord-bot-token   # Linux only: the image runs as uid 1000
    ```

    Then set `OYL_INSTANCE_DISCORD_BOT_TOKEN_FILE=/run/secrets/onyourleft/discord-bot-token` and
    `OYL_INSTANCE_DISCORD_GUILD_ID` in `.env`, and deploy. Docker Desktop (macOS, Windows) maps
    the file's owner itself, so skip the `chown` there.
  - **Elsewhere**, mount the file from your platform's secret store (a Compose or Kubernetes secret,
    or a file readable only by the user the instance runs as) and name the path it is mounted at.
- **Keep the token encrypted at rest.** Discord's terms treat the bot token as API Data that must be
  encrypted at rest (Developer Terms §5(c), §13). The instance does not encrypt the token itself:
  doing that would put it in the database and in every backup, and nothing about Discord is in
  either. So the duty is yours. Keep the token file on an encrypted disk or volume (FileVault,
  BitLocker, LUKS), and keep it out of copies that are not encrypted.
- **The token** is sent only to `discord.com`, in the `Authorization` header, and is never logged:
  an error is logged by its name alone. Rate limits are honoured from Discord's headers, as its
  terms require; a `401` turns voice off until the next start, so a dead token never loops.

| You see | It means |
|---|---|
| `"event":"voice","state":"on"` at start | the bot's token and server answered; rooms may have voice |
| `"event":"voice","state":"off","code":"token-refused"` | Discord refused the token, at start or later. Nothing more is sent. Reset the token in the Developer Portal, set it, and restart |
| `…"code":"guild-unreachable"` | the server could not be read: a wrong id, or the bot is not in it (a `403` or `404`), or Discord or the network was briefly down (no status, or a `5xx`). A `voice-failed` line before it has the status. A brief failure is retried by the room sweep every ten minutes; a refusal is not, so fix the id or the bot's membership and restart |
| `…"code":"membership-screening"` | the server has Membership Screening on. Turn it off and restart |
| `"event":"voice-failed","code":<step>,"status":n` (or `"error":<name>`) | one request failed: `channel`, `invite`, `delete-invite`, `delete-channel`, `list` or `guild`. A channel that was not deleted is swept later |
| `"event":"voice-swept","deleted":n` | the sweep deleted `n` channels no open room held |
| `"event":"voice-failed","code":"log"` (or `"member"`) | after a removal or a suspension, writing the `rotate_voice` log entry (or reading who is in a room) failed. The removal or suspension itself was applied |

**A removal or a ban replaces the room's channel** (#876): see `docs/moderation.md`, "Moderation
in a room". What was done is a `rotate_voice` entry in the moderation log, not a line here.

## Room close codes

A room's socket is closed with a code that says why (`apps/instance/src/room/close-codes.ts`),
the same on the Node server and the Durable Object:

| Code | Reason | When |
|--:|---|---|
| 1001 | `server-stopping` | the instance is shutting down; the race does not resume — reconnect later |
| 1008 | `hello-expected` | anything but a well-formed hello arrived first, **a hello with no ticket included** — or no hello within 10 seconds |
| 1011 | `room-lost` | the room worker holding the room died |
| 1013 | `try-again` | the instance could not look the ticket up; the app tries again with a new one |
| 4001 / 4002 | `protocol-mismatch` / `physics-mismatch` | a client from another build |
| 4003 | `ticket-refused` | a ticket that is unknown, expired, for another room, **or already spent** |
| 4004 | `room-full` | the room holds its capacity |
| 4005 | `room-closed` | finished or closed — or a race that was interrupted and cannot resume |
| 4006 | `replaced` | the same athlete connected again; the newer socket is the rider |
| 4007 | `instance-full` | the instance holds as many riders, rooms or sockets as [its ceilings](#ceilings-on-rooms) allow. A rider rejoining their own seat is not kept out by it: the app tries again inside the seat's rejoin window |
| 4008 | `too-slow` | the client stopped reading, and its unsent bytes passed the limit (256 KiB) |

On the Node server each such close is also a line in the instance's log (#1400), `room-socket-closed`
with the worker, the room's id, the reason and how many sockets that room has closed for it so far —
no athlete, name or ticket. A run of `hello-expected` lines is a client sending before its hello is
answered.

## Backup

```bash
node src/operator/cli.ts backup <directory> [--keep N] [--copy-to <second directory>]
```

An **online** snapshot, taken while the instance runs: SQLite's own `VACUUM INTO` — one read
transaction, so it neither stops the writer nor copies a half-written page — and every blob, into a
new directory `snapshot-<time>` with a `manifest.json` of what it holds (every table's row count,
the blob count, and the database's SHA-256). `--keep N` removes all but the newest N; `--copy-to`
copies the snapshot to a second place — the off-box copy. The home deployment runs this on a
schedule (the `backup` service: every six hours, fourteen kept, into `OYL_BACKUP_DIR` with a copy in
`OYL_OFFBOX_DIR`).

**A copy that cannot be written does not lose the snapshot** ([#2606](https://github.com/openzigs/onyourleft/issues/2606)).
The snapshot stays, its record says the off-box copy `failed`, the off-box folder's older copies are
not pruned (so a drive that is full or gone keeps what it had), and the command prints its report,
then a line on standard error, and exits 1.

**When something else makes the off-box copy: `OYL_INSTANCE_OFFBOX_SEPARATE`** (`off` by default,
[#5117](https://github.com/openzigs/onyourleft/issues/5117)). A deployment may take its backups with no
`--copy-to` and copy them off the box by other means, as [the VPS deployment](self-hosting/vps.md) does with
restic. Its records then say `not-configured`, which the pages would show as having no copy at all. With
this `on`, the setup's **Backups** and **Finish** steps, the admin pages and the app's Operate area say that
any copy is made separately, that the instance cannot see whether it is set up or worked, and how to check
it. It changes words only: the instance copies nothing and checks nothing, a record keeps what the run
itself did, and a copy the backup service did make, or failed to make, is still shown as it went. The answers
of `GET /v1/operate/status` (in `lastBackup`) and `GET /v1/operate/backups` carry it as `offBoxSeparate`, to
the owner alone, like the rest of each answer. **Turn it on only when the `backup` service has no
`--copy-to`**: with both, the pages say the copy is made separately beside a copy the service made itself.
The VPS deployment's compose file sets it `on`; the home deployment's sets it `off`, because its `backup`
service makes the copy. Neither reads it from `.env`.

### Each backup is recorded in the database

Every run of `backup` writes a record into the instance's own database (migration 0042), and the owner
reads them in the app's Operate area (`GET /v1/operate/backups`). The instance cannot list the backup
folders: in the home deployment only the `backup` service mounts them, and the instance holds
`OYL_INSTANCE_SECRET_KEY`, which this document keeps away from backup destinations. A record holds:
when the run started; whether it made a snapshot; the snapshot directory's **name** (never the folder
it is in); its row and blob counts and database SHA-256 from its `manifest.json`; its size; how its
off-box copy went (`copied`, `failed` or `not-configured`); how many old snapshots `--keep` removed;
and the free space where the snapshots and their off-box copies go. A run that fails is recorded too,
by its error's **name** or Node's code (`ENOSPC`, `EACCES`), never its message, which may name a path.
A run deletes every record more than 30 days older than itself, so the records never outlive the
30-day limit below. The record and the run's entry in the operator log are written in one transaction.
The `pre-deploy` snapshot `deploy.sh` takes is recorded as well, as a one-off: it has no interval, and
the Status's **last backup** is the `backup` service's newest snapshot, not it.

### "Back up now", from the app

The owner can ask for a backup from the Operate area (`POST /v1/operate/backups`, answered `202` at
once). The instance takes none itself: it writes a request into the database, with its `backup_requested` entry in the operator
log in the same transaction, and the `backup` service takes the snapshot **within 30 seconds**. It
serves a request once — the run's record and the request marked served are one transaction — and a
request made while the service is stopped waits in the database until it starts again. **A request is
refused (`too_many`) while one already waits, or for 15 minutes after a backup**, and the refusal is
logged: each extra run with `--keep N` removes an older snapshot, so asking repeatedly would shorten
how far back you can restore. A requested backup is an ordinary snapshot, restored as below.
**Restore stays on the CLI**: the app shows the steps and does not run them.

### The `backup` service

```bash
node src/operator/cli.ts backup-loop <directory> --interval <seconds> [--keep N] [--copy-to <second directory>]
```

Since [#2606](https://github.com/openzigs/onyourleft/issues/2606) the home deployment's `backup` service
runs `backup-loop` rather than a shell loop. `OYL_BACKUP_KEEP` and `OYL_BACKUP_INTERVAL_SECONDS`
mean what they meant: a snapshot, then the interval, then a snapshot. It also looks for a waiting
request every 30 seconds, opening the database only for that moment. After a restart its first run is
an interval after its newest recorded run, rather than at once, so a restart does not take an extra
snapshot and remove an older one. A run that fails is recorded and the loop carries on.
`docker compose stop backup` lets a run in progress finish (the service has a two-minute grace period).

- **A failure never costs a restore point.** Old snapshots are removed only after the run's record is
  written. If the record cannot be written (a full disk, a lock held too long), the run removes no
  older snapshot.
- **The bound while records fail.** A run whose record cannot be written removes no recorded
  snapshot. A folder holds at most `--keep` + 2 snapshots because of failed records, or what it held
  before if that was more. Past that bound, the run removes the oldest unrecorded snapshots that are
  newer than every recorded snapshot in the folder, so the newest snapshot is always kept. It never
  removes a recorded snapshot, or an unrecorded one older than them, such as one the shell loop made
  before #2606. If the folder has no recorded snapshot at all, the run removes only the snapshot it
  has just taken. A snapshot named after the present moment, which a clock running ahead left, is
  left out of the bound: it is neither counted nor removed, and it does not stop the run removing
  the others (#2627).
- **How often it runs while records fail.** The loop holds back a request it has already tried for
  one interval. When it starts, it also holds off every run, the owner's requests included, until
  one interval after the newest snapshot in the folder that no record names. That snapshot may come
  from a run whose record failed before a restart, or from the shell loop before an upgrade. It is
  checked against every record. A folder named after the present moment, which a wrong clock left,
  is ignored. So neither restarts nor a waiting request take snapshots more often than once per
  interval.
- **One run at a time in a folder: the lease.** A run holds a **lease** on each folder it writes:
  the snapshot folder, and the off-box folder. The lease is a row in the instance's own database
  (`backup_lease`, keyed by the SHA-256 of the folder's real path, never the path, so a folder
  reached through a symlink is the same lease), held for the whole run. Every run opens that database, whichever container it runs in: the `backup` service, a
  `backup` run by hand, `deploy.sh`'s pre-deploy snapshot. SQLite's write lock is the one atomic step
  they all share, so a run takes the lease in a single `BEGIN IMMEDIATE` transaction, and only one
  run can.
  - While it runs, the holder writes a heartbeat every 30 seconds, including during the off-box copy.
    A run that is slow, or hung but alive, keeps its lease however long it takes.
  - A lease whose heartbeat is more than **5 minutes** old was left by a run that died. The next
    run takes it over with a conditional update on the dead run's token, so of two runs only one
    can win.
  - **A stuck lease needs no command to clear**: it expires 5 minutes after the run that held it
    stopped. If the holder is alive but hung, for example on a share that stopped answering, stop
    it (`docker compose restart backup`). Its lease is free 5 minutes later.
  - A second run into a folder that is held is refused, and recorded `failed` as
    `BackupFolderBusy`. A run whose off-box lease is held elsewhere records its copy `failed`, and
    neither writes nor prunes there.
  - Before it records or prunes anything, a run reads its lease's row, and stops
    (`BackupLeaseLost`) if another run has taken it. A heartbeat that cannot be written is tried
    again at the next beat and loses nothing by itself: while nobody has taken the row, the run
    still holds the folder (#2627).
  - On a database from before migration 0042, which has no lease table, runs take no lease, as
    before.
  - One limit: `VACUUM INTO` holds the process while it copies the database, so no heartbeat is
    written during it. A database that takes more than five minutes to copy would lose its lease.
    That is far beyond the size of one person's instance.
- **A snapshot is written under `.partial-snapshot-…`** and renamed `snapshot-…` only once it is
  complete, both on the box and off it. `--keep` never counts a partial one. A run removes partial
  snapshots only while it holds the folder's lease, never its own, and only those last changed more
  than six hours ago. A rename that Windows refuses for a moment (`EACCES` or
  `EPERM`, for example while a scanner holds the folder) is retried a few times.
- **A snapshot taken for "back up now" does not hold that request as waiting**, so restoring it does
  not ask for another backup.
- **The service starts no shell** ([#3776](https://github.com/openzigs/onyourleft/issues/3776)):
  the instance image is moving to a Docker Hardened Image, which has none, so the command is
  `backup-loop` in exec form. Until #3776 it fell back to a shell loop on an image from before
  `backup-loop` existed (2026-11-14); a rollback now needs an image from after that date, which every
  deploy since has been.
- **The off-box copy has a watchdog** (#2626). The copy runs in a process of its own, and if it has
  not finished in 15 minutes, or in the snapshot's size at 1 MB/s when that is longer, it is killed.
  A share that stops answering during the copy then costs that run's copy: the run's record says
  off-box `failed`, the snapshot on the box is kept, nothing off the box is pruned, and the
  `.partial-snapshot-…` copy is left there for a later run to remove (it removes partials older
  than six hours). The run does not touch that share again, not even to read its free space.
- ⚠️ **A share that stays hung still stops the loop, one run later.** Before it copies, the next
  run creates the off-box folder and lists it for old partials in the service's own process, and
  the watchdog does not cover those calls. If the share is still not answering then, that run
  waits on it.
- ⚠️ **A copy stuck in an uninterruptible wait can outlive the kill.** A process blocked in some
  kernel file-system calls does not die until the call returns, whatever signal it is sent. The run
  waits until the copy has exited, holding the off-box folder's lease, so no second copy is ever
  started into that folder alongside it, and that run is then as stuck as the copy. If the Status
  shows the last backup getting old, check `docker compose logs backup` and the share.

⚠️ **The oldest backup you keep may be 30 days old, and no older** (#1381). A backup holds what
the instance has since erased: a notice's notifier details ([moderation](moderation.md)), an
account that was erased. The privacy policy tells riders and notifiers that the project's own
instance keeps no backup for longer than 30 days, so that is the limit. The home deployment's
defaults keep the newest fourteen of one every six hours, which is 3.5 days, and are well inside it.
If you change `OYL_BACKUP_KEEP` or `OYL_BACKUP_INTERVAL_SECONDS`, keep their product under 30 days
(`OYL_BACKUP_KEEP` × `OYL_BACKUP_INTERVAL_SECONDS` ≤ 2 592 000 seconds). Nothing enforces that: it is
yours to check. Count the other places a snapshot lands too: `OYL_OFFBOX_DIR` keeps the same number,
the `pre-deploy` folder keeps the last three deploys' snapshots however old they are, and a copy you
make by hand or with `rclone` is yours to delete. Restoring one needs no extra step for notifier
details: the instance erases whatever is due again when it starts. ⚠️ **An account erased after the
backup was taken is back in the restored instance, whole**, with the figures in a room's reports about
it: erase it again ([below](#erasing-a-riders-account-when-they-email-to-ask)), which takes both. An
account erased before the backup stays erased, and `migrate` empties the figures (#5309) in a backup
from before migration 0078.

⚠️ **A backup kept only on the box it backs up is not a backup** of the box. `OYL_OFFBOX_DIR` is a
drive or a share that survives the machine: a USB drive that is unplugged and kept elsewhere, or a
network share. An S3-compatible bucket is not built into the backup yet; `rclone` pointed at the
snapshot directory does it, and is the operator's to run.

## Restore

```bash
node src/operator/cli.ts restore <snapshot directory> [--force]
node src/operator/cli.ts verify
```

**Stop the instance and the backup service first** (`docker compose stop instance backup`): a
restore writes where they keep their data, and the backup service opens the database every 30 seconds
to look for a "back up now". `deploy.sh`'s rollback stops both. It refuses to write over a database that is there without `--force`, and refuses a snapshot
whose database is not the one its manifest describes. It removes every file SQLite reads as part of the
database there (`-journal`, `-wal` and `-shm`), so nothing left beside it reaches the restored one, and then
puts the checked copy over the database in one rename. After copying it **checks what it restored**
— SQLite's integrity check, every table's row count and the blob count against the manifest, and
every blob's content against its name — and fails loudly if anything differs. `verify` prints the
same counts for the data in place, which is what to compare on a second machine.

**If a restore stops part way**, do the same restore again, with `--force`, before you start the
instance: it clears what the first one left. At every moment there is a whole database in place, the
one that was there or the snapshot's ([#5164](https://github.com/openzigs/onyourleft/issues/5164)),
unless the one that was there could not be read to begin with. The database goes first and the
riders' files after it, so a restore that stopped between the two has the snapshot's database and
not all its files. Do not start the instance in between.

Changes still only in the old database's `-wal` file are put into it first. If that cannot be done,
because the disk is full, the file may not be written or another program has it open, the restore
stops and nothing is lost. If it can never be done, a failing disk for example, and you can do
without those changes, move `instance.sqlite` and its `-wal` and `-shm` files somewhere else
together, then restore.

A restore that fails is written to the operator log too, unless an `instance.sqlite-journal` is
beside the database: opening the database would play that file into it, so the restore leaves both
closed and says so. Two restores cannot run into one place at once: `instance.sqlite.restore-lock`,
an empty file, stays beside the database for that. The files' folder cannot be a volume of its own,
since a volume cannot be renamed: the restore refuses one before it changes anything. Set
`OYL_INSTANCE_BLOBS` to a folder inside that volume, and once the restore has finished, remove the
old files at the top of the volume by hand: they are riders' files from before.

**The files it replaces** are moved to `blobs.replaced`, beside the new ones, and removed at the
end. If they cannot all be removed, the restore is complete all the same, says so, and has
`"oldFilesLeft":true` in its report. Remove that folder by hand: it holds riders' files from before.
The next restore tries that first, and stops if it cannot. A copy of the snapshot that a stopped
restore could not remove (`instance.sqlite.restoring`, `blobs.restoring`) holds riders' data too: a
stopped restore's message names it, and the next restore tries to remove it first and stops if it
cannot. Then remove it by hand. A restore needs room for a second copy of the data, and for a third
while `blobs.replaced` is still there.

A rollback by `deploy.sh` runs the restore of the image it goes back to. So the first rollback after
the update that brought all this ([#5164](https://github.com/openzigs/onyourleft/issues/5164)) still
restores the way the image before it did.

**If `deploy.sh` says that the snapshot did not restore**, do not start the instance: what is in
place is the new build's data, or the snapshot's without all its files. Put right what the line
names.

- **After `deploy.sh --rollback`**, run that again: it does the same restore first, and everything
  after it. When the line gives no reason, run only the first of the two commands below, to see the
  restore's whole output, and then `deploy.sh --rollback` again.
- **After a deploy that went back by itself**, `.deployed` does not name that snapshot, and
  `--rollback` would go back to an older one. Restore the one the line names by hand, in the folder
  of `compose.yaml` (on a VPS, with `sudo` before each `docker`), and do the steps after it:

```bash
docker compose run --rm --no-deps --entrypoint node backup \
  src/operator/cli.ts restore "/backups/pre-deploy/<snapshot>" --force &&
  docker compose run --rm --no-deps -T instance node \
    src/operator/cli.ts instance-key rotate
```

The second command rotates the instance's key, as `deploy.sh` does after its own restore, and runs
only when the restore succeeded. That the restore itself reports `"rotated":false` is expected: the
`backup` service holds no secret. If the second command fails, go by what it says:

- **"This instance has made no keys yet"**: there is nothing to rotate, and you can go on.
- **"`OYL_INSTANCE_SECRET_KEY` is not set"**: you can go on only if this instance has never had that
  secret. On a VPS, and at home unless you set it yourself, the instance makes the secret on its
  first start and keeps it in its secrets folder, so there this answer means that the secret was not
  found. Put the folder right (the emergency kit holds the secret) and run the second command again,
  alone, **before you start the instance**: a start without the file makes a new secret, which does
  not open the keys.
- **Anything else**: put right what it names and run it again, alone, before you start the instance.

Then start the image from before that deploy. On a VPS, deploy the tag that `.deployed` names again.
When that file is not there, or names no tag, run `docker compose up -d`: `OYL_INSTANCE_IMAGE` in
`.env` names the image from before. At home, run `bash deploy.sh --image <image>` with the image
that the line "rolling back to" named.

When the reason says that nothing in place was changed, or that the database is still there with
everything it held, the data from after the snapshot is still whole, and restoring gives it up. That
is not so when it also says that an earlier restore stopped part way.

Once its files are in place, a restore **rotates the instance's encryption key** ("The instance's
keys", above), which needs `OYL_INSTANCE_SECRET_KEY` and `OYL_INSTANCE_ORIGIN`. `deploy.sh`'s
rollback restores in the `backup` service, which holds no secret, and so rotates afterwards in the
`instance` service.

A restore has been **performed** in a test, not only written: `apps/instance/src/operator/commands.test.ts`
backs up a populated instance while it is open and writing, restores the snapshot into an empty
place, and reads a known activity record back through the store — and does the same with a snapshot
`backup-loop` made to serve a "back up now" (#2606). Restoring **on a second machine**
is an owner's step — see [issue #733](https://github.com/openzigs/onyourleft/issues/733).

### After a restore from a compromise: end every rider session and invite

```bash
docker compose exec instance node src/operator/cli.ts rider-tokens revoke
docker compose restart instance
```

The database holds only each session token's and invite code's SHA-256, so a snapshot leaks none of
them. But a token or code read on the old machine while it served (from a request, or its memory)
still works on the restored copy until it expires: a session after 30 days, an invite after 7. When
the old machine may have been compromised, run this before riders reach the restored instance
([#3886](https://github.com/openzigs/onyourleft/issues/3886)). In one transaction it **revokes every
rider session** not already revoked, **voids every unused invite** whatever its expiry (its life
is ended at 0, a moment every clock has passed, so registration refuses it as expired even when the
new machine's clock ran fast,
[#3900](https://github.com/openzigs/onyourleft/issues/3900); one voided by an earlier run is not
counted again) and **every unused link code**, whatever its expiry
([#3889](https://github.com/openzigs/onyourleft/issues/3889); spent, as revoking a device spends the
ones it minted, so a fast clock on the new machine cannot leave one to come back to life once it is
put right, [#3894](https://github.com/openzigs/onyourleft/issues/3894)), and writes `rider_tokens_revoked` to the operator log with two counts
(`sessions_revoked=…,invites_voided=…`) and nothing else. Its report is the same two counts.

A running instance refuses the old tokens on its next HTTP request. A room socket or an event stream
opened before the command is not an HTTP request: it stays open until the instance restarts, which
is why the restart follows the command.

Riders are not locked out: a device signs in again with its own device key, which the restore kept.
Invites you still want sent are minted again from Moderation.

It does not end an admin page or setup session (each lasts 2 hours at most). Those are
`owner-claim reset`'s, below, which also clears the claimed owner, so the owner claims the instance
again afterwards; with `OYL_INSTANCE_OWNER_KEY` set, the reset leaves that key the owner, so change or
unset it as well (and `OYL_INSTANCE_DEPUTY_KEY` the same way), then `docker compose up -d instance`,
since a restart does not read `.env` again. Nor does it void an email recovery token: one mailed before
the snapshot works for 30 minutes from its mailing, so keep riders off the restored instance until 30
minutes after the snapshot was taken, which is almost always long past. Nor does it touch recovery
codes: they never expire, and one spent after the snapshot is unspent again in the restore, so riders
replace theirs with the full reset once they are back in ([the VPS runbooks](self-hosting/vps-runbooks.md#2-incident-the-box-may-be-compromised)).

## Erasing a rider's account when they email to ask

⚠️ **On the project's hosted instance, never run this command**: follow
[`vps-runbooks.md` §5](self-hosting/vps-runbooks.md#5-a-deletion-request), where a recovery code
sent by mail is never looked up or used. What follows is only for an operator who chooses to take
recovery codes by mail.

```bash
node src/operator/cli.ts account-erase              # what it would erase; erases nothing
node src/operator/cli.ts account-erase --confirm    # erases it
```

**When to use it:** only if you choose to take recovery codes by mail, when a rider who no longer
has the app, or whose app can no longer sign in, emails one to have their account deleted. A rider
who still has the app deletes their own account from it; this command is not for that, and not for
an account you have only a name for.

⚠️ **The project's own instances no longer take this route** (#3982): a mailed recovery code is a live
credential sitting in two mailboxes, so they delete only from the app, and a rider who lost their
device signs in again with *Recover my account* first
([`vps-runbooks.md` §5](self-hosting/vps-runbooks.md#5-a-deletion-request)). The command stays for an
operator who chooses to take codes by mail; if you do, tell the rider to replace their codes once
they can, and delete the mail.

**The rider's recovery code proves the account is theirs** (the owner's ruling of 2026-10-27), never
a display name, which is neither unique nor secret. The command reads the code from **standard
input**, one line, in either case, with or without its hyphens or spaces. It refuses a code given on
the command line, because the line ends up in the shell's history and the process list, and it
prints the code nowhere. Paste it at a prompt that does not echo, rather than into the command:

```bash
read -rs CODE   # paste the code from the email, then Enter
docker compose stop instance   # before --confirm: see below
printf '%s\n' "$CODE" | docker compose run --rm --no-deps -T instance node src/operator/cli.ts account-erase
printf '%s\n' "$CODE" | docker compose run --rm --no-deps -T instance node src/operator/cli.ts account-erase --confirm
docker compose start instance
unset CODE
```

Without `--confirm` it erases nothing and prints the **one** account the code matches: its id and
how many device keys, activities, open rooms it made and race results it holds, never a name or a
coordinate. With `--confirm` it erases that account exactly as a rider's own erasure from the app does
(`DELETE /v1/account`): every room it made is ended and its route deleted first, then every file no
other rider also sent, then every row the account owns. The moderation log is kept, as it is for any
erasure, and so is a room's own report about the rider, without its two power figures
([moderation](moderation.md)). It reads the account back as gone, and prints the same counts with `"erased": true`.

A code that is not the shape of one, matches no account on this instance, or was already used
**erases nothing**, and the command says which. If you take codes by mail, ask the rider for a code
they have not used. If they have none left, the command cannot help. After an erasure the account's
codes went with it, so the same code then matches nothing.

**Stop the instance before `--confirm`.** Two locks the erasure relies on hold only inside one
process: the one that orders ending a room against making one on the same route
(`apps/instance/src/rooms/rooms.ts`), and the one that keeps a file another rider sends at the same
moment from being deleted as this account's (`apps/instance/src/sync/content-lock.ts`). A command run
beside a live instance shares neither, so a room or an identical upload in the same instant could
lose its file. The dry run without `--confirm` reads only, and is safe with the instance running.
`load-accounts erase` has the same limit. The test is `apps/instance/src/operator/account-erase.test.ts`.

## Upgrading

Migrations are **an explicit step the deploy runs before the new version starts**, never something
the server does to itself:

```bash
node src/operator/cli.ts migrate
```

It writes a marker beside the database while it runs, so an instance starting at the same moment
waits — not ready, room sockets refused — rather than reading a database mid-migration. Started
against a database that is **behind** its build and not being migrated, the instance **refuses to
start and names this command**. Against one that is **ahead** (a newer build migrated it), it
refuses too: run the newer build, or restore a snapshot taken before it.

A `migrate` is **all or nothing** (#3942): every migration it applies, and the record of each, is one
transaction. If one fails, the database is left exactly as `migrate` found it, with nothing
half-applied and nothing recorded, so once the cause is fixed the same command runs again from the
start.

On the home machine, `bash deploy.sh` in a release's folder (or
`bash apps/instance/deploy/home/deploy.sh` in a checkout) does all of it: pulls the release's image by
its digest (#2786), or builds the checkout, snapshots the data, starts the new build (Compose runs `migrate` first), waits for
`/ready`, and **rolls itself back** — the previous build, with the snapshot restored — if the new one
never becomes ready. `deploy.sh --rollback` does the same by hand. Every migration has a tested
`down` (ADR 0037 D-6), but a rollback restores a snapshot rather than migrating down, because a
`down` that drops a table drops its rows. ⚠️ **Migration 0055's `down` destroys consent evidence**
(#3918): it drops every rider's username and the date each gave the explicit consent to health data,
which the privacy policy may have to show. Take a backup first, and keep it, before anything migrates
below 0055. **Migration 0059's `down` does the same** for which wording of that consent each rider
agreed to (#3515): back up and keep the backup before anything migrates below 0059. **So does
0066's** for each consent a rider gave before agreeing again to a later wording (#3982).

⚠️ **A database migrated by a build of an unmerged branch can hold its migrations out of order**, and
then no build of `main` migrates it, up or down: `migrate` stops at once with *"corrupted migrations:
expected previously executed migration … to be at index …"* and changes nothing. A release never
does this; a test build of a pull request can. The known case is a build of #4220's branch from
before `main` gained migration 0064, which recorded 0065 with no 0064 (#4299). On such an instance,
**with that branch's build**, copy the database file and run `node tools/migrate.ts <database file>
down`, which undoes 0065 and drops every free write-up count it kept; then deploy `main`, whose
`migrate` applies 0064 to 0067 in order.

## Shutting down, sleeping and rebooting

`docker compose stop` sends SIGTERM: every room socket is closed `1001 server-stopping`, every result
already final is written (a race rider's result is written the moment they cross the line), and the
database is closed. A race interrupted this way — or by a sleep, a reboot or a power cut — **does not
resume**: when its riders' apps reconnect they are told `room-closed` in words (4005). A result is
on disk only for riders who had already finished. A **group ride** has no result to lose and opens
again, empty, for whoever rejoins it — from the start of the route. Every ride goes on recording on the rider's own
device, whatever happens to the instance (ADR 0036 D-3).

## Claiming the instance from the app

The instance's **owner** — the operator, who reaches Operate and the admin pages and moderates — is
whoever holds **the owner key**. There are two ways to set it
(ADR 0080 D-3, written in [#2795](https://github.com/openzigs/onyourleft/pull/2795);
[#2782](https://github.com/openzigs/onyourleft/issues/2782)):

- **`OYL_INSTANCE_OWNER_KEY` in `.env`**, the device key copied from the app, as before. **When it is
  set it always wins**: no claim can be made, and every existing install is unchanged.
- **A claim from the app**, when `OYL_INSTANCE_OWNER_KEY` is empty. The setup page on the server
  machine (`http://localhost:8788/setup`, #2784) shows a **claim code** with the instance card as one
  QR (#2783). The tablet scans it inside the app, pins the card's fingerprint, and sends the code on
  `POST /v1/auth/owner-claim`, **sealed** to the instance and signed by the tablet's device key, so
  nobody between them — the tunnel included — can read the code or put another key in its place. The
  claim then **waits**: the tablet and the setup page each show **six digits** worked out from the code
  and the tablet's key, and only when you confirm on the setup page that they match does that key
  become the owner key. A **No** voids the code; make a new one and scan again.

**In the app** ([#2823](https://github.com/openzigs/onyourleft/issues/2823),
[#2828](https://github.com/openzigs/onyourleft/issues/2828)): open **Instance**, press **Scan a
code** (or **Paste a code instead** and paste the line printed under the QR), answer **My server's
setup page** to *Where did this code come from?*, then press **Claim this server**. The app shows its
six digits large, in two groups of three as the setup page does. Once you have pressed **Yes** on the
setup page, press **Sign in as the owner** in the app: it signs the tablet in, says it now owns the
server, and the setup page's invite step opens. If you press it before the Yes, the app says to
confirm on the setup page first. The claim QR is the same `<card> <code>` line as a rider invite and
a code from another of your devices, which is why the app asks where the code came from rather than
guessing; nothing is sent until you press the button the answer opens.

What to know about it:

- **The claimed key is kept in the database** (`instance_owner`, migration 0047), and every owner
  check reads it there on every request, so a claim and a reset apply at once, with no restart. It is
  in your backups, like every account.
- **A claim code** lives ten minutes, is used once, and is kept only as its SHA-256; making a new one
  voids the last, a waiting claim included. Only one claim can wait at a time.
- **Every refusal is one sentence**: a wrong, used or expired code, a claim while another waits, the
  deputy's key, and an instance that already has an owner all get the same answer, so the answer says
  nothing about which it was. Redemptions are limited to 10 a minute from one address and 30 a minute
  from everybody, as an admin sign-in is.
- **The route is never answered in plaintext**, on an instance without `OYL_INSTANCE_SECRET_KEY` too:
  an unsealed claim is refused `sealed_required` and changes nothing. An instance with no secret has
  no keys to pin, so it can only take its owner from `.env`.
- **The operator log** records a code made, a claim confirmed or discarded (from the setup page, naming
  no athlete), and a reset (from the CLI). No entry names a code, a key or the six digits.

### Resetting the owner from the host

If the claimed tablet is lost, or the wrong device's claim was confirmed, reset the claim on the host:

```bash
docker compose exec instance node src/operator/cli.ts owner-claim reset
```

It clears the claimed owner key, voids every claim code, ends **every admin page session and every
setup session**, **reopens the first-run setup at its claim step** (#2784), and writes
`owner_claim_reset` to the operator log, in one transaction. Its report says whether a key was cleared
(`cleared`), how many admin sessions ended, and `ownerKeyFromEnvironment: true` when
`OYL_INSTANCE_OWNER_KEY` is set — in which case that variable is still the owner, as it was. The
instance is then unclaimed, and the owner claims it again from the setup page. Since
[#2858](https://github.com/openzigs/onyourleft/issues/2858) the reset also **makes a setup code**,
writes it to the `setup-code` file in the secrets folder and prints it with the page's address
(`setupCode`, `open`, `expiresAt` and `expiresAtLocal`), as `setup-code` does, so the setup page's
file is there at once; not while `OYL_INSTANCE_OWNER_KEY` is set. A rider who recovered
their account with a recovery code holds a new device key, so they reset and claim again too, just as
they would edit `.env`.

## The first-run setup page

A fresh install needs no `.env` edit for its owner, its secret or its registration mode: the instance
serves a **setup page on the server machine** that walks the owner through them (ADR 0080 D-1, D-2,
D-6, D-7; [#2784](https://github.com/openzigs/onyourleft/issues/2784)).

- **Where**: `http://localhost:8788/setup`, on the loopback listener (`OYL_INSTANCE_ADMIN_LOOPBACK_PORT`,
  8788 in the home deployment), **with the admin pages on or off**. Type `localhost`, not `127.0.0.1`:
  any other address is told which one to open. Through the tunnel or the tailnet every `/setup` path is
  `not_found`, as a path with no route is.
- **Not while the address is the template's example**
  ([#2855](https://github.com/openzigs/onyourleft/issues/2855)): an `OYL_INSTANCE_ORIGIN` still on
  `your-tailnet.ts.net`, as `instance.env.example` ships it, has the right shape, so the instance
  starts. It is then run as an instance with **no** address: no accounts, and no keys, card or
  emergency kit made for a name that is not its own (the keys are bound to the origin, so keys made
  for the example would not open once it is corrected). Every `/setup` address answers one page,
  *Set this server's address first*, with no box for a code; no setup code is made, and the log says
  `{"event":"example-address","open":"http://localhost:8788/setup"}`, never the address. Set the
  origin and start the instance again.
- **The setup code**: the instance makes one at **every start** while the setup is open and writes it
  to the file `setup-code` in the secrets folder beside `compose.yaml` (`OYL_INSTANCE_SECRETS_DIR`),
  owner-only. The log says where it is, never what it is:
  `{"event":"first-run-setup","open":"http://localhost:8788/setup","codeIn":"secrets/setup-code",…}`.
  The file and the log line say when it stops working by this machine's clock with the zone named
  (`validUntilLocal`, `2026-11-19 05:30 EST`), beside the UTC time (#2858); in a container with no
  `TZ` that zone is UTC, and it says so.
  A code works once, for ten minutes; restart the instance (`docker compose restart instance`) for a
  new one, or print one on the host:

  ```bash
  docker compose exec instance node src/operator/cli.ts setup-code
  ```

  which writes the file too and voids the code before it. A wrong, used or expired code gets one
  sentence; ten attempts a minute from one address, thirty from everybody, and the next is refused
  even with the right code.
- **The steps**, each of which the operator log records from the source `setup`, naming no athlete:
  1. **Claim** — a claim code as a QR with the instance card, the tablet's claim, and the six digits
     compared on both screens ([Claiming the instance from the app](#claiming-the-instance-from-the-app)).
     Before the code is shown, and beside it, the step names the address the tablet will use
     (`OYL_INSTANCE_ORIGIN`) and says what the tablet needs first: on `OYL_INSTANCE_REMOTE_PATH=tailnet`
     (or, with no path named, a `ts.net` address) the Tailscale app, signed in and on; otherwise, to be
     online. It gives `<origin>/health` to open in the tablet's browser as the check. On the
     `cloudflare` path with `OYL_INSTANCE_TUNNEL_READY_URL` set it also says whether the tunnel is
     connected, asked as Status asks it; on a tailnet the instance cannot tell, and says nothing (#2855).
     Until a tablet scans it the step keeps showing the **same** QR, with an *I’ve scanned it* button
     that loads the step again; no setup page reloads itself (WCAG 2.2.1), so the code beside the QR
     stays selectable. The code is held in the instance's memory for the session that asked for it,
     never in the database. Once its ten minutes are over it is dropped from memory and no longer
     drawn, and the step says once, to the session that was shown it, *That code ran out. Show a new
     one.* After *Yes* the step says the tablet now owns the server, before the next step.
  2. **Tailnet** ([#2817](https://github.com/openzigs/onyourleft/issues/2817), ADR 0079 D-2, D-8) —
     after the claim and before the passkey, because a passkey is bound to the address. It shows the
     address the **running** server's card names, read on every load, and whether it is a `ts.net`
     name, a problem when `OYL_INSTANCE_REMOTE_PATH` is `tailnet` or `funnel` and it is not, and a
     problem when no card can be drawn (no keys opened) or when the keys held do not open at this
     address, which is what a changed origin leaves: it asks the keys back as a device's
     `GET /v1/instance/keys` does, not only the card. It says how riders join (invitation or
     machine sharing, each on their own Tailscale account, never the owner's) and shows the access
     rule of [3a.2](self-hosting/home-machine.md#3a-your-tailnet-no-domain) to copy; on `funnel` it
     says what Funnel changes. **It changes no setting**: `OYL_INSTANCE_ORIGIN` is `.env`'s alone
     (ADR 0080's table). Before its collapsed block says how to change the address (`.env`, then
     `bash deploy.sh`, whose round trip checks the running origin against the name `tailscale serve`
     answers on, then `instance-key reset`, because the keys are wrapped under the origin), it says
     that the server makes new keys and so a new identity, that every device must scan the new card,
     and that every passkey bound to the old host stops working. *Check now* reads the address and
     the keys back after the restart. On `cloudflare` it
     says there is nothing to set up; with no path named, that it cannot check a tailnet.
  3. **A passkey** — optional: the commands to add one on the admin pages and confirm it on the host
     are in a collapsed block for people comfortable with the command line.
  4. **The emergency kit** — offered **once** per setup session, with no passkey
     ([The instance's secrets](#the-instances-secrets)). The page does not change after the download
     (it carries no script), so it says so before the button. Once taken, it says how to get it again
     if the save was cancelled: a new setup session, whose code the `setup-code` command shown on the
     page makes, may download it once more (ADR 0080 D-4's "once" is per session; #2858).
  5. **Backups** — whether the last backup reached both folders ("on this computer" and "the copy kept
     elsewhere"), how long ago it ran by the server's clock ("14 minutes ago", never a UTC time), and
     **Back up now**; while a backup waits the step has a *Check now* button. Where something else makes
     the copy, as on a VPS (`OYL_INSTANCE_OFFBOX_SEPARATE`, [Backup](#backup)), the step says that instead,
     and how to check it, and claims nothing of how the copy went. A backup made **before
     the claim** — the backup service's start-up one, on a fresh install — does not hold the owner's
     account: the step says so, and *Back up now* is taken regardless of the 15-minute gap until a
     backup made since the claim has run (#2858). The folders
     are `OYL_BACKUP_DIR` and `OYL_OFFBOX_DIR` in `.env`, named only in the step's collapsed command-line
     block: the `backup` service is started with them, so the page checks and explains and cannot
     choose them.
  6. **Who may join** — the registration mode, in plain words (*Anyone can join*, *I approve each new
     rider*, *Only people I invite*, *Nobody new*; stored as `open`, `approval`, `invite`, `closed`).
     Its one button saves the choice and moves on. The one chosen here is kept in the database and
     **wins over `OYL_INSTANCE_REGISTRATION`** until it is cleared (ADR 0080 D-6).
  7. **Invite a rider** — one invite, as a QR with the card, once the owner's tablet has signed in to
     the instance. The app does not sign in by itself after the claim, so until it has the step says
     what to do on the tablet. The session that made the invite sees it again on the step until a
     rider uses it (#2858); it is held in memory only, so after a restart the step says it was made.
  8. **AI write-ups** — optional ([#2792](https://github.com/openzigs/onyourleft/issues/2792)). The
     step looks for Ollama at the address in `OYL_INSTANCE_ANALYSIS_MODEL_URL` if one is set, then at
     `http://ollama:11434` (the Compose `ollama` service), `http://host.docker.internal:11434` and
     `http://127.0.0.1:11434` (an Ollama installed on the host), each held to the rule for a local
     model address. With none it says so in one sentence and is skipped with *Next step*. With one it
     lists the models Ollama has, each with how well it fits the graphics card — read from what
     Ollama has loaded, never guessed from a file's size — and downloads the model whose name the
     owner types (`POST /api/pull`), showing how far it has got when *Check now* is pressed. **It
     names and recommends no model** (ADR 0046's amendment of 2026-11-14, point 8). *Use …* saves
     that model and its address as the local model, as the app's AI backend section does
     ([Analysis model](#analysis-model)), so the next write-up runs on it with no restart, and loads
     the model once so the page can say how it fits. A download is logged `analysis_model_pull` and
     the choice `analysis_settings_set`, naming no model. Nothing Ollama says about a download is
     shown or logged, only its byte counts: its words can carry a path under the host user's home.
  9. **Finish** — where the server stands: the owner claimed, the kit downloaded or not, backups
     working or not, who may join, the invites made, and whether AI write-ups are on. The page is
     then `not_found` for good, after a restart too; only `owner-claim reset` reopens it. The *Setup
     is finished* page carries its stylesheet inline, allowed by its hash in that response's CSP,
     because `/setup/setup.css` has gone with the rest.
- **Leave whenever you like.** The step is kept in the database, so coming back — after a restart, with
  the new code — resumes it. A setup session ends after 15 minutes without use and 2 hours after the
  code was typed.
- **A restart while the claim QR is showing voids that claim code** (#2858): the page that showed
  it went with the process, so the code is not left working unseen. The claim step then says the
  server restarted and to show a new code.
- **Every command a setup page names is written whole, in a block to copy** (#2858): one click
  selects all of it, since the pages carry no script.
- **After the finish, `/setup` on the server machine** answers the small *Setup is finished* page
  (a 404, setting nothing), not the raw `not_found` of a missing route (#2858). Every other setup
  path, and every path through the tunnel or the tailnet, is still byte-identical to a missing route.
- **With `OYL_INSTANCE_OWNER_KEY` set the setup is done from the first start**: no code is made and
  nothing is served at `/setup`. Every install from before #2784 is unchanged.
- **While the instance is unclaimed and holds no account, every registration is refused**, whatever the
  mode, so a stranger who finds the address first gets no account (ADR 0080 D-3).

### The registration mode from the host

```bash
docker compose exec instance node src/operator/cli.ts registration set approval   # or invite, open, closed
docker compose exec instance node src/operator/cli.ts registration clear          # back to .env
```

A new rider meets the mode at once, with no restart, and Status shows it. `clear` returns to
`OYL_INSTANCE_REGISTRATION`. Each is a `registration_mode_set` entry in the operator log.

## The Operate area

The app has an **owner-only area for running the instance** — Operate ([#2601](https://github.com/openzigs/onyourleft/issues/2601)).
It is reached through the same device-key sign-in and the same sealed, end-to-end encrypted channel
as everything else ([ADR 0047](adr/0047-end-to-end-encryption-between-the-app-and-its-instance.md)),
so the instance gains no new login. The server half is [#2602](https://github.com/openzigs/onyourleft/issues/2602):

- **The owner's alone.** Every `/v1/operate/*` route is answered only for the athlete whose device
  holds the owner key: `OYL_INSTANCE_OWNER_KEY`, or the key a claim recorded (above). Anybody else — **the deputy included**, and a rider awaiting
  approval or suspended — is answered `not_found`, exactly as an address with no route. The deputy is
  a second moderator, not the operator (ADR 0046 D-9 Q9), and keeps the Moderation screen. The check
  is made by the instance on every request, never only by hiding a button.
- **Sealed, or not served.** Every Operate route is sealed-only. On an instance with no
  `OYL_INSTANCE_SECRET_KEY`, which seals nothing, every Operate route answers `unavailable` and names
  that variable: the owner's area is never served in plaintext through the tunnel.
- **The operator log.** Every action taken as the operator is written to an append-only log
  (migration 0040) **in the same transaction as the change**, so an action is applied and logged or
  neither: from the app, naming the owner's athlete, and from the CLI on the host
  (`node src/operator/cli.ts …`, the owner's ruling of 2026-11-14), naming **no athlete**, because
  the CLI is run by whoever can reach the data, not by an account. The commands that change state —
  `migrate`, `backup` (each run of `backup-loop` too), `restore`, `room-open`, `model-key set|clear`,
  `instance-key init|rotate|rotate-identity|reset`, `load-accounts add|erase`, `account-erase
  --confirm`, `analysis-settings clear|others`, `admin-code`, `owner-claim reset` and `rider-tokens
  revoke` — are logged. Reads are not, but for the admin pages that show riders: each time one is
  opened ("What is logged", below). From the app, "back up now" is logged as `backup_requested`. A command whose work is files (`migrate`, `backup`, `restore`) logs once the
  work has ended and says `logged` in its report; a restore logs into the database it restored, so a
  snapshot from before migration 0040 is `logged: false` until `migrate`. **The command succeeds when
  its work did**: if its entry cannot be written (a full disk, a lock held too long), it reports
  `logged: false` and prints a line on standard error naming SQLite's result code, and still exits 0,
  so a log write never stops a deploy whose migrations applied. Since #2618 such a command never logs
  `failed` for work that succeeded: a detail outside its vocabulary is not written at all. An entry carries when, where from (`app`, `cli`, or since #2641 the admin pages'
  `admin_tunnel` and `admin_loopback`: see "Admin pages", below), the action, a
  short detail and the outcome: `done`, `refused` or `failed`. The detail is written only from a
  closed list of words and counts **for that action** (`applied=2` for `migrate`, `cleared` for
  `model-key clear`): anything else, including a word another action uses, is refused with the
  action, so a detail is never free text, a key or a position. Since #2618 each count is held to a
  plausible range for what it counts (`blobs` at most 10 000 000, `applied` at most 1 000), and two
  words that contradict each other (`ride,race`) are refused. The schema also holds it to lower-case
  letters, digits, `_`, `=` and `,`, at most 200 characters, and no NUL (migration 0051). The owner reads it
  at `GET /v1/operate/log`, newest first (`?limit=` 1–200, `?cursor=`).
- **What erasure and `migrate … down` do to it.** As with the moderation log
  ([`docs/moderation.md`](moderation.md) §"What the log is, and what erasure does to it"), two SQLite
  triggers refuse any `UPDATE` or `DELETE`, **erasing an account keeps every entry** (it has no
  foreign key to the account), and `migrate … down` refuses to undo migration 0040 while the log holds
  a single entry.
- **What `restore` does to it.** The log lives in the database, so a restore puts back the log as
  it was when the snapshot was taken: **the entries the replaced database recorded after that
  snapshot are gone**, and the restore's own entry follows the snapshot's last one. A gap after a
  restore is expected, not a sign of tampering; the snapshot directory you restored from dates it.
- **Where it is in the app** ([#2603](https://github.com/openzigs/onyourleft/issues/2603)). Signed in
  as the owner, the Instance screen shows **Operate this instance**, which opens
  `#/settings/instance/operate`: the sections below, then the operator log, newest first, a page at
  a time. The deputy and every other rider see no such button, and anybody who opens
  the address is told only that their account is not the owner. A device that cannot seal — no
  instance card, or a copy of the app loaded from a website — is told so and asks nothing.
- **Status** ([#2604](https://github.com/openzigs/onyourleft/issues/2604)). The first section of
  Operate, read from `GET /v1/operate/status`, which changes nothing and so logs nothing: each check
  `GET /ready` makes (database, migrations, rooms), the version, the deployed commit, the registration
  mode, how long the process has been up, free and total space on the disk holding the database (and
  on the blob directory's, when that is another device) with a warning under 10 % free, the last
  backup (the `backup` service's newest snapshot, its off-box outcome and the service's interval, from
  its record — [#2606](https://github.com/openzigs/onyourleft/issues/2606); "not recorded" until it
  has made one), the tunnel, how many athletes are active, awaiting approval and suspended, how many
  rooms are open and analysis jobs waiting or running, and the instance keys' state. ⚠️ **On Docker
  Desktop (Windows or macOS) the disk figures are Docker's own virtual disk**, not the host drive it
  is stored on: the `data` volume lives inside Docker's virtual machine, and nothing in a container
  can see the drive under it. A full Windows drive can leave the 10 % warning quiet, so watch that
  drive yourself. On a Linux host the figures are the host's own file system. **Counts and
  names only**: no name, id or row of anybody, no path on the host, and no environment variable's
  value but the registration mode and the commit — never a secret, a token or a key. When the
  instance runs this repository's own source (`OYL_INSTANCE_SOURCE_URL` empty, or in this
  repository), the app shows a **Compare with main** link to GitHub's compare page for the deployed
  commit. It is only a link you open in your browser: **neither the app nor the instance asks
  GitHub anything**. A modified instance shows its commit alone.
- **Accounts** ([#2605](https://github.com/openzigs/onyourleft/issues/2605)). The second section of
  Operate, read from the same `GET /v1/operate/status`: how many accounts are **awaiting approval**
  and how many are **suspended**, each with a link that opens the Moderation screen
  (`#/settings/instance/moderation?section=approvals` or `?section=suspended`) with that section's
  heading focused, and, on an `invite` instance, a link to its invitation. Approving, refusing,
  lifting a suspension and inviting are done on the Moderation screen; Accounts has no control of
  its own and sends nothing. It also shows the **registration mode** with one sentence on what it
  means, and how to change it: the app **does not change it** (the epic's decision 2). Set
  `OYL_INSTANCE_REGISTRATION` in the `.env` beside `compose.yaml` and run
  `docker compose up -d instance`, which recreates the container with the new value;
  `docker compose restart` does not read `.env` again. The deputy keeps the Moderation screen,
  reached from the Instance screen, and sees no Operate.
- **Backups** ([#2606](https://github.com/openzigs/onyourleft/issues/2606),
  [#2607](https://github.com/openzigs/onyourleft/issues/2607)). The third section of Operate, read
  from `GET /v1/operate/backups`: the records the `backup` service writes, newest first, each with
  its time, age, size, row and blob counts and how its off-box copy went, with a warning on a failed
  off-box copy, on a failed run (named by its error, never its message) and on a newest scheduled
  snapshot older than twice the interval. **Back up now** asks for a snapshot after a plain
  confirmation saying that the oldest snapshot beyond the number kept is removed, as a scheduled run
  would remove it; while the request waits, the button is replaced by "Waiting for the backup
  service" and the list is read again every 5 seconds until the snapshot's record appears. A refusal
  (`too_many`) shows the instance's sentence and leaves the list as it was. See "Backup", above. The
  route set has no restore, and neither has the app: the section shows the **steps** of "Restore",
  above, as the home deployment's commands, with the snapshot you pick filled in by its directory
  name under `/backups` (the folder `OYL_BACKUP_DIR` is mounted at inside the `backup` service; a
  one-off such as the pre-deploy snapshot under `/backups/pre-deploy`). The instance never sends a
  host path, so none is shown.
- **The AI backend** ([#2609](https://github.com/openzigs/onyourleft/issues/2609), its instance
  half; the panel is [#2611](https://github.com/openzigs/onyourleft/issues/2611)).
  `GET`, `POST` and `DELETE /v1/operate/analysis`: the local model's settings over `.env`, which
  sources riders are offered, and the switch for other riders' analysis on the local model, off by
  default. §"Analysis model" above says what each does. The read shows whether your own hosted key is
  held and for which origin, **never the key**.
  [#2610](https://github.com/openzigs/onyourleft/issues/2610) adds three more, the owner's alone and
  sealed like the rest. `GET /v1/operate/analysis/models` lists what the local server offers: for
  Ollama, each model's size, parameters and quantisation, whether it lists `tools`, and how much of it
  is in GPU memory — all, part (a percent) or none for a loaded model, and **not known until it is
  loaded** otherwise, because Ollama does not say how much memory the card has; another
  OpenAI-compatible server gives names alone. `POST /v1/operate/analysis/check` asks one model a fixed
  question with one fixed tool — no ride and nothing of any rider's — and says whether it called the
  tool (`tools-ok`), one check at a time, logged `analysis_model_checked`. ⚠️ **Asking Ollama for a
  model loads it, which may unload the model a rider's job is using.** `GET /v1/operate/analysis/jobs`
  counts the queue and the last seven days' jobs, failures by code, and lists the newest 50, each
  marked yours or another rider's — never which rider, and never a job's input or write-up. The
  address is checked on every request to the server, as a job's is.
  In the app ([#2611](https://github.com/openzigs/onyourleft/issues/2611)) this is Operate's **AI
  backend** section: what the local model is now and where it is set, a switch for each source riders
  are offered and the switch for other riders, the local server's models with their GPU fit, **Check
  it calls tools** and **Save this model** (offered only after that model's check said `tools-ok`),
  whether your own hosted key is held — set, replaced or removed on the Instance screen, never here —
  the jobs, and **Return to .env**. No model is recommended or picked for you.
- **Rooms** ([#2612](https://github.com/openzigs/onyourleft/issues/2612)). `GET /v1/operate/rooms`
  lists every open rider's room, newest first — the rooms Status counts: whether it is a group ride,
  a race or a lap race, private or public, its phase (waiting to start, counting down, under way,
  finished), when it was made, its host's display name and the display name of each rider in it,
  with a count. What is in a room comes from the room worker holding it, asked over its IPC; a room
  no worker holds has nobody in it. **Only names**: never a rider's place, distance, speed, power,
  heart rate, Discord id or account id. A name you may not see — a rider who blocked you, say — is
  shown as "a rider". `POST /v1/operate/rooms/{roomId}/end` ends one, with `reason` (`abuse`,
  `stuck`, `maintenance` or `other`) and `confirm`, the room's **short code**: the first six
  characters of its id, shown beside it. In the app, **End room** cannot be pressed until you have
  typed that code, and the route itself refuses a request without it, so nothing changes and nothing
  is logged. Ending a room is the same close as a room that is over by itself: its route is deleted
  (unless another open room rides the same bytes), every socket in it is sent `refuse room-closed`
  and closed `4005` (§"Room close codes"), a rejoin is refused, and its Discord voice channel is
  deleted. **Every result already final is kept**, as `docker compose stop` keeps them (§"Shutting
  down, sleeping and rebooting"); a race ended before it was decided has no published result, like
  one a restart interrupted. **No rider's trainer is touched**: a rider in an ERG workout inside the
  room goes on riding on their own, and their device goes on recording. The close and its
  `room_ended` entry (the reason, the kind and how many riders were in it) are written in one
  transaction. Rooms an operator opened with `room-open` are not listed. On an instance with no room
  router — the Durable Object adapter, not deployed — both routes answer `unavailable`.
- **Instance keys** ([#2613](https://github.com/openzigs/onyourleft/issues/2613)).
  `GET /v1/operate/keys` shows what `instance-key show` prints, public material only: the keys' state,
  the identity key's **full** fingerprint, the **instance card** whole (as text and as a QR code, so
  you can hand it to a rider), the current encryption key's serial, when it was made and when the
  instance rotates it by itself (30 days on), and how many older encryption keys are still held (each
  for 7 days after the next was made). Neither private half, nor anything derived from
  `OYL_INSTANCE_SECRET_KEY`, is ever in it. **Rotate the encryption key** (`POST
  /v1/operate/keys/rotate` with `{ "confirm": "rotate" }`, typed in the app) does what `instance-key
  rotate` does, with no `--drop-old` and no `--serial-above`: the old key goes on opening requests for
  its 7 days, devices pick the new one up from `GET /v1/instance/keys` by themselves, and nobody pins
  the card again. It takes the same key lease as the instance's own maintenance pass, so while that
  pass holds it the answer is `busy` and nothing is written. It is logged `instance_key_rotate`
  (`refused` with `busy`) in the same transaction as the rotation. `rotate --drop-old`,
  `rotate-identity` and `reset` each make every device pin again, or answer a leak, so they **stay on
  the CLI** (§"The instance's keys"). The section names them as commands and has no button for them.
  The instance's own admin pages never read this route through the tunnel (ADR 0069 D-2).
- **The tunnel's readiness.** Shown as **not known** unless you set
  **`OYL_INSTANCE_TUNNEL_READY_URL`** to cloudflared's own `/ready`. The home compose file runs the
  `tunnel` service with `--metrics 172.30.88.10:20241`, bound to its address on **`tunnel_metrics`**:
  an internal network (no route out) that only `instance` and `tunnel` join.
  `compose.yaml` asks `http://172.30.88.10:20241/ready` unless `.env` sets
  `OYL_INSTANCE_TUNNEL_READY_URL` (empty asks nothing). It uses the address, not the name `tunnel`,
  which resolves on both of the tunnel's networks. If 172.30.88.0/24 is already in use on the box,
  set `OYL_TUNNEL_METRICS_PREFIX` in `.env` (#2918): the subnet, the address in the command and this
  address all follow it.
  - **Why a network of its own:** cloudflared's metrics server serves more than `/ready`. It also
    serves `/metrics` (connector and edge details), `/config` (the tunnel's ingress: its public
    hostname and the origin it forwards to), `/debug/pprof` (profiling, which costs CPU) and
    `/diag`. None of these carries the tunnel token, but none is for the other containers either,
    so `ollama`, `backup` and `migrate` are not on that network. On a Linux host, processes on the
    host itself can still reach the address, as they can any container's.
  - **The address rule:** the address is held to the history index's rule (ADR 0040 D-6): `http:`
    only, its host a private address or a single-label name such as a Compose service. Anything
    else stops the instance at start, naming the variable.
  - **Each read:** a name is resolved on every read, every address it has must be private, and no
    redirect is followed. One two-second deadline covers the lookup, the request and its answer
    together, so a resolver that hangs cannot hold the page.
  - **What it shows:** **ready**, with how many connections cloudflared holds ready; or **not
    ready** for a `503`, no answer within the deadline, or anything else.
  - ⚠️ **Never publish that metrics port** (`ports:` on the `tunnel` service), and never put another
    service on `tunnel_metrics`. Leave the variable empty and nothing is asked.

## Admin pages

**With Funnel on** (`OYL_INSTANCE_REMOTE_PATH=funnel`, #2805, ADR 0079 D-3), the instance's public
listener answers every `/admin` path with `404`, whatever the request carries: Funnel puts that
listener on the internet with no rule in front of it. The pages on the server machine, below, and
the card on them are unchanged, and `OYL_INSTANCE_ADMIN_PAGES` stays as you set it.

The instance can also serve **admin pages of its own**, at `/admin`, for an owner who wants to run
it from a browser without the app ([ADR 0069](adr/0069-the-instances-own-admin-pages-and-a-tls-only-admin-channel.md),
[#2639](https://github.com/openzigs/onyourleft/issues/2639)). What exists so far is the sign-in and
the session ([#2641](https://github.com/openzigs/onyourleft/issues/2641)), the owner's passkeys
([#2642](https://github.com/openzigs/onyourleft/issues/2642)), a listener on the server machine
([#2643](https://github.com/openzigs/onyourleft/issues/2643)), and two read-only pages
([#2645](https://github.com/openzigs/onyourleft/issues/2645)): **Status** (`/admin/status`, where a
sign-in lands) and the **operator log** (`/admin/log`, 50 entries a page, newest first, *Older
entries* for the next); and since
[#2648](https://github.com/openzigs/onyourleft/issues/2648) the **AI backend** (`/admin/analysis`): the local model, where it is set and
whether it is on, the switches for what the instance offers riders, the models on the local server
with *Check it calls tools*, the queue, and *Return to .env*; and since
[#2646](https://github.com/openzigs/onyourleft/issues/2646) **Accounts** (`/admin/accounts`): how
many accounts await approval, are approved and are suspended, the registration mode with the steps to
change it in `.env`, and the riders waiting for approval, the longest wait first and 10 to a page
([#5119](https://github.com/openzigs/onyourleft/issues/5119)) — each one's display name, account id, when
they asked and whether they confirmed they are 18 or over, and nothing more (ADR 0069 D-9). A passkey
session can **approve or refuse** each, with a reason, through the same moderation route the app's
Moderation screen uses; the decision is written to the moderation log and, as
`registration_decided`, to the operator log in the same transaction. After a decision you are on the same page
of the queue, where the riders behind have moved up. If somebody else decides meanwhile, go back to the first page
to see who moved up. Suspending an account and lifting
that are on a rider's own page (below) and on the app's Moderation screen, and invitations stay on that
screen; and since [#2647](https://github.com/openzigs/onyourleft/issues/2647)
**Backups** (`/admin/backups`): the newest 50 records the backup service wrote, each in the app's
words with its database SHA-256, the snapshots it removed and the free space where snapshots and
their off-box copies go, and the steps to restore the newest snapshot on the host. A passkey session
can **back up now**, through the same route the app uses, so its rule (one waiting, or none in the
last 15 minutes) and its `backup_requested` entry are the route's own; a one-time code's session
asks for none on either listener (ADR 0069 Q-A). No page names a host folder. Restore stays on the
command line. Since [#2649](https://github.com/openzigs/onyourleft/issues/2649) there is also **Rooms**
(`/admin/rooms`): every open room, its kind, private or public, its phase, when it opened, its
host's display name and its riders by display name — never where anyone is, how fast or how hard —
and, in a passkey session, **End room** for each: pick why, type the room's code, and your passkey
is asked again. The route's own close runs: everyone in it is told the room closed (`4005`), nobody
can rejoin, results already final are kept and nothing reaches anyone's trainer; the operator log's
`room_ended` names the admin pages and the listener. Since
[#2650](https://github.com/openzigs/onyourleft/issues/2650) there is also **Keys** (`/admin/keys`): the keys' state,
the current encryption key's serial and when it rotates by itself, and the older keys held. **The
instance card and its fingerprint are shown only on the server machine's listener**
(`OYL_INSTANCE_ADMIN_LOOPBACK_PORT`), never through the tunnel, because a rider pins the card only
from a source the edge cannot write (ADR 0047 D-6): through the tunnel the page says to open it on
the server machine or run `operator instance-key show`. A passkey session can **rotate the
encryption key** by typing `rotate`; the route's key lease, its `busy` and its
`instance_key_rotate` entry are its own, the old key keeps working for 7 days and nobody pins again.
`rotate --drop-old`, `rotate-identity` and `reset` stay on the command line. Since
[#2651](https://github.com/openzigs/onyourleft/issues/2651) there is also **Recent problems** (`/admin/problems`,
beside the operator log): the instance's last problem lines since it started, newest first, each in
the app's words with the line as logged under it — the lines the log's one redaction already wrote,
so never a token, a key, a name or a coordinate; read-only, and empty again after a restart. Every page but **Riders** (below) shows what the app's Operate area
shows, in the same words: the page asks the instance's own Operate route as the owner, and draws its
answer. On the AI backend page a passkey session can also change the settings, and **every change
asks your passkey again** for that one change: the route's own checks run, its local-address rule
included, and the operator log names the admin pages and the listener. There is **no field for a
hosted key** on any admin page: set yours in the app or with `operator model-key set`. A log entry that is not
in the log's own closed words is not drawn, and its row says so. The compare-with-main link is a
link you open; the instance asks GitHub nothing. The pages for the other areas follow. Every page
has the instance's name, how you signed in and through which listener, the section links and
**Sign out**, and, if it names no rider, reads with no script. A page that names a rider
first asks for your passkey, which needs the page's one script.

- **Off unless you turn them on.** Set `OYL_INSTANCE_ADMIN_PAGES=on` in the `.env` beside
  `compose.yaml` and run `docker compose up -d instance`. Off, `/admin` answers as any address with
  no route. On, the pages also need `OYL_INSTANCE_ORIGIN`, `OYL_INSTANCE_SECRET_KEY` (as Operate
  does) and an **owner**: the one the setup page's claim made, or `OYL_INSTANCE_OWNER_KEY` on the
  expert path, which wins over the claim (ADR 0080 D-3), and an account holding that key. Without
  any of them the page says it is unavailable and names what is missing, never a value. Since
  [#2784](https://github.com/openzigs/onyourleft/issues/2784) a claimed owner needs no
  `OYL_INSTANCE_OWNER_KEY` (corrected by #2859: this line used to say it did).
- **The owner only.** A sign-in opens a session for the athlete whose device holds the owner key —
  the claimed one, or `OYL_INSTANCE_OWNER_KEY` when it is set — and nobody else; there is no name to
  type. The deputy has no admin sign-in. The instance asks again on every request: change the owner
  (a reset and a new claim, or `OYL_INSTANCE_OWNER_KEY`) and every admin session ends on its next
  request.
- **`operator admin-code`.** On the server machine, run `docker compose exec instance node
  src/operator/cli.ts admin-code` (or `node src/operator/cli.ts admin-code` beside the data). It
  prints a one-time code, four groups of four letters and digits, once. With the server machine's
  own listener on (below) it prints that address too, as `open`. Open it, or `https://<your
  hostname>/admin`, and type the code, in either case, with or without the hyphens. A code works
  **once, for 10 minutes**, and minting one voids any unused one. The instance keeps only its
  SHA-256. A refused code is told one sentence that does not say whether it was wrong, used or
  expired.
- **The session.** A cookie, `__Host-oyl-admin` (`Secure`, `HttpOnly`, `SameSite=Strict`), with no
  lifetime of its own, so it goes when the browser closes. The instance ends it after **15 minutes
  without use** and **2 hours after sign-in** whatever its use, and on **Sign out**. It keeps only
  the token's SHA-256. A session opened with a code can **add one passkey** and read the pages
  that name no rider, and nothing else. The pages that name a rider are Accounts, Riders, Sign-ins, Rooms, Log and Audit log.
- **Passkeys** ([#2642](https://github.com/openzigs/onyourleft/issues/2642), ADR 0069 D-1). Signed
  in with a code, open **Passkeys** and **Add a passkey**: the browser asks your authenticator (a
  phone, a security key, the computer's own) to make one, with user verification, Ed25519 or ES256
  only, at most ten. Adding it ends the code's session, and you sign in with **Sign in with a
  passkey**, which proves it works. A passkey is bound to the instance's host name (the host of
  `OYL_INSTANCE_ORIGIN`) and to the `OYL_INSTANCE_OWNER_KEY` it was added under: change either and
  it is listed as not usable until you revoke it and add another.
- ⚠️ **Until you confirm it on the server machine, a passkey added on either listener reads only the
  pages that name no rider, and changes nothing** (the owner's answer to ADR 0069 Q-C): `node
  src/operator/cli.ts admin-passkeys list` shows its id, and `node src/operator/cli.ts
  admin-passkeys confirm <id>` confirms it. An edge that swapped its own passkey in while you
  enrolled cannot run that.
- **A page that names a rider asks for your passkey every 15 minutes, and after 200 riders have been shown**
  ([#5122](https://github.com/openzigs/onyourleft/issues/5122), ADR 0130 D-6). Accounts, Riders, Sign-ins, Rooms, Log
  and Audit log open for 15 minutes after the passkey you signed in with has answered: at the sign-in, or at
  the check the page then asks for. After the check you are back on the page you asked for. That check
  changes nothing and is never taken for a change's. At most 60 such pages open in a minute.
  Each session also counts the riders its pages have shown since the passkey last answered
  ([#5119](https://github.com/openzigs/onyourleft/issues/5119), ADR 0132 D-2). A rider shown twice counts
  twice. The page that brings the count to 200 opens, and the next one asks. So one answer shows at most 249
  riders on Riders or Sign-ins, where a page holds 50, and 209 on Accounts, where it holds 10. Audit log adds
  at most 100, two accounts for each of its 50 entries, so 299. Rooms is one page, however long.
  **On a large instance**, expect to be asked after every fourth full page of Riders: four times on the way
  through 1,000 riders.
  **Approve, Refuse and End room do not wait for this check.** Each asks for the passkey for that one change
  anyway, so it is made even when the 15 minutes or the 200 riders are used up. The page then says at its top what came of it,
  shows no rider, and asks for the passkey before it shows the list again. After the check you are back
  on the page of the queue you were on. With more than 10 waiting that is about once in 20 decisions. If a change is
  refused, what you typed is not kept, and the page says so.
- **Riders** ([#5119](https://github.com/openzigs/onyourleft/issues/5119), ADR 0130 D-7) lists everybody
  with an account, 50 to a page, and is off unless you turn it on. Set `OYL_INSTANCE_ADMIN_RIDER_PAGES=on` beside
  `OYL_INSTANCE_ADMIN_PAGES=on` in the `.env`, and run `docker compose up -d instance`. The VPS compose file
  fixes this setting at `off`, so the line in the `.env` does nothing there. It opens only on the
  server machine's own address (*Admin pages on the server machine*, below), never through a tunnel, and only
  for the owner. Each line says the name and account id, whether the account is active, waiting for
  approval, suspended or refused, when it was made and how it joined, how many of its devices work, how many
  reports about it are open, and whether the rider confirmed that they are 18 or over. *How it joined* is
  kept only for accounts made while the setting is on, and says *Not kept* for the others. *Last signed
  in* always says *Not kept here*. You can show one state, order by name, and search for a part of a name or a
  whole account id. What you search for is in no address and no log. The page changes nothing and there is
  no file of it to download.
- **Records of sign-ins** ([#5122](https://github.com/openzigs/onyourleft/issues/5122), ADR 0130 D-3) are off
  unless you turn them on, with `OYL_INSTANCE_SIGN_IN_RECORDS=on` in the `.env`. Tell your riders first. Each
  record says when a device signed in, how (a new account, a new device and which kind of code let it in, a known
  device, the app renewing by itself, a suspended account signing in to export or delete, or refused and why), which of
  the rider's devices it was, and whether that was the Android app, the iOS app or a browser. It never holds an
  internet address. A record goes after 90 days, or with the account. Copies in your backups stay until those
  backups are deleted. An account gets at most 50 records a day of a known device, a renewal and a refusal
  together, one an hour of each kind of refusal, and one an hour for each device of a suspended account; a new
  device is always recorded. A sign-in that failed and belongs to no account is one number for the hour and the reason. A
  rider's own records are in the export of their account. Turning the setting off stops new ones, and
  what is kept still goes after its 90 days. On a server set up from `deploy/vps`, this line does nothing: its
  compose file keeps the records off.
- **Countries of sign-ins** ([#5122](https://github.com/openzigs/onyourleft/issues/5122), ADR 0130 D-4) are
  *Unknown* until you give the instance a file to look them up in. DB-IP publishes one each month, *IP to Country
  Lite* in CSV, free and with no account, under CC BY 4.0. Put it where the instance can read it, packed (`.csv.gz`)
  or not, and set `OYL_INSTANCE_COUNTRY_FILE` in the `.env` to its whole path as the instance sees it, such as
  `/data/countries.csv.gz`. The address is looked up on your own machine and is not kept. The instance downloads
  nothing: to take up a newer file, put it in the old one's place under the same name, in one move, and it is
  read within the hour. A file that cannot be read as such a list is refused whole with a `country-file` line in the
  log, and the one before it stays in use. At most 16 MiB packed, 128 MiB unpacked and 2 million lines are read.
- **Sign-ins** ([#5122](https://github.com/openzigs/onyourleft/issues/5122), ADR 0130 D-7) lists the sign-ins of
  the last 90 days, 50 to a page, newest first: when, who, how, the kind of device the app said it was and the
  country. It opens where Riders does, on the same terms and with the same setting, and each opening is in the
  operator log as *Sign-ins looked up*, with the number of riders it showed. Sign-ins to the admin pages are
  there too. One made with a passkey has that passkey's id, as the Passkeys page lists it. You can choose days, a way
  of signing in, a country, and riders or the admin pages. Below the list are the failed sign-ins, as a number for
  each hour and reason. One sign-in lasts up to 30 days, so the page does not say who used the app on a day. With the
  records off it says that riders' sign-ins are not recorded, and shows those from before until they are 90 days old.
- **One rider's page** opens from a rider's name on Riders, and only from there: a typed address or a bookmark
  does not open it. It says what the list says and the username, the devices (the first 8 characters of each
  key, when it was added, and whether it was revoked; the form that revokes a device holds its whole public key, unseen), the consents, how much the account stores, the reports about the rider, their appeals, what moderators
  decided about them, and what an admin did with this account, your own look-ups included. Reports, appeals and
  decisions are in the words they were written in, and each says whose words they are. Of a report a room made
  by itself, it says so and shows no figure. When a reporter's account is erased, their reports go with it, and so
  does a dismissal of one, which says only which report it was about. A decision shows the number of its report only while that report is there. It shows no ride, no place and nothing else about health. A
  consent that was withdrawn and one never given both say *None in force*. So does one given for an AI service or a model that
  is not in use now, with the time it was given. Long lists show 50 at a time, and what an admin did shows the newest 10 first.
  An email address is hidden until you press **Show**, which asks for your passkey each time. It is on that one
  answer and on no other, and at most 20 addresses are shown in an hour, over all your sessions. An
  account with more than 20 cannot be shown them here. After 2 minutes the address is hidden again and you stay where you are.
  The page closes by itself after 12 minutes. It says so 2 minutes before, and one press on **Stay on this page** opens it
  again, which is logged and may ask for your passkey. If you press nothing, it goes to a page that names nobody and leads back to
  that rider. After that every page about riders asks for your passkey first. Near the end of the 2 hours of a sign-in it closes sooner, and says that you have to sign in again.
  An account cannot be deleted here.
- **What you can change about one rider**, from that rider's page. Each change asks for your passkey for that one
  change, says at the top of the page what came of it, and is logged. None can be made on your own account: use the app for that.
  - **End sessions** signs every device of the rider out once. A device that is still set up signs in again by itself.
  - **Revoke**, beside a device that works, stops that device for good. A recovery address that it added in the last
    7 days goes with it, as when the rider revokes a device. The last working device cannot be revoked here, because the
    rider could be left with no way in. Both work on a deputy's account too. The rider's app lists the change and says that the operator made it. An app from
    before this version does not list it, so write to the rider when you can.
  - **Suspend this account** and **Lift the suspension** open a page of their own. They are the same actions as on the app's
    Moderation screen, with the same statement of reasons, notice to the rider and entry in the moderation log.
    A suspension opened from a report closes that report. A moderator's account cannot be suspended.
    The page shows only the name, the account id, the state and the number of the report. The texts are shorter than in the app:
    300 characters for the reason, 800 for the facts and 300 each for the law and the terms. The page counts bytes as well, so
    a long text in a script such as Greek or Japanese may be too long before that. It says so, and the text stays in the form.
  - ⚠️ **What you type on that page is kept nowhere until you send it.** The page closes after 12 minutes, as a rider's page does,
    and the text is gone. It says so at its start. 2 minutes before, it says to send the text or to copy it. If you
    write slowly, write the text somewhere else first and paste it. The page opens only when your passkey answered in the last
    3 minutes, and asks for it first when it did not. When you cancel the passkey check of the change, or it fails, the text stays in the form.
- **Audit log** ([#5123](https://github.com/openzigs/onyourleft/issues/5123), ADR 0130 D-7) shows the operator
  log and the moderation log as one list, newest first, 50 entries to a page. It is there where Riders is, and
  nowhere else: with the same setting, on the server machine's own address, for the owner. Each entry says what was
  done, when (to the second, in UTC), which log it is in and its number there, who did it, what came of it, what it was
  about (an account, a report's number, a room, the passkey of a sign-in) and its details in words. A
  moderation entry shows its reason and says whose words it is. Here and on a rider's page, a reason, a report or an appeal longer
  than 2,000 characters shows only its start, and says so; a search reads that start too. It shows no report's own words and no appeal's. *No account* is the server
  itself, a command run on it, or a count of refused sign-ins. An account that was erased is shown by its id alone.
  A report's number can be given to a new report after the account of an older one was erased and the server started again, so look at the dates too. You can show one span of days,
  one log, one action or one outcome, or what you, another account or no account did, and search for words of an action, a
  detail or a reason, or for a whole account id. What you search for is in no address and no log. The accounts a page names,
  but for your own, count towards the 200 after which your passkey is asked for. They are not in the count of the last 24 hours
  (below). No entry can be changed or deleted here, and there is no file of it to download. The **Log** page is as it was: the
  operator log alone, on either address.
- **Open a page from the admin pages, by typing its address or from a bookmark.** A link on another
  site, or on another port of the same machine, is answered *Open this page from the admin pages*,
  and nothing is read. So is a browser that does not say where a page was opened from.
- **Every change needs a fresh passkey check.** A change made from the admin pages asks your
  authenticator again, for that change and its fields, once, within two minutes, and only a
  confirmed passkey can answer. Revoking a passkey is such a change, and ends every session that
  passkey opened. On the host, `admin-passkeys revoke <id>` does the same with nothing but the
  shell; lost every passkey, mint a code and add one again.
- **With no passkey support**, or with the page's script blocked, the pages that name no
  rider still read with a one-time code. Accounts, Riders, Sign-ins, Rooms, Log and Audit log need a confirmed passkey, and no
  change can be made.
- **What protects it.** Every form carries the session's own token, and every `POST` must come from
  the instance's own page (`Origin` exactly `OYL_INSTANCE_ORIGIN`, and `Sec-Fetch-Site:
  same-origin` where the browser sends it), or it is refused and changes nothing. A request for
  another host name is told that the pages do not open there and how you find the right address, and not the address. Every `/admin`
  answer carries a strict policy
  (no inline script or style, never framed, never cached) and **no** `Access-Control-Allow-Origin`.
  The API never reads the cookie: a `/v1/*` request carrying it is answered exactly as without it,
  and a plaintext `/v1/operate/*` request is still refused `sealed_required`.
- **Rate limits.** At most 10 sign-in attempts a minute from one address (read through
  `OYL_INSTANCE_CLIENT_ADDRESS_HEADER` behind the tunnel) and 30 a minute from everybody — a code
  redeemed and a passkey sign-in begun or finished alike — counted before any code or passkey is
  looked at; at most 30 passkey checks a minute in one session, for a change or for reading, counted
  together; and at most 60 pages that show riders a minute in one session, and 20 uses of the forms on Riders and Audit log, counted together.
- **What is logged** in the operator log (above): `admin_code_minted` when the CLI mints a code
  (`voided_unused` when it voided a live one), `admin_sign_in` for each sign-in (source
  `admin_tunnel`, naming the owner; `code` or `passkey`), `admin_passkey_enrolled` (its algorithm),
  `admin_passkey_revoked` (how many sessions it ended; source `cli` from the command line),
  `admin_passkey_confirmed` (from the command line), `admin_address_changed` (`admin-address new`,
  with how many sessions it ended), and `admin_refused` **at most once a minute for each kind** of
  refusal (a sign-in's code, passkey, signature counter that did not rise, address or rate limit; a
  signed-in session's passkey it could not add (`enrol`), and its step-up, that step-up's counter or
  its rate limit (`step_up`, `step_up_counter`, `step_up_rate_limited`); a missing or wrong form
  token; a foreign origin; a passkey check for reading that did not pass (`read_check`, and
  `read_check_counter` for its signature counter); and a page that names a rider asked for with no
  such check in the last 15 minutes, after the 200 riders one check allows, or without a confirmed passkey (`read_locked`)) with how many there were
  and no athlete, so a flood cannot grow the log. A crash loses at most a minute's counts. Sign-out and a session timing
  out are not logged. No entry names a code, a session or an address. A sign-in names the passkey
  used, which is kept in the database and shown on the Audit log and Sign-ins pages alone.
  **Opening a page that shows riders is logged too**
  ([#5119](https://github.com/openzigs/onyourleft/issues/5119)): `accounts_listed`, `rooms_listed`,
  `riders_listed` and `sign_ins_listed`, with how many riders were shown (`shown`; on Rooms, a host who rides too is shown twice and counts twice), and `outside` when the page was opened by a typed
  address or a bookmark. For Riders it also says `searched` or `filtered`, and for Sign-ins `filtered`, and never what was searched for.
  `rider_opened` is one rider's page, with how many accounts it named (`shown`: the rider and everybody else on it, once each), and `rider_email_shown` each email address shown. These two name the
  account they are about, by its id, on that rider's page and the Audit log page and nowhere else: the Log page and the app show the
  entry without it. They stay when the account is erased. `refused` is an id that no account has, or an
  address past the 20 of an hour. `audit_opened` is the Audit log page, once for each sign-in and not for
  each page, so that reading the log does not fill it. A sign-in that is still open when the server starts again gets a second one. It
  never says what was filtered or searched for. An entry that cannot be written shows no rider. The riders shown in the last 24 hours are
  added up over every session, a rider's own page by the accounts it named. At 200, 1,000 and 5,000 `riders_shown` says which number was reached, once a
  day for each, and your phone is told if you set that up. The Log page writes these details in words
  (`shown=50,searched` is *50 riders shown, by search*), and other details only where every code of the action has
  words. The app shows the codes. **A change to one rider** is logged as `rider_suspended`, `rider_unsuspended`,
  `rider_sessions_ended` or `rider_device_revoked`, and names the account in the same way. The last two say why, as one of
  `rider_asked`, `device_lost`, `account_misused` and `other`, and how many sessions ended (`ended`). No entry says which
  device it was or what you typed: the reason for a suspension is in the moderation log. `migrate … down` refuses to undo
  migration 0076 while a rider's list of account changes holds one that the operator made. `migrate … down` refuses to undo the migration that
  adds the account an entry is about while an entry names one. So after the first such entry, going back to
  an earlier version means restoring a backup from before it. It also refuses to undo
  migration 0072 while an entry names a passkey, and before that 0044 while the log holds an admin entry.
- ⚠️ **Through the tunnel, Cloudflare's edge sees these pages in full**, the cookie and every code
  you type there included (ADR 0069 D-3). Use the app's sealed Operate area when that matters.

### Admin pages on the server machine

[#2643](https://github.com/openzigs/onyourleft/issues/2643), ADR 0069 D-5.

- **Turning it on.** Set `OYL_INSTANCE_ADMIN_LOOPBACK_PORT=8788` (with
  `OYL_INSTANCE_ADMIN_PAGES=on`). A second listener then serves `/admin`, and nothing else but the
  first-run setup, at the address that `operator admin-code` prints, which looks like
  `http://oyl-abcd1234.localhost:8788/admin`. Each instance has its own. A browser does not
  keep cookies apart by port, so the name is what keeps your sign-in from another program on this
  computer, as long as that program does not know it. No page shows it to somebody who is not signed
  in: `localhost:8788/admin` says only that the pages have an address of their own and which command
  prints it. Every other path there is `not_found`, which a browser is shown as a page. The home
  compose file publishes it as `127.0.0.1:8788:8788`, on the host's loopback only and on the same port on both sides: the instance checks that `Host` is its
  own name, `oyl-` and eight letters and digits and `.localhost`, with the port it listens on, so a
  remapped port would be refused. Open it by that name, not as `127.0.0.1`: an IP address cannot be
  a passkey's RP ID. `localhost` serves the first-run setup, and for `/admin` only tells you how
  to get the address. With the variable empty, the instance listens on no second port. ⚠️ The compose
  file's `ports:` line still publishes `127.0.0.1:8788` then, and Docker binds that host port
  anyway: a clash with another program fails `compose up`, and a connection to it is accepted and
  then reset rather than refused. Free the port or set the variable to another free one.
- **If your passkey was added at `localhost`**
  ([#5122](https://github.com/openzigs/onyourleft/issues/5122), ADR 0130 D-2.9): it does not work at
  the new address. Everything else about your account is as it was. To get in again, once:
  1. On the server machine, mint a code:
     `docker compose exec instance node src/operator/cli.ts admin-code`. It prints the code and, as
     `open`, the address.
  2. Open that address in the browser you use for the admin pages, and sign in with the
     code. `localhost:8788/admin` does not show it.
  3. On **Passkeys**, press **Add a passkey**. You are signed out. If you hold ten passkeys already
     there is no such button: revoke one on the server machine first, as in step 6, and open the page
     again.
  4. Confirm it on the server machine: `… cli.ts admin-passkeys list` shows each passkey's id and when
     it was added. Check that the newest is the one you just added, then run
     `… cli.ts admin-passkeys confirm <id>`.
  5. **Sign in with a passkey**. Accounts, Riders, Rooms and Log open, and changes can be made.
  6. Revoke the old one: on **Passkeys**, where it is marked as made for the old address, or with
     `… cli.ts admin-passkeys revoke <id>`.
- **Another name.** An instance restored from another's backup has that one's name. If both are used
  from one computer, run `docker compose exec instance node src/operator/cli.ts admin-address new` on
  one of them. It gives the listener a new name, signs everybody out of its pages and prints the
  address. Passkeys made for the old name stop working: add one again, as above. Nothing else changes
  the name.
- **Trusted proxies.** The listener refuses any peer named in `OYL_INSTANCE_TRUSTED_PROXIES`. If
  `cloudflared` runs on the same machine as the instance (not in a container), it arrives from
  `127.0.0.1` like your browser, so do not list `127.0.0.1` there: your own connections would be
  reset.
- **Peers.** `OYL_INSTANCE_ADMIN_LOOPBACK_PEERS` (#3815), when set, is the only list of peers whose
  connection the listener reads: any other is closed unread. It grants nothing a peer did not have.
  The home compose file leaves it empty. The VPS compose file sets it to the host's own end of its
  network, which is where the operator's SSH forward arrives from.
- **Allowlist.** `OYL_INSTANCE_ADMIN_ADDRESSES` limits tunnel sign-ins to the addresses it names.
  An IPv6 entry is matched by its /64, as the rate limits do, so it admits the whole /64.
- **Settled on 2026-12-30** (ADR 0130). A passkey added here needs `admin-passkeys confirm`, as one
  added through the tunnel does. The tunnel container can reach this listener on Docker Desktop, and
  the owner accepted that, because the sign-in still stops it. The owner approved the words and
  the pictures of these pages the same day. A trial with a real passkey, in real browsers, is still to be
  done.
- **Which browser.** Use **Google Chrome**. A name under `.localhost` needs no setup in Chrome, Edge or
  Firefox: each takes it to this computer by itself. For a passkey on such a name:
  - **Chrome and Edge**: Chromium, which both are built on, [allows a passkey on a page served from a
    domain ending in `.localhost`](https://chromium.googlesource.com/chromium/src/+/main/content/browser/webauth/origins.md).
    Tests of this repository add one and sign in with it in Chromium, with a software authenticator.
  - **Firefox**: it opened the name and accepted it for a passkey (Firefox 162, Playwright's build), and
    that build has no passkey to finish with.
  - **Safari**: whether it opens the name depends on macOS. A report in [WebKit's
    bug 160504](https://bugs.webkit.org/show_bug.cgi?id=160504) says that it opens on macOS 26 and not on
    macOS 15.7, and a WebKit engineer says there that the change was made in macOS itself. Safari's engine opened it on macOS 26 when it was tried
    (WebKit 27.2, Playwright's build), with no passkey tried. Where the page does not open, or no passkey
    can be added, use Chrome.
  - **Not tried**: a real passkey on this name in any browser, and Edge and Safari themselves.
- **What it changes.** The listener marks its own requests as loopback; no header and no peer
  address can do that, so a request on the main listener is a tunnel request whatever it carries. It
  has its own origin (the instance's own name under `localhost`, with the port), its own session
  cookie (`oyl-admin-loopback`), its own passkeys (RP ID that same name) and its own operator log
  source (`admin_loopback`). A session or passkey from the tunnel is nothing here, and the reverse,
  so you add a passkey for each place you use. Sign-in works as it does through the tunnel, and
  every change still needs a passkey check: a code session here can add one passkey and read the
  pages that name no rider, and nothing else.
- **The cookie, measured.** On 2026-11-15, with `apps/instance/tools/admin-cookie-probe.ts` on
  `http://localhost`, these browsers kept a `__Host-` cookie with `Secure`:
  - Chromium 153.0.8010.12 (Playwright): kept;
  - Google Chrome 157.0.8103.51: kept;
  - Firefox 155.0 (Playwright): kept;
  - WebKit 26.6 (Playwright), Safari's engine: **kept neither `__Host-` nor any `Secure` cookie**,
    and kept a plain one.

  The loopback cookie is therefore `oyl-admin-loopback`, with `HttpOnly; SameSite=Strict; Path=/`
  and **no** prefix and no `Secure`. The tunnel's stays `__Host-oyl-admin`. The server checks the
  token, never the name.

  **Microsoft Edge was not measured**, because it was not installed on the machine the probe ran
  on. It is Chromium, so it is expected to behave as Chrome does. Run the probe in it with `node
  apps/instance/tools/admin-cookie-probe.ts`, open `http://localhost:8788/set`, and add its line
  here.
- ⚠️ **Other software on this machine.** Any page or program on the machine can reach port 8788. The
  sign-in cookie is sent to this listener's own name and to no other, whatever the port, so a program
  that learns the name can be sent it. Every `POST` must come from exactly that address. A program that copies the cookie can still
  read pages, and those that name a rider for as long as your last passkey check is fresh.
- ⚠️ **On Docker Desktop, the tunnel container can reach this listener.** This was measured on
  2026-11-15 with Docker 29.5.3 on macOS. A container on any compose network reaches a port
  published on `127.0.0.1` through `host.docker.internal`, and arrives from Docker's own gateway
  address, which is the address the host's own browser arrives from. A container also reaches the
  instance's address on a network it does not share. The listener refuses a connection from
  cloudflared's fixed addresses (`OYL_INSTANCE_TRUSTED_PROXIES`), which closes the direct path. It
  **cannot** tell cloudflared from your browser on the `host.docker.internal` path. So an edge that
  rewrote the tunnel's ingress could reach the loopback pages.
  - **The same holds for the `tailscale` container** (#2805, ADR 0079 D-2). Its fixed address
    `172.30.87.11` is in the same list, and on 2026-11-18 (Docker 29.5.3, macOS) a request from it
    to `instance:8788` was reset unread while one to `instance:8787` was answered. Through
    `host.docker.internal:8788` it got `421`, because it sent that name as `Host`; a client that
    sent this listener's own name would not. The serve file names `instance:8787` and nothing else,
    and it lives on the box.
  - ADR 0069 names this as a condition that makes the ADR wrong ("Docker networking that cannot
    keep the tunnel container off the second listener"). An edge that did so would still have to sign
    in. Before you confirm a passkey, check that its id and the time it was added are those of the one
    you just added.
  - Not measured on Linux Docker Engine.

## Moderation and the operator's duties

Running an instance for other people is a set of duties as well as a box:

- **Rate limits behind a proxy.** Sign-in is rate-limited per client address. Behind the tunnel
  every connection comes from `cloudflared`, so the home deployment sets
  `OYL_INSTANCE_CLIENT_ADDRESS_HEADER=cf-connecting-ip` and the limits read the rider's own address
  from the header Cloudflare writes — **only** from `cloudflared`'s fixed address, which it names in
  `OYL_INSTANCE_TRUSTED_PROXIES`. From any other peer the header is ignored
  ([`docs/moderation.md`](moderation.md) §"Behind a proxy or a tunnel").
- **Registration** (`OYL_INSTANCE_REGISTRATION`) is `approval`, `invite`, `open` or `closed`. Unset,
  it is `approval` (the owner's ruling on #775, 2026-10-15), and the project's image and the home
  deployment's compose file use `approval` unless `.env` says otherwise. The moderator is named by device key (`OYL_INSTANCE_OWNER_KEY`);
  `OYL_INSTANCE_DEPUTY_KEY` is optional and usually empty, because an instance has one moderator
  ([#905](https://github.com/openzigs/onyourleft/issues/905)) — [`docs/moderation.md`](moderation.md).
- **Blocking, reporting and moderation** ([#83](https://github.com/openzigs/onyourleft/issues/83)):
  riders block and report each other, and the moderator suspends, hides names and decides
  reports through the moderators' routes, every action in an append-only log —
  [`docs/moderation.md`](moderation.md) is the operator's page for it.
- **The legal and contact page** ([#908](https://github.com/openzigs/onyourleft/issues/908)):
  `GET /legal` names whom to write to, who is accountable, where to report content and the documents
  riders are bound by, from **your** settings — the project's are never a default. Fill in:

  | Setting | What to put |
  |---|---|
  | `OYL_INSTANCE_CONTACT_EMAIL` | the address you read, for authorities and riders alike (the EU DSA's single point of contact, Arts 11 and 12). A person must read it. **The home deployment starts nothing without it** (#2857): its template leaves the line empty, and `compose.yaml` requires it |
  | `OYL_INSTANCE_CONTACT_LANGUAGES` | the languages you can be written to in, separated by commas. Empty means English |
  | `OYL_INSTANCE_ACCOUNTABLE_PERSON` | the person accountable for keeping illegal content off the instance (the UK Online Safety Act Codes, ICU A2) |
  | `OYL_INSTANCE_LEGAL_REPRESENTATIVE` | only if you have one: your EU legal representative's name, postal address, email and telephone, on one line (DSA Art. 13(4)) |
  | `OYL_INSTANCE_PRIVACY_POLICY_URL` | your own privacy policy, `https:` |
  | `OYL_INSTANCE_TERMS_FILE` and `OYL_INSTANCE_TERMS_VERSION` | your terms of service, served at `/terms` (#909): the file they are in, and the date that version took effect (`YYYY-MM-DD`). Set both or neither. If the file has a line `<!-- terms -->`, only what follows it is published. The project's draft (`docs/moderation/terms-of-service.md`) is a starting point, never a default. **Change the date for a change that matters to riders**: their app tells them, on the Instance screen, until they have read the new terms |
  | `OYL_INSTANCE_PROJECT_DOCUMENTS` | leave it empty (`off`). Only the project's own hosted instance sets `on` (#4006): it then serves the project's privacy policy, Consumer Health Data page and deletion page at `/privacy`, `/consumer-health-data` and `/delete-account`, rendered from `docs/` when the image is built, lists them on `/legal`, and with no terms file serves the hosted terms at `/terms` from `OYL_INSTANCE_TERMS_VERSION`. It also answers `/` with a welcome page about that instance, draws these pages, `/legal` and `/terms` with that page's header and footer, and gives a browser a page rather than JSON at an address that is not there (#5114). And its main address then serves no admin pages, whatever `OYL_INSTANCE_ADMIN_PAGES` says: they open on the server machine's own listener alone (#5122). On your instance `/` has no route, as before. They are the project's documents, never yours |
  | `OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE` | leave it empty (`off`). It stays off on the project's own hosted instance too until the page has had legal review (owner ruling of 2026-12-09, #3515); only then does that instance set `on`, and only with `OYL_INSTANCE_PROJECT_DOCUMENTS=on`: it then serves `/consumer-health-data` and lists it on `/legal`. Off, that path answers `not_found`, and the privacy policy at `/privacy` shows its links to the page as words, not links (#4052) |
  | `OYL_INSTANCE_PUBLIC_ROOMS` | `off` (the default) or `on`. **`on` refuses to start without the contact address and the accountable person.** On, an eligible adult can make a public room (at most 3 a day), and list and join them (#788); off, those routes answer as though they were not there |

  The app's *About* links to the page of the instance a rider connected to. The page says plainly
  what you have not set.
- **The source offer**: `GET /source` names the exact source of the running build (AGPL-3.0 §13, ADR
  0036 D-6). An operator who modified the instance sets `OYL_INSTANCE_SOURCE_URL` to their own.
- **Privacy**: Cloudflare terminates TLS on the tunnel's path and can see the instance's traffic in
  the clear; the privacy policy names it ([#778](https://github.com/openzigs/onyourleft/issues/778)).
  Erasing an athlete removes every row they own (`eraseAthlete`, tables found by their foreign keys).
