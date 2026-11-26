#!/bin/sh
# 交接锁仅覆盖门禁校验 -> 启动 CM -> 发布 PID，绝不贯穿 CM 整个生命周期
set -u
umask 077
cfg=$1
iface=$2
shift 2
case "$cfg:$iface" in *[!a-zA-Z0-9_:-]*|:*) exit 2 ;; esac
case "${1:-}" in quectel-CM|quectel-CM-M) ;; *) exit 2 ;; esac
root="/var/run/qmodem/t99w368/$cfg"
qmodem_dir="/var/run/qmodem/${cfg}_dir"
mkdir -p "$root" "$qmodem_dir"
child=''
waiting=0
cleanup()
{
    if [ -n "$child" ]; then
        [ "$waiting" != 1 ] || kill -INT "$child" 2>/dev/null || true
        flock 9
        [ "$(cat "$root/cm.pid" 2>/dev/null)" != "$child" ] || rm -f "$root/cm.pid"
        [ "$(cat "$qmodem_dir/$cfg.pid" 2>/dev/null)" != "$child" ] || rm -f "$qmodem_dir/$cfg.pid" "$qmodem_dir/cm.start"
        flock -u 9
    fi
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
exec 9>"/var/lock/qmodem-t99-handoff-$cfg"
flock 9
/usr/bin/lua /usr/share/qmodem/t99w368-network.lua prelaunch "$cfg" >/dev/null 2>&1 || exit 3
ifup "$iface"
[ "$(uci -q get network.${iface}v6)" != interface ] || ifup "${iface}v6"
"$@" 9>&- &
child=$!
printf '%s\n' "$child" > "$root/cm.pid.new"
mv "$root/cm.pid.new" "$root/cm.pid"
# 同步写入 QModem 3.4 标准 PID / cm.start，保持与 wwan_hang() 兼容
printf '%s\n' "$child" > "$qmodem_dir/$cfg.pid"
awk '{print $22}' "/proc/$child/stat" > "$qmodem_dir/cm.start" 2>/dev/null || :
flock -u 9
waiting=1
wait "$child"
code=$?
waiting=0
exit "$code"
