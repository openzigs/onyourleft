# shellcheck shell=bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# deploy-values.cases.sh -- the red and near-miss cases for scripts/deploy-values.sh
# (#3726). Sourced by both suites that prove its patterns:
# check-repo-rules.test.sh (rule REL004, one fixture file per case) and
# check-pr-text.test.sh (the same text on stdin). One table, so a case added
# here is proved on both paths.
#
# Every value is SYNTHETIC. The first public addresses are well-known public
# resolvers' and nobody's deployment; the ones added in #3737 are made up, in
# public ranges no deployment of this project uses; every label, topic, UUID
# and key is made up, and none is a label any real deployment of this project has used. The
# key-shaped ones and the project hostname are assembled from pieces, so this
# file does not itself carry the shape REL004 refuses (scripts/ is in its
# hostname scope) or a string a push-protection scanner would stop.
#
# Format:
#   RED:       KIND|TOKEN|TEXT. TEXT must be reported as KIND, and TOKEN -- the
#              secret part itself: the address, the UUID, the topic, the label,
#              the key -- must not appear anywhere in the output. TOKEN is the
#              narrowest thing a leaking message could print, so the assertion
#              also catches a message that prints only the matched token.
#   NEAR_MISS: KIND|TEXT, clean under every kind.
# Both suites also check that every kind in DEPLOY_VALUE_KINDS has at least one
# of each, so a new kind cannot land unproved.

# shellcheck disable=SC2034 # the arrays are read by the suites that source this

_dv_host_label='not-a-host'
_dv_project_host="${_dv_host_label}.openzigs"'.com'
_dv_project_host_upper='NOT-A-HOST.OPENZIGS'".COM"
_dv_b2_key_id='00123456789'"00000000000001"
_dv_b2_key='K00'"1aBcDeFgHiJkLmNoPqRsTuVwXyZ01"
_dv_resend_secret='ThisIsNotA'"RealKey000000"
_dv_resend_key='re_'"AbCdEf12_${_dv_resend_secret}"
_dv_uuid='0b0c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3'
_dv_uuid_upper='0B0C1D2E-3F40-4A5B-8C6D-7E8F90A1B2C3'

DEPLOY_VALUE_RED=(
  "ipv4|8.8.8.8|OYL_PUBLIC_ADDRESS=8.8.8.8"
  "ipv4|100.101.102.103|a tailnet machine at 100.101.102.103"
  "ipv4|172.32.0.1|just outside RFC 1918: 172.32.0.1"
  "ipv4|100.64.0.0|the range written as one address: 100.64.0.0/24"
  "ipv4|203.0.114.7|first octet 200-223, just past a documentation range: 203.0.114.7"
  "ipv4|172.15.255.1|just below RFC 1918: 172.15.255.1"
  "ipv4|192.0.3.1|just past the 192.0.2.0/24 documentation range: 192.0.3.1"
  "ipv6|2606:4700:4700::1111|AAAA 2606:4700:4700::1111"
  "ipv6|2001:4860:4860::8888|listen [2001:4860:4860::8888]:443"
  "ipv6|2a0b:4e07:1:0:0:0:0:7|written out in full: 2a0b:4e07:1:0:0:0:0:7"
  "ipv6|3a0b:4e07:1::7|in 3000::/4, the top of global unicast: 3a0b:4e07:1::7"
  "ipv6|2a0b:4e07:1::7|an SPF record: v=spf1 ip6:2a0b:4e07:1::7 -all"
  "ipv6|2a0b:4e07:1::7|a word ending in hex letters: iface:2a0b:4e07:1::7"
  "ipv6|2a0b:4e07:1:0:0:0:0:7|written in full after a word: addr:2a0b:4e07:1:0:0:0:0:7"
  "ipv6|2a0b:4e07:1::7|at the end of a clause: the box is 2a0b:4e07:1::7: check it"
  "healthchecks|${_dv_uuid}|curl -fsS https://hc-ping.com/${_dv_uuid}"
  "healthchecks|${_dv_uuid}|a self-hosted one: https://hc.example.org/ping/${_dv_uuid}"
  "healthchecks|${_dv_uuid_upper}|upper case: HTTPS://HC-PING.COM/${_dv_uuid_upper}"
  "ntfy|oyl-alerts-x7q2|OYL_ALERT_URL=https://ntfy.sh/oyl-alerts-x7q2"
  "ntfy|OYL-ALERTS-X7Q2|upper case: HTTPS://NTFY.SH/OYL-ALERTS-X7Q2"
  "ntfy|yours-alerts-x7q2|a topic that only starts like a placeholder: https://ntfy.sh/yours-alerts-x7q2"
  "tailnet|tail0a1b2c|OYL_INSTANCE_ORIGIN=https://${_dv_host_label}.tail0a1b2c.ts.net"
  "tailnet|TAIL0A1B2C|upper case: HTTPS://NOT-A-HOST.TAIL0A1B2C.TS.NET"
  "tailnet|examples|a label that only starts like a placeholder: https://${_dv_host_label}.examples.ts.net"
  "grafana|oylstack|remote_write: https://oylstack.grafana.net/api/prom/push"
  "grafana|OYLSTACK|upper case: HTTPS://OYLSTACK.GRAFANA.NET/api/prom/push"
  "backblaze|${_dv_b2_key_id}|B2_ACCOUNT_ID=${_dv_b2_key_id}"
  "backblaze|${_dv_b2_key}|B2_ACCOUNT_KEY=${_dv_b2_key}"
  "resend|${_dv_resend_secret}|RESEND_API_KEY=${_dv_resend_key}"
  "hostname|${_dv_host_label}|OYL_INSTANCE_ORIGIN=https://${_dv_project_host}"
  "hostname|NOT-A-HOST|upper case: HTTPS://${_dv_project_host_upper}"
)

