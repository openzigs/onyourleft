#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# smoke.sh -- the VPS deploy proved through real requests (#3729, epic #3507).
#
#   bash apps/instance/deploy/vps/smoke.sh                  # in development
#   sudo -g docker bash apps/instance/deploy/vps/smoke.sh   # on the box, where
#                                                           # ops is not in `docker`
#
# It brings up THIS directory's compose.yaml and Caddyfile under a project of
# its own, with two changes and no others, each checked to apply exactly once:
#
#   * the Caddyfile's Let's Encrypt issuer becomes Caddy's own CA
#     (`local_certs`, the global form of `tls internal`), for the name
#     instance.example.org;
#   * Caddy publishes nothing (`ports: !reset []`): every client runs in a
#     container on the deploy's own network, with a FIXED IPv4 or IPv6 address,
#     so the address the instance sees is the client's own and one this script
#     can grep the logs for. A published port would show the instance Docker's
#     gateway instead, on a Mac for every family.
#
# Then, through Caddy, one PASS or FAIL line each:
#
#   * HTTP redirects to HTTPS; HSTS without includeSubDomains or preload; no
#     Alt-Svc offering h3; /metrics, /admin and /setup answer Caddy's own 404,
#     never the instance's;
#   * both containers' open-file limit is at least 4 096;
#   * every service, migrate's exited container too, runs with no capability,
#     no-new-privileges, a read-only root and a memory and process ceiling,
#     read back from Docker (#3806's review);
#   * a client-sent X-Forwarded-For holding a documentation address is
#     ignored, and an IPv4 and an IPv6 client land in SEPARATE rate-limit
#     buckets (`POST /v1/auth/challenge`, 60 a minute per address), first
#     through the committed upstream (`instance:8787`, which Docker's DNS
#     answers with either family) and again, after the reload below, with
#     Caddy reaching the instance over IPv6 alone; and the same for
#     `POST /v1/rooms/join` (30 a quarter
#     hour per address). The ticket route has no per-address bucket to check:
#     it is per session;
#   * two riders join a group ride, Caddy's config is RELOADED under them (to
#     the IPv6 upstream), and both sockets stay open and keep receiving frames;
#   * a lobby socket that sends nothing stays open for three minutes
#     (OYL_SMOKE_IDLE_SECONDS), kept alive only by the instance's ping;
#   * after rooms were joined and left and a socket refused, neither the
#     proxy's nor the instance's output holds a client address or the
#     client-address header;
#   * THE CADDY ERROR-LOG TEST: with the instance stopped, requests get a 5xx,
#     and Caddy's whole output holds neither the client's address nor a
#     marker request header.
#
# The instance image is OYL_SMOKE_INSTANCE_IMAGE, or built from this checkout's
# apps/instance/Dockerfile when that is empty. Needs Docker with Compose 2.24
# or later; about eight minutes. Run it on the box before go/no-go with the real
# stack DOWN: it uses the same subnets. It prints PASS/FAIL lines and nothing
# else on stdout, never an address or a secret; progress goes to stderr.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "${HERE}/../../../.." && pwd)"
# shellcheck source=apps/instance/deploy/vps/lib.sh
. "${HERE}/lib.sh"

HOST='instance.example.org'
URL="https://${HOST}"
PROJECT="oyl-smoke-$$"
IDLE_SECONDS="${OYL_SMOKE_IDLE_SECONDS:-180}"
# A documentation address (RFC 5737) a client claims to be.
CLAIMED='203.0.113.7'
MARKER="oyl-smoke-marker-$$-${RANDOM}"
WORK=""
NET=""
CLIENT_ERRORS=/dev/null
[ "${OYL_SMOKE_DEBUG:-}" = 1 ] && CLIENT_ERRORS=/dev/stderr

say() { printf 'smoke: %s\n' "$*" >&2; }

cleanup() {
  [ -n "${WORK}" ] || return 0
  docker rm -f "${PROJECT}-ride" "${PROJECT}-lobby" > /dev/null 2>&1
  compose down -v --remove-orphans > /dev/null 2>&1
  rm -rf "${WORK}"
}
trap cleanup EXIT

compose() {
  docker compose -p "${PROJECT}" --project-directory "${WORK}" --env-file "${WORK}/.env" \
    -f "${WORK}/compose.yaml" -f "${WORK}/compose.smoke.yaml" "$@"
}

