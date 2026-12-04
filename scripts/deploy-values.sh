# shellcheck shell=bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# deploy-values.sh -- what a REAL deployment value looks like (#3726, epic #3504).
#
# Sourced, never run. Two things read it, so the patterns are written once:
#   * scripts/check-repo-rules.sh rule REL004, over apps/instance/deploy/ and
#     docs/self-hosting/ (every kind) and over source and tests (the hostname);
#   * scripts/check-pr-text.sh, over text on stdin -- a pull request's body,
#     comments and reviews, piped from `gh pr view N --json body,comments,reviews`.
#
# The security review of 2026-12-04 ruled that the server build-out may be
# public only as HOST-NEUTRAL templates that carry no value from the real
# deployment. REL003 (#3724) refuses the paths those values are written to; a
# value pasted into a script or a guide has an innocent path, so this is the
# content half.
#
# A placeholder always passes: `<machine>`, `${TS_CERT_DOMAIN}`, a label that
# starts `your-` (`your-tailnet.ts.net`, `ntfy.sh/your-topic`), or the label
# `example` (`ntfy.sh/example`). So does every
# address the issue allows: RFC 1918, the RFC 5737 documentation ranges,
# loopback, link-local, 0.0.0.0/8 (what a bind to every interface is written
# as), 224.0.0.0/3 (multicast, reserved, and a netmask such as 255.255.255.0),
# the tailnet CGNAT range written as exactly `100.64.0.0/10`, Tailscale's
# MagicDNS resolver `100.100.100.100` (the same address on every tailnet, so it
# names no machine), and for IPv6
# everything outside global unicast 2000::/3 plus the documentation 2001:db8::/32.
#
# ⚠️ The one key-shaped item that MAY be committed is the public release-signing
# key's fingerprint, the trust anchor for `git verify-tag`. No pattern here
# matches a fingerprint (40 hex digits, or `SHA256:` and base64), and both
# suites pin that with a near-miss.
#
# ⚠️ A finding names the line and the KIND, never the value. CI logs are public,
# and a gate that echoes the value it refused publishes it a second time.

# The project's own domain. Hosts under it are the real deployment's names and
# may appear in ADRs and issues, never in source, tests or the self-hosting
# templates. Written escaped, so this file does not match its own pattern.
DEPLOY_VALUE_PROJECT_DOMAIN='openzigs\.com'
# The one host under that domain that every install uses: the public tile
# server the app reads basemap tiles from. It is not a deployment's name.
DEPLOY_VALUE_PUBLIC_HOST='tiles'

# Every kind, in the order a report lists them.
DEPLOY_VALUE_KINDS=(ipv4 ipv6 healthchecks ntfy tailnet grafana backblaze resend hostname)

# The grep that finds a candidate for the hostname kind, for a caller that
# prefilters many files before asking about each one.
# shellcheck disable=SC2034 # read by check-repo-rules.sh, which sources this
DEPLOY_VALUE_HOSTNAME_PATTERN="[A-Za-z0-9-]+\\.${DEPLOY_VALUE_PROJECT_DOMAIN}"

# deploy_value_describe <kind>: the words a finding uses for a kind.
deploy_value_describe() {
  case "$1" in
    ipv4) printf 'a public IPv4 address' ;;
    ipv6) printf 'a public IPv6 address' ;;
    healthchecks) printf 'a healthchecks ping URL with a check UUID' ;;
    ntfy) printf 'an ntfy.sh topic URL' ;;
    tailnet) printf 'a tailnet machine name (*.ts.net)' ;;
    grafana) printf 'a Grafana Cloud stack URL (*.grafana.net)' ;;
    backblaze) printf 'a Backblaze B2 key ID or application key' ;;
    resend) printf 'a Resend API key (re_...)' ;;
    hostname) printf "the project's real hostname" ;;
    *) printf 'an unknown kind %s' "$1" ;;
  esac
}

# A label that is a placeholder, not a name: `your-...` or `example`.
_dv_placeholder() {
  case "$1" in your-* | YOUR-* | example) return 0 ;; esac
  return 1
}