DEPLOY_VALUE_NEAR_MISS=(
  "ipv4|private and documentation ranges: 10.0.0.5 172.31.255.255 192.168.65.254 192.0.2.10 198.51.100.7 203.0.113.9"
  "ipv4|loopback, every interface, link-local, a netmask: 127.0.0.1 0.0.0.0 169.254.1.1 255.255.255.0"
  "ipv4|the tailnet range as a range: 100.64.0.0/10"
  "ipv4|Tailscale's MagicDNS resolver, the same on every tailnet: 100.100.100.100"
  "ipv4|a version and two non-addresses: 1.2.3.4.5 300.1.1.1 8.8.8.256"
  "ipv6|documentation, link-local, ULA, loopback: 2001:db8::1 fe80::1 fd12:3456::1 ::1"
  "ipv6|a time, a MAC address, a port mapping, an EXIF date: 12:30:45 aa:bb:cc:dd:ee:ff 127.0.0.1:8787:8787 2026:12:04"
  "ipv6|a ULA and a documentation address whose next group looks global: fd00:2a0b::1 2001:db8:2a0b::1 fd00:2a0b::1: done"
  "healthchecks|https://hc-ping.com/<your-check-uuid> and https://healthchecks.io/docs/"
  "ntfy|https://ntfy.sh/<topic>, https://ntfy.sh/your-topic and https://docs.ntfy.sh/publish/"
  "tailnet|https://onyourleft.your-tailnet.ts.net and https://<machine>.<tailnet>.ts.net"
  "grafana|https://your-stack.grafana.net and https://grafana.com/docs/"
  "backblaze|image: x@sha256:8262851b2846b87c649eddf3e76beb270c52f4d1bc94559f47efde16b0841551"
  "backblaze|the release-signing key's fingerprint, the one allowed key-shaped item: 0012345678900000000000001abcdef012345678"
  "backblaze|its SSH form: SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s"
  "resend|RESEND_API_KEY=re_xxxxxxxxx and pre_release_candidate_number_one"
  "hostname|tiles.openzigs.com and https://openzigs.com/on-your-left/"
)

# _dv_case_name <text>: the text with the synthetic project host written as
# <host>, for a case's name. A suite prints its case names into the public CI
# log, and a synthetic label under the real domain is still a host under it
# there (#3978). Replace first, then truncate, so no part of a host is left.
_dv_case_name() {
  local text="$1"
  text="${text//"${_dv_project_host}"/<host>}"
  printf '%s' "${text//"${_dv_project_host_upper}"/<HOST>}"
}

# _dv_name_names_host <name>: true when a case name would print a host under
# the project's domain, by the hostname kind's own test (the tile host is
# every install's and passes). Each suite fails such a name without printing
# it (#3978). Needs scripts/deploy-values.sh sourced, as both suites do.
_dv_name_names_host() {
  local file found
  file="$(mktemp)" || return 0
  printf '%s\n' "$1" > "${file}"
  found="$(deploy_value_findings "${file}" hostname)"
  rm -f "${file}"
  [ -n "${found}" ]
}