# replace_once <file> <old line, as a fixed string> <new text>: replace the one
# line that IS the old text (leading tabs or spaces aside); fail unless exactly
# one line matched, so a moved line cannot leave the copy testing something else.
replace_once() {
  local file="$1" old="$2" new="$3" matches
  matches="$(grep -cxE "[[:space:]]*$(printf '%s' "${old}" | sed 's/[][\.*^$/]/\\&/g')" "${file}")"
  [ "${matches}" = 1 ] || return 1
  OLD="${old}" NEW="${new}" awk '{ line = $0; sub(/^[ \t]+/, "", line); if (line == ENVIRON["OLD"]) print ENVIRON["NEW"]; else print }' \
    "${file}" > "${file}.new" && mv "${file}.new" "${file}"
}

# count_of <json> <key>: the number after "key": in the json, or 0.
count_of() {
  local found
  found="$(printf '%s' "$1" | grep -oE "\"$2\":[0-9]+" | head -n 1)"
  printf '%s' "${found##*:}" | grep -E '^[0-9]+$' || printf '0'
}

# client <name> <ipv4> <ipv6 or -> <target> [-d] -- <vps-smoke args...>: one step
# of tools/vps-smoke.ts in a fresh container with fixed addresses, reaching
# Caddy at <target> by the instance's name. With -d it runs detached and is
# kept when it exits, for `docker wait` and `docker logs`; without, it is
# removed and its JSON is printed. Its stderr goes to stderr only with
# OYL_SMOKE_DEBUG=1.
client() {
  local name="$1" ipv4="$2" ipv6="$3" target="$4" mode=(--rm)
  shift 4
  if [ "$1" = -d ]; then
    mode=(-d)
    shift
  fi
  shift
  local address=(--ip "${ipv4}")
  [ "${ipv6}" = - ] || address+=(--ip6 "${ipv6}")
  docker run "${mode[@]}" --name "${PROJECT}-${name}" --network "${NET}" "${address[@]}" \
    --add-host "${HOST}:${target}" --user "$(id -u):$(id -g)" \
    -e NODE_EXTRA_CA_CERTS=/smoke/root.crt -v "${WORK}/shared:/smoke" \
    -v "${REPO}/apps/instance/tools:/srv/apps/instance/tools:ro" \
    "${IMAGE}" node tools/vps-smoke.ts "$@" 2> "${CLIENT_ERRORS}"
}

# next_window <seconds>: wait for the next fixed window of that length to
# begin (the instance's windows are aligned to multiples of their length), so a
# check starts with every bucket of that length empty.
next_window() {
  local left
  left=$(($1 - $(date +%s) % $1))
  say "waiting ${left} s for a fresh ${1}-second rate-limit window"
  sleep "$((left + 1))"
}

# room_in_window <seconds> <needed>: wait for the next window of that length
# unless at least <needed> seconds of the current one are left.
room_in_window() {
  local left
  left=$(($1 - $(date +%s) % $1))
  [ "${left}" -ge "$2" ] || next_window "$1"
}

# buckets <label>: the challenge bucket check, with the IPv4 client A, a
# second IPv4 client and the IPv6 client B.
buckets() {
  local label="$1" first again other
  next_window 60
  first="$(client a "${CLIENT_A4}" - "${CADDY4}" -- requests --url "${URL}" --method POST \
    --path /v1/auth/challenge --challenge --count 61 --header "X-Forwarded-For: ${CLAIMED}")"
  # A, again, WITHOUT the header: still refused if A's bucket is A's own
  # address. Were the header believed, A's 61 went to the claimed address.
  again="$(client a "${CLIENT_A4}" - "${CADDY4}" -- requests --url "${URL}" --method POST \
    --path /v1/auth/challenge --challenge)"
  # B, over IPv6, claiming the same address A did: answered.
  other="$(client b "${CLIENT_B4}" "${CLIENT_B6}" "${CADDY6}" -- requests --url "${URL}" --method POST \
    --path /v1/auth/challenge --challenge --header "X-Forwarded-For: ${CLAIMED}")"
  if [ "$(count_of "${first}" 429)" -ge 1 ] && [ "$(count_of "${again}" 429)" = 1 ]; then
    vps_pass "smoke: a client-sent X-Forwarded-For is ignored (${label})"
  else
    vps_fail "smoke: a client-sent X-Forwarded-For is ignored (${label})" "client A's limit followed the header"
  fi
  if [ "$(count_of "${first}" 429)" -ge 1 ] && [ "$(count_of "${other}" 200)" = 1 ]; then
    vps_pass "smoke: IPv4 and IPv6 clients land in separate challenge buckets (${label})"
  else
    vps_fail "smoke: IPv4 and IPv6 clients land in separate challenge buckets (${label})" "client B was limited with client A"
  fi
}