# _dv_ipv4_public <a> <b> <c> <d> <token>: true when the address is public.
_dv_ipv4_public() {
  local a="$1" b="$2" c="$3" token="$5"
  if [ "${a}" -eq 0 ] || [ "${a}" -eq 10 ] || [ "${a}" -eq 127 ] || [ "${a}" -ge 224 ]; then
    return 1
  fi
  if [ "${a}" -eq 169 ] && [ "${b}" -eq 254 ]; then return 1; fi
  if [ "${a}" -eq 172 ] && [ "${b}" -ge 16 ] && [ "${b}" -le 31 ]; then return 1; fi
  if [ "${a}" -eq 192 ] && [ "${b}" -eq 168 ]; then return 1; fi
  if [ "${a}" -eq 192 ] && [ "${b}" -eq 0 ] && [ "${c}" -eq 2 ]; then return 1; fi
  if [ "${a}" -eq 198 ] && [ "${b}" -eq 51 ] && [ "${c}" -eq 100 ]; then return 1; fi
  if [ "${a}" -eq 203 ] && [ "${b}" -eq 0 ] && [ "${c}" -eq 113 ]; then return 1; fi
  # The tailnet's CGNAT range is allowed as the RANGE and only as the range:
  # one address in it is one machine on the real tailnet.
  if [ "${a}" -eq 100 ] && [ "${b}" -ge 64 ] && [ "${b}" -le 127 ]; then
    [ "${token}" = '100.64.0.0/10' ] && return 1
    # Tailscale's MagicDNS resolver is the one fixed address in the range: it is
    # the same on every tailnet, so it names no machine and no tailnet.
    [ "${token}" = '100.100.100.100' ] && return 1
  fi
  return 0
}

_dv_ipv4() {
  local hit n token a b c d rest octet
  while IFS= read -r hit; do
    n="${hit%%:*}"
    token="${hit#*:}"
    IFS=. read -r a b c d rest <<< "${token%%/*}"
    # Exactly four parts: `1.2.3.4.5` is a version, not an address.
    [ -n "${d}" ] && [ -z "${rest}" ] || continue
    for octet in "${a}" "${b}" "${c}" "${d}"; do
      # `10#` because a leading zero would otherwise be read as octal.
      { [ "${#octet}" -le 3 ] && [ "$((10#${octet}))" -le 255 ]; } || continue 2
    done
    if _dv_ipv4_public "$((10#${a}))" "$((10#${b}))" "$((10#${c}))" "$((10#${d}))" "${token}"; then
      printf '%s\tipv4\n' "${n}"
    fi
  done < <(grep -nEo '[0-9]+(\.[0-9]+)+(/[0-9]+)?' "$1" 2> /dev/null)
}

# _dv_ipv6_groups <side>: echo how many groups a `:`-separated run holds, or
# fail if any is not one to four hex digits. An empty side holds none.
_dv_ipv6_groups() {
  local side="$1" parts=() part
  [ -n "${side}" ] || {
    printf '0'
    return 0
  }
  case "${side}" in :* | *: | *::*) return 1 ;; esac
  IFS=: read -r -a parts <<< "${side}"
  for part in "${parts[@]}"; do
    case "${part}" in '' | *[!0-9A-Fa-f]*) return 1 ;; esac
    [ "${#part}" -le 4 ] || return 1
  done
  printf '%s' "${#parts[@]}"
}

# _dv_ipv6_public <token>: true when the token is a valid IPv6 address in global
# unicast (2000::/3) and outside the documentation prefix 2001:db8::/32. A time
# (`10:20:30`), a MAC address or a port mapping (`:8787:8787`) is not a valid
# address, so it never gets as far as the range test.
_dv_ipv6_public() {
  local token="$1" left right left_count right_count first second compressed=0
  case "${token}" in *:::* | *::*::*) return 1 ;; esac
  case "${token}" in
    *::*)
      compressed=1
      left="${token%%::*}"
      right="${token#*::}"
      ;;
    *)
      left="${token}"
      right=""
      ;;
  esac
  left_count="$(_dv_ipv6_groups "${left}")" || return 1
  right_count="$(_dv_ipv6_groups "${right}")" || return 1
  if [ "${compressed}" -eq 1 ]; then
    [ "$((left_count + right_count))" -le 7 ] || return 1
  else
    [ "${left_count}" -eq 8 ] || return 1
  fi
  # `::1`, `::` and `::ffff:...` start with a zero group: never public.
  [ "${left_count}" -gt 0 ] || return 1
  first="$((16#${left%%:*}))"
  second=0
  case "${left}" in *:*)
    second="${left#*:}"
    second="$((16#${second%%:*}))"
    ;;
  esac
  [ "${first}" -ge "$((16#2000))" ] && [ "${first}" -le "$((16#3fff))" ] || return 1
  if [ "${first}" -eq "$((16#2001))" ] && [ "${second}" -eq "$((16#0db8))" ]; then
    return 1
  fi
  return 0
}

