#!/usr/bin/env bash
# Run the real settings and transport functions without UCI, ubus or a serial device.
set -eu
pkg=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/boot-scan"
sed -e '/^\. /d' -e '/^config_load qmodem$/,$d' \
    -e "s|/var/run/qmodem|$tmp|g" "$pkg/../qmodem_settings/files/usr/sbin/qmodem-settings" > "$tmp/settings"
. "$tmp/settings"
config_list_foreach() { :; }
config_get() {
    local value=${4:-}
    case "$3" in
        state) value=$device_status ;;
        name) value=t99w368 ;;
        at_port) value=/dev/ttyUSB3 ;;
    esac
    printf -v "$1" %s "$value"
}
write_state() { echo "$*" >> "$tmp/status"; }
uci() { return 1; }
json_init() { :; }
json_add_string() { :; }
json_add_int() { :; }
json_dump() { echo '{}'; }
jsonfilter() { cat; }
ubus() { echo "$*" >> "$tmp/calls"; echo success; }
device_status=disabled
apply_one 2_1_4
device_status=enabled
: > "$tmp/boot-scan/2_1_4"
apply_one 2_1_4
[ ! -e "$tmp/calls" ]
[ "$(grep -c 'pending awaiting_detection' "$tmp/status")" -eq 2 ]
rm "$tmp/boot-scan/2_1_4"
apply_one 2_1_4
grep -q 'lease_acquire' "$tmp/calls"
grep -q 'sendat' "$tmp/calls"
grep -q 'lease_release' "$tmp/calls"

QMODEM_HOME="$pkg/files/usr/share/qmodem"
QMODEM_LIB_FUNCTIONS="$pkg/tests/lib/functions_stub.sh"
QMODEM_COLLECT_TESTCASE=0
sed -e "s|/var/lock|$tmp|g" -e 's|/usr/bin/lua|mock_lua|g' "$QMODEM_HOME/modem_util.sh" > "$tmp/util"
. "$tmp/util"
flock() { :; }
mock_lua() { printf '%s\n' "$4"; }
tom_modem() { printf '%s\n' "${!#}"; }
sms_tool_q() { printf '%s\n' "$2"; }
uci() { echo "$tool"; }
qmodem_t99_port() { [ "$tool" = t99 ]; }
for tool in t99 0 1; do
    [ "$(fastat /dev/ttyUSB3 ATI 5)" = 5 ]
    [ "$(fastat /dev/ttyUSB3 ATI)" = 1 ]
done
echo 'PASS: settings wait for discovery and all fast transports receive probe timeout'