# --- set up ------------------------------------------------------------------

if ! docker compose version > /dev/null 2>&1; then
  vps_fail "smoke: docker and docker compose" "not found"
  exit 1
fi
WORK="$(mktemp -d)"
mkdir -p "${WORK}/shared" "${WORK}/secrets" "${WORK}/backups"
cp "${HERE}/compose.yaml" "${WORK}/compose.yaml"
cp -R "${HERE}/caddy" "${WORK}/caddy"

if ! replace_once "${WORK}/caddy/Caddyfile" \
  'cert_issuer acme https://acme-v02.api.letsencrypt.org/directory' \
  "$(printf '\tlocal_certs\n\tskip_install_trust')"; then
  vps_fail "smoke: the Caddyfile's issuer swapped for tls internal" "the issuer line is not there exactly once"
  exit 1
fi
# Alloy (#3732) is not started: it writes off the box, which a smoke run has
# no account for, and its own suites are vps-alerting.test.ts and
# alerting.test.sh. A profile no run turns on keeps it down.
printf 'services:\n  caddy:\n    ports: !reset []\n  alloy:\n    profiles: [smoke-never]\n' > "${WORK}/compose.smoke.yaml"

IMAGE="${OYL_SMOKE_INSTANCE_IMAGE:-}"
if [ -z "${IMAGE}" ]; then
  IMAGE="onyourleft-instance:smoke"
  say "building the instance image"
  if ! docker build -q -f "${REPO}/apps/instance/Dockerfile" \
    --build-arg OYL_INSTANCE_COMMIT="$(git -C "${REPO}" rev-parse HEAD)" -t "${IMAGE}" "${REPO}" > /dev/null; then
    vps_fail "smoke: the instance image builds"
    exit 1
  fi
fi

# The two host folders the instance's user (uid 1000) writes, owned by it,
# set by root inside the image so this needs no sudo.
docker run --rm --user 0 -v "${WORK}/secrets:/s" -v "${WORK}/backups:/b" "${IMAGE}" \
  node -e "for (const d of ['/s', '/b']) require('node:fs').chownSync(d, 1000, 1000)" > /dev/null 2>&1

cat > "${WORK}/.env" << EOF
OYL_INSTANCE_IMAGE=${IMAGE}
OYL_VPS_HOSTNAME=${HOST}
OYL_INSTANCE_CONTACT_EMAIL=contact@example.org
OYL_BACKUP_DIR=${WORK}/backups
OYL_ALLOY_REMOTE_WRITE_URL=https://prometheus.example.org/api/prom/push
OYL_ALLOY_REMOTE_WRITE_USER=000000
EOF

say "starting the stack"
if ! compose up -d --quiet-pull > /dev/null 2>&1; then
  vps_fail "smoke: the stack starts" "docker compose up failed; compose logs say why"
  compose logs --no-color 2>&1 | tail -n 40 >&2
  exit 1
fi
NET="${PROJECT}_default"
CADDY_ID="$(compose ps -q caddy)"
INSTANCE_ID="$(compose ps -q instance)"
read -r CADDY4 CADDY6 <<< "$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{.GlobalIPv6Address}}{{end}}' "${CADDY_ID}")"
read -r _ INSTANCE6 <<< "$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{.GlobalIPv6Address}}{{end}}' "${INSTANCE_ID}")"
# The clients' fixed addresses, in the deploy's own subnets.
CLIENT_A4="${CADDY4%.*}.101"
CLIENT_B4="${CADDY4%.*}.106"
CLIENT_B6="${CADDY6%::*}::106"
CLIENT_L4="${CADDY4%.*}.107"
CLIENT_L6="${CADDY6%::*}::107"
CLIENT_R4="${CADDY4%.*}.108"
ADDRESSES=("${CLIENT_A4}" "${CLIENT_B4}" "${CLIENT_B6}" "${CLIENT_L4}" "${CLIENT_L6}" "${CLIENT_R4}" "${CLAIMED}")

