# shellcheck shell=bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# deploy-values.cases.sh -- the red and near-miss cases for scripts/deploy-values.sh
# (#3726). Sourced by both suites that prove its patterns:
# check-repo-rules.test.sh (rule REL004, one fixture file per case) and
# check-pr-text.test.sh (the same text on stdin). One table, so a case added
# here is proved on both paths.
#
# Every value is SYNTHETIC. The public addresses are well-known public
# resolvers' and nobody's deployment; every label, topic, UUID and key is made
# up, and none is a label any real deployment of this project has used. The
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
_dv_b2_key_id='00123456789'"00000000000001"
_dv_b2_key='K00'"1aBcDeFgHiJkLmNoPqRsTuVwXyZ01"
_dv_resend_secret='ThisIsNotA'"RealKey000000"
_dv_resend_key='re_'"AbCdEf12_${_dv_resend_secret}"
_dv_uuid='0b0c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3'

DEPLOY_VALUE_RED=(
  "ipv4|8.8.8.8|OYL_PUBLIC_ADDRESS=8.8.8.8"
  "ipv4|100.101.102.103|a tailnet machine at 100.101.102.103"
  "ipv4|172.32.0.1|just outside RFC 1918: 172.32.0.1"
  "ipv4|100.64.0.0|the range written as one address: 100.64.0.0/24"
  "ipv6|2606:4700:4700::1111|AAAA 2606:4700:4700::1111"
  "ipv6|2001:4860:4860::8888|listen [2001:4860:4860::8888]:443"
  "healthchecks|${_dv_uuid}|curl -fsS https://hc-ping.com/${_dv_uuid}"
  "healthchecks|${_dv_uuid}|a self-hosted one: https://hc.example.org/ping/${_dv_uuid}"
  "ntfy|oyl-alerts-x7q2|OYL_ALERT_URL=https://ntfy.sh/oyl-alerts-x7q2"
  "ntfy|OYL-ALERTS-X7Q2|upper case: HTTPS://NTFY.SH/OYL-ALERTS-X7Q2"
  "tailnet|tail0a1b2c|OYL_INSTANCE_ORIGIN=https://${_dv_host_label}.tail0a1b2c.ts.net"
  "grafana|oylstack|remote_write: https://oylstack.grafana.net/api/prom/push"
  "backblaze|${_dv_b2_key_id}|B2_ACCOUNT_ID=${_dv_b2_key_id}"
  "backblaze|${_dv_b2_key}|B2_ACCOUNT_KEY=${_dv_b2_key}"
  "resend|${_dv_resend_secret}|RESEND_API_KEY=${_dv_resend_key}"
  "hostname|${_dv_host_label}|OYL_INSTANCE_ORIGIN=https://${_dv_project_host}"
)

DEPLOY_VALUE_NEAR_MISS=(
  "ipv4|private and documentation ranges: 10.0.0.5 172.31.255.255 192.168.65.254 192.0.2.10 198.51.100.7 203.0.113.9"
  "ipv4|loopback, every interface, link-local, a netmask: 127.0.0.1 0.0.0.0 169.254.1.1 255.255.255.0"
  "ipv4|the tailnet range as a range: 100.64.0.0/10"
  "ipv4|Tailscale's MagicDNS resolver, the same on every tailnet: 100.100.100.100"
  "ipv4|a version and two non-addresses: 1.2.3.4.5 300.1.1.1 8.8.8.256"
  "ipv6|documentation, link-local, ULA, loopback: 2001:db8::1 fe80::1 fd12:3456::1 ::1"
  "ipv6|a time, a MAC address, a port mapping, an EXIF date: 12:30:45 aa:bb:cc:dd:ee:ff 127.0.0.1:8787:8787 2026:12:04"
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
