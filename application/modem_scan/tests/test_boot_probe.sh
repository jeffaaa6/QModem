#!/bin/sh
# Exercise add_modem() against a saved enabled section and a synthetic USB slot.
set -eu
src=$(cd "$(dirname "$0")/../src" && pwd)
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT INT TERM
export build
slot="$build/sys/bus/usb/devices/2-1.4"
mkdir -p "$slot/2-1.4:1.3/ttyUSB3" "$slot/2-1.4:1.5/net/wwan0" \
    "$build/option" "$build/cdc_mbim" "$build/run/boot-scan" "$build/lock"
ln -s "$build/option" "$slot/2-1.4:1.3/driver"
ln -s "$build/cdc_mbim" "$slot/2-1.4:1.5/driver"
touch "$build/ttyUSB3" "$build/run/boot-scan/2_1_4"
# Replace only absolute I/O paths in the test copy.
sed "s|/var/run/qmodem|$build/run|g" "$src/modem_scan_common.h" > "$build/modem_scan_common.h"
sed -e "s|/dev/%s|$build/%s|g" -e "s|/var/lock|$build/lock|g" \
    -e "s|/usr/share/qmodem/modem_util.sh|$build/util|g" \
    -e "s|/usr/share/qmodem/modem_hook.sh|$build/hook|g" \
    -e "s|/etc/init.d/qmodem_network|$build/reload|g" \
    "$src/modem_scand.c" > "$build/modem_scand.c"
cat > "$build/util" <<'SH'
fastat() {
    [ "$2" = ATI ] && [ "$3" = 5 ] && [ -z "${fail_at:-}" ] || return 1
    echo OK
}
at() { echo T99W368; }
SH
cat > "$build/uci" <<'SH'
#!/bin/sh
case "$1:$2:$3" in
    -q:get:qmodem.2_1_4) echo modem-device ;;
    -q:get:qmodem.2_1_4.name) echo t99w368 ;;
    -q:get:qmodem.2_1_4.network) echo wwan0 ;;
    -q:get:qmodem.2_1_4.at_port) echo "$build/ttyUSB3" ;;
    -q:get:qmodem.2_1_4.state) echo enabled ;;
    -q:get:*) exit 1 ;;
    commit:qmodem:*) test -z "${fail_commit:-}" ;;
esac
SH
cat > "$build/hook" <<'SH'
#!/bin/sh
[ ! -f "$build/run/boot-scan/$1" ] && echo "hook $1" >> "$build/log"
SH
printf '#!/bin/sh\necho "$1" >> "$build/log"\n' > "$build/reload"
chmod +x "$build/uci" "$build/hook" "$build/reload"
cat > "$build/check.c" <<'C'
#define main scanner_main
#include "modem_scand.c"
#undef main
#include <assert.h>
int main(void) {
    const char *marker = QMODEM_RUN_DIR "/boot-scan/2_1_4";
    pthread_mutex_init(&g.queue_lock, NULL);
    g.support_json = json_tokener_parse("{\"modem_support\":{\"usb\":{\"t99w368\":{}}}}");
    g.at_probe_workers = 1;
    g.at_timeout_fast = 5;
    g.at_timeout_model = 8;
    setenv("fail_at", "1", 1);
    assert(add_modem("2-1.4", "usb") != 0 && path_exists(marker));
    unsetenv("fail_at");
    setenv("fail_commit", "1", 1);
    assert(add_modem("2-1.4", "usb") != 0 && path_exists(marker));
    unsetenv("fail_commit");
    assert(add_modem("2-1.4", "usb") == 0 && !path_exists(marker));
    assert(add_modem("2-1.4", "usb") == 0);
    json_object_put(g.support_json);
    return 0;
}
C
${CC:-cc} -std=c99 -D_GNU_SOURCE ${CPPFLAGS:-} ${CFLAGS:-} \
    -DQMODEM_SYSFS_ROOT=\""$build/sys"\" "$build/check.c" ${LDFLAGS:-} -ljson-c -lpthread -o "$build/check"
PATH="$build:$PATH" "$build/check"
[ "$(cat "$build/log")" = "$(printf 'hook 2_1_4\nreload\nhook 2_1_4')" ]
echo 'PASS: no early access on ATI/commit failure, reload exactly once after fresh detection'