# Caddy's root, for the clients to trust; then the instance's /health through Caddy.
up=0
for _ in $(seq 1 60); do
  if compose cp caddy:/data/caddy/pki/authorities/local/root.crt "${WORK}/shared/root.crt" > /dev/null 2>&1 \
    && [ "$(count_of "$(client a "${CLIENT_A4}" - "${CADDY4}" -- requests --url "${URL}" --path /health)" 200)" = 1 ]; then
    up=1
    break
  fi
  sleep 2
done
if [ "${up}" -eq 1 ]; then
  vps_pass "smoke: the stack answers through Caddy with tls internal"
else
  vps_fail "smoke: the stack answers through Caddy with tls internal"
  compose logs --no-color 2>&1 | tail -n 40 >&2
  exit 1
fi

# --- the edge ----------------------------------------------------------------

answer="$(client a "${CLIENT_A4}" - "${CADDY4}" -- requests --url "http://${HOST}" --path /health)"
if [ "$(count_of "${answer}" 308)" = 1 ] || [ "$(count_of "${answer}" 301)" = 1 ]; then
  vps_pass "smoke: HTTP redirects to HTTPS"
else
  vps_fail "smoke: HTTP redirects to HTTPS"
fi

answer="$(client a "${CLIENT_A4}" - "${CADDY4}" -- requests --url "${URL}" --path /health \
  --read strict-transport-security --read alt-svc)"