_dv_ipv6() {
  local hit n
  while IFS= read -r hit; do
    n="${hit%%:*}"
    if _dv_ipv6_public "${hit#*:}"; then
      printf '%s\tipv6\n' "${n}"
    fi
  done < <(grep -nEo '[0-9A-Fa-f]{0,4}(:[0-9A-Fa-f]{0,4}){2,7}' "$1" 2> /dev/null)
}

# hc-ping.com/<uuid>, or a self-hosted healthchecks' /ping/<uuid>.
_dv_healthchecks() {
  local hit
  while IFS= read -r hit; do
    printf '%s\thealthchecks\n' "${hit%%:*}"
  done < <(grep -nEoi \
    '(hc-ping\.com|/ping)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' \
    "$1" 2> /dev/null)
}

# ntfy.sh itself, not docs.ntfy.sh: the character before the host is not part
# of a host name. Case-insensitive, like every other host kind: a host name is.
_dv_ntfy() {
  local hit
  while IFS= read -r hit; do
    _dv_placeholder "${hit##*[Nn][Tt][Ff][Yy].[Ss][Hh]/}" && continue
    printf '%s\tntfy\n' "${hit%%:*}"
  done < <(grep -nEoi '(^|[^A-Za-z0-9.-])ntfy\.sh/[A-Za-z0-9_-]+' "$1" 2> /dev/null)
}

# The label right before `.ts.net` is the tailnet's name (or a machine's, on
# a bare tailnet host). `<tailnet>.ts.net` and `${X}.ts.net` have no label.
_dv_tailnet() {
  local hit match
  while IFS= read -r hit; do
    match="${hit#*:}"
    _dv_placeholder "${match:0:${#match}-7}" && continue
    printf '%s\ttailnet\n' "${hit%%:*}"
  done < <(grep -nEoi '[A-Za-z0-9-]+\.ts\.net' "$1" 2> /dev/null)
}

# Every *.grafana.net host is one stack or one region's endpoint for it.
_dv_grafana() {
  local hit match
  while IFS= read -r hit; do
    match="${hit#*:}"
    _dv_placeholder "${match:0:${#match}-12}" && continue
    printf '%s\tgrafana\n' "${hit%%:*}"
  done < <(grep -nEoi '[A-Za-z0-9-]+\.grafana\.net' "$1" 2> /dev/null)
}

# A B2 application key ID is 25 hex digits starting `00`; an application key
# starts `K00`. Bounded on both sides, so a 40- or 64-digit hash never matches.
_dv_backblaze() {
  local hit
  while IFS= read -r hit; do
    printf '%s\tbackblaze\n' "${hit%%:*}"
  done < <(grep -nEo \
    '(^|[^0-9A-Za-z])(00[0-9a-f]{23}([^0-9A-Za-z]|$)|K00[0-9A-Za-z+/]{20,})' \
    "$1" 2> /dev/null)
}

# `re_`, a short id, `_`, a long secret. `re_xxxxxxxxx`, the docs' placeholder,
# has no second part.
_dv_resend() {
  local hit
  while IFS= read -r hit; do
    printf '%s\tresend\n' "${hit%%:*}"
  done < <(grep -nEo '(^|[^A-Za-z0-9_])re_[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,}' "$1" 2> /dev/null)
}

_dv_hostname() {
  local hit match label
  while IFS= read -r hit; do
    match="${hit#*:}"
    label="${match%%.*}"
    case "${label}" in "${DEPLOY_VALUE_PUBLIC_HOST}" | TILES | Tiles) continue ;; esac
    printf '%s\thostname\n' "${hit%%:*}"
  done < <(grep -nEoi "${DEPLOY_VALUE_HOSTNAME_PATTERN}" "$1" 2> /dev/null)
}

# deploy_value_findings <file> [kind...]: one `LINE<TAB>KIND` per finding in
# the file, for every kind or the ones named. Prints nothing for a clean file.
# Never prints the value.
deploy_value_findings() {
  local file="$1" kind
  shift
  [ "$#" -gt 0 ] || set -- "${DEPLOY_VALUE_KINDS[@]}"
  # A binary file holds no template text, and grep would only say "matches".
  grep -qI '' "${file}" 2> /dev/null || return 0
  for kind in "$@"; do
    "_dv_${kind}" "${file}"
  done
}