sts="$(printf '%s' "${answer}" | grep -oE '"strict-transport-security":"[^"]*"')"
if [ -n "${sts}" ] && ! grep -qiE 'includesubdomains|preload' <<< "${sts}"; then
  vps_pass "smoke: HSTS sent without includeSubDomains or preload"
else
  vps_fail "smoke: HSTS sent without includeSubDomains or preload"
fi
if grep -qE '"alt-svc":"[^"]*h3' <<< "${answer}"; then
  vps_fail "smoke: no Alt-Svc offering h3"
else
  vps_pass "smoke: no Alt-Svc offering h3"
fi

# Caddy's own 404, which has no body and so no content-type: the instance's
# 404 is JSON, and with metrics on it answers /metrics 404 itself to a caller
# without the token, which would hide a Caddyfile that stopped blocking it.
for path in /metrics /admin /setup; do
  answer="$(client a "${CLIENT_A4}" - "${CADDY4}" -- requests --url "${URL}" --path "${path}" --read content-type)"
  if [ "$(count_of "${answer}" 404)" = 1 ] && grep -q '"content-type":null' <<< "${answer}"; then
    vps_pass "smoke: ${path} answers Caddy's own 404 on the public origin"
  else
    vps_fail "smoke: ${path} answers Caddy's own 404 on the public origin"
  fi
done

low=0
for id in "${CADDY_ID}" "${INSTANCE_ID}"; do
  limit="$(docker inspect -f '{{range .HostConfig.Ulimits}}{{if eq .Name "nofile"}}{{.Soft}}{{end}}{{end}}' "${id}")"
  [ -n "${limit}" ] && [ "${limit}" -ge 4096 ] || low=1
done
if [ "${low}" -eq 0 ]; then
  vps_pass "smoke: caddy and instance may hold at least 4096 open files"
else
  vps_fail "smoke: caddy and instance may hold at least 4096 open files"
fi

weak=0
for svc in migrate instance backup caddy; do
  id="$(compose ps -aq "${svc}")"
  if [ -z "${id}" ]; then
    weak=1
    continue
  fi
  read -r drop add readonly options memory pids <<< "$(docker inspect -f \
    '{{json .HostConfig.CapDrop}} {{json .HostConfig.CapAdd}} {{.HostConfig.ReadonlyRootfs}} {{json .HostConfig.SecurityOpt}} {{.HostConfig.Memory}} {{.HostConfig.PidsLimit}}' "${id}")"
  { [ "${drop}" = '["ALL"]' ] && { [ "${add}" = null ] || [ "${add}" = '[]' ]; } && [ "${readonly}" = true ] \
    && grep -q '"no-new-privileges:true"' <<< "${options}" && [ "${memory:-0}" -gt 0 ] && [ "${pids:-0}" -gt 0 ]; } || weak=1
done
if [ "${weak}" -eq 0 ]; then
  vps_pass "smoke: every service runs with no capability, no-new-privileges, a read-only root and memory and process ceilings"
else
  vps_fail "smoke: every service runs with no capability, no-new-privileges, a read-only root and memory and process ceilings"
fi

# --- rate-limit buckets, through the committed upstream ---------------------------

say "rate-limit buckets through instance:8787"
buckets 'upstream instance:8787'

# --- riders and rooms --------------------------------------------------------

: > "${WORK}/shared/public-keys"
for group in a:4 b:1 ride:2 lobby:1; do
  client a "${CLIENT_A4}" - "${CADDY4}" -- keys --count "${group#*:}" --out "/smoke/keys-${group%%:*}.json" \
    >> "${WORK}/shared/public-keys"
done
compose exec -T instance node src/operator/cli.ts load-accounts add < "${WORK}/shared/public-keys" > /dev/null 2>&1
compose exec -T instance node src/operator/cli.ts room-open smoke-ride --kind ride --length 20000 > /dev/null 2>&1
compose exec -T instance node src/operator/cli.ts room-open smoke-lobby --kind race --length 20000 > /dev/null 2>&1

say "join buckets"
next_window 60
room_in_window 900 120
first="$(client a "${CLIENT_A4}" - "${CADDY4}" -- joins --url "${URL}" --keys /smoke/keys-a.json --tries 8)"
other="$(client b "${CLIENT_B4}" "${CLIENT_B6}" "${CADDY6}" -- joins --url "${URL}" --keys /smoke/keys-b.json --tries 1)"
again="$(client a "${CLIENT_A4}" - "${CADDY4}" -- joins --url "${URL}" --keys /smoke/keys-b.json --tries 1)"
if [ "$(count_of "${first}" 429)" -ge 1 ] && [ "$(count_of "${again}" 429)" = 1 ] \
  && [ "$(count_of "${other}" 404)" = 1 ]; then
  vps_pass "smoke: IPv4 and IPv6 clients land in separate POST /v1/rooms/join buckets"
else
  vps_fail "smoke: IPv4 and IPv6 clients land in separate POST /v1/rooms/join buckets"
fi

say "two riders, and a reload under them"
rm -f "${WORK}/shared/ride-ready"
client ride "${CLIENT_R4}" - "${CADDY4}" -d -- ride --url "${URL}" --room smoke-ride \
  --keys /smoke/keys-ride.json --seconds 60 --report --mark-after 40 --ready-file /smoke/ride-ready > /dev/null
for _ in $(seq 1 30); do
  [ -f "${WORK}/shared/ride-ready" ] && break
  sleep 1
done
sleep 5
# The reload is a real change: Caddy now reaches the instance over IPv6.
reloaded=0
if replace_once "${WORK}/caddy/Caddyfile" 'reverse_proxy instance:8787 {' \
  "$(printf '\t\treverse_proxy [%s]:8787 {' "${INSTANCE6}")" \
  && compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile \
    --address unix//config/caddy/admin.sock > /dev/null 2>&1; then
  reloaded=1
fi
docker wait "${PROJECT}-ride" > /dev/null 2>&1
rode="$(docker logs "${PROJECT}-ride" 2> /dev/null)"
docker rm -f "${PROJECT}-ride" > /dev/null 2>&1
if [ "${reloaded}" -eq 1 ] && [ -f "${WORK}/shared/ride-ready" ]; then
  vps_pass "smoke: Caddy's config reloads while two riders ride"
else
  vps_fail "smoke: Caddy's config reloads while two riders ride"
fi
if [ "${reloaded}" -eq 1 ] && grep -q '"welcomed":true' <<< "${rode}" \
  && [ "$(grep -o '"welcomed":true' <<< "${rode}" | wc -l | tr -d ' ')" = 2 ] \
  && ! grep -q '"closed":true' <<< "${rode}" \
  && ! grep -q '"framesAfterMark":0[,}]' <<< "${rode}"; then
  vps_pass "smoke: a config reload drops no ride: both sockets stay open and keep receiving frames"
else
  vps_fail "smoke: a config reload drops no ride: both sockets stay open and keep receiving frames"
fi

# The lobby holds its socket while the rest runs.
say "an idle lobby for ${IDLE_SECONDS} s"
client lobby "${CLIENT_L4}" "${CLIENT_L6}" "${CADDY6}" -d -- ride --url "${URL}" \
  --room smoke-lobby --keys /smoke/keys-lobby.json --seconds "${IDLE_SECONDS}" > /dev/null

# --- rate-limit buckets, Caddy to the instance over IPv6 -------------------------

say "rate-limit buckets over the IPv6 hop"
buckets 'IPv6 hop to the instance'

refused="$(client a "${CLIENT_A4}" - "${CADDY4}" -- refused --url "${URL}" --room smoke-ride)"
if grep -q '"refused":true' <<< "${refused}"; then
  vps_pass "smoke: a socket with a ticket the instance never minted is refused"
else
  vps_fail "smoke: a socket with a ticket the instance never minted is refused"
fi

docker wait "${PROJECT}-lobby" > /dev/null 2>&1
lobby="$(docker logs "${PROJECT}-lobby" 2> /dev/null)"
docker rm -f "${PROJECT}-lobby" > /dev/null 2>&1
if grep -q '"welcomed":true' <<< "${lobby}" && grep -q '"closed":false' <<< "${lobby}"; then
  vps_pass "smoke: an idle lobby socket stays open for ${IDLE_SECONDS} s with nothing sent"
else
  vps_fail "smoke: an idle lobby socket stays open for ${IDLE_SECONDS} s with nothing sent"
fi

# --- no address in the output ------------------------------------------------

# leaked <text>: true when the text names a client's address, the address a
# client claimed, the client-address header as a header, or the marker.
leaked() {
  local text="$1" address
  for address in "${ADDRESSES[@]}"; do
    grep -qF -- "${address}" <<< "${text}" && return 0
  done
  grep -qiE 'x-forwarded-for"?[[:space:]]*[:=]' <<< "${text}" && return 0
  grep -qF -- "${MARKER}" <<< "${text}" && return 0
  return 1
}

if leaked "$(compose logs --no-color caddy instance 2>&1)"; then
  vps_fail "smoke: no client address or client-address header in the proxy's or the instance's output after rooms"
else
  vps_pass "smoke: no client address or client-address header in the proxy's or the instance's output after rooms"
fi

# --- the Caddy error-log test --------------------------------------------------

say "the error-log test"
compose stop instance > /dev/null 2>&1
failed="$(client a "${CLIENT_A4}" - "${CADDY4}" -- requests --url "${URL}" --path /health --count 3 \
  --header "X-Smoke-Marker: ${MARKER}")"
failed+="$(client a "${CLIENT_A4}" - "${CADDY4}" -- requests --url "${URL}" --method POST \
  --path /v1/auth/challenge --challenge --header "X-Smoke-Marker: ${MARKER}")"
fives="$(printf '%s' "${failed}" | grep -oE '"5[0-9][0-9]":[0-9]+' | wc -l | tr -d ' ')"
if [ "${fives}" -ge 1 ] && ! leaked "$(compose logs --no-color caddy 2>&1)"; then
  vps_pass "smoke: after 5xx answers Caddy's output holds no client address and no request header"
else
  vps_fail "smoke: after 5xx answers Caddy's output holds no client address and no request header" \
    "$([ "${fives}" -ge 1 ] && printf 'found in caddy output' || printf 'no 5xx answer was made')"
fi

# A 5xx is not the only way Caddy writes a request: when the instance dies
# AFTER it has begun to answer (a restart or a crash mid-response), the reverse
# proxy logs "aborting with incomplete response" under http.handlers.reverse_proxy,
# a logger a dial-failure 502 never reaches, with the whole request in it
# (#3806's review). A stand-in for the instance takes its name on the network,
# starts a response and resets the connection part-way through it.
say "the aborted-response test"
docker run -d --name "${PROJECT}-abort" --network "${NET}" --network-alias instance "${IMAGE}" node -e '
require("http").createServer((req, res) => {
  res.writeHead(200, { "content-length": "1000" });
  res.write("partial");
  setTimeout(() => { console.log("reset"); req.socket.resetAndDestroy(); }, 300);
}).listen(8787);' > /dev/null 2>&1
sleep 2
client a "${CLIENT_A4}" - "${CADDY4}" -- requests --url "${URL}" --path /health --count 2 \
  --header "X-Smoke-Marker: ${MARKER}" > /dev/null 2>&1
sleep 2
resets="$(docker logs "${PROJECT}-abort" 2> /dev/null | grep -c '^reset$')"
docker rm -f "${PROJECT}-abort" > /dev/null 2>&1
if [ "${resets}" -ge 1 ] && ! leaked "$(compose logs --no-color caddy 2>&1)"; then
  vps_pass "smoke: after a response aborted part-way Caddy's output holds no client address and no request header"
else
  vps_fail "smoke: after a response aborted part-way Caddy's output holds no client address and no request header" \
    "$([ "${resets}" -ge 1 ] && printf 'found in caddy output' || printf 'no response was aborted')"
fi

[ "${vps_failures}" -eq 0 ]
