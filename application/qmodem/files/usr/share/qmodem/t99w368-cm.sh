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

# 自动插卡适配：若未手动指定 APN（留空/auto）或处于默认双栈模式，查询核心网已激活的默认承载（AT+CGCONTRDP）
# 自动沿用真实上网 APN 与承载协议族；用户手填自定义 APN 或锁死单栈时 100% 尊重用户参数
need_auto_probe=0
has_v4=0
has_v6=0
has_s=0
s_apn=''
expect_s=0
for arg in "$@"; do
    if [ "$expect_s" = 1 ]; then
        case "$arg" in
            -*) ;;
            *) s_apn="$arg" ;;
        esac
        expect_s=0
    fi
    case "$arg" in
        -4) has_v4=1 ;;
        -6) has_v6=1 ;;
        -s) has_s=1; expect_s=1 ;;
    esac
done
s_apn_lc=$(printf '%s' "$s_apn" | tr 'A-Z' 'a-z')
if [ "$has_s" = 0 ] || [ -z "$s_apn" ] || [ "$s_apn_lc" = "auto" ] || { [ "$has_v4" = 1 ] && [ "$has_v6" = 1 ]; }; then
    need_auto_probe=1
fi

if [ "$need_auto_probe" = 1 ]; then
    auto_apn=''
    auto_pdp=''
    probe_out=$(/usr/bin/lua /usr/share/qmodem/t99w368-network.lua resolve-dial "$cfg" 2>/dev/null || true)
    if [ -n "$probe_out" ]; then
        auto_apn=$(printf '%s\n' "$probe_out" | sed -n 's/^apn=//p' | head -n 1)
        auto_pdp=$(printf '%s\n' "$probe_out" | sed -n 's/^pdp=//p' | head -n 1)
    fi
    # 强校验标量内容，防止任何非法字符进入参数列表
    case "$auto_apn" in
        ''|*[!A-Za-z0-9._-]*) auto_apn='' ;;
    esac
    case "$auto_pdp" in
        ip|ipv6|ipv4v6) ;;
        *) auto_pdp='' ;;
    esac

    if [ -n "$auto_apn" ]; then
        effective_apn="$s_apn"
        replace_apn=0
        append_apn=0
        if [ "$has_s" = 0 ]; then
            append_apn=1
            effective_apn="$auto_apn"
        elif [ -z "$s_apn" ] || [ "$s_apn_lc" = "auto" ]; then
            replace_apn=1
            effective_apn="$auto_apn"
        fi

        drop_flag=''
        effective_lc=$(printf '%s' "$effective_apn" | tr 'A-Z' 'a-z')
        auto_lc=$(printf '%s' "$auto_apn" | tr 'A-Z' 'a-z')
        if [ "$has_v4" = 1 ] && [ "$has_v6" = 1 ] && [ "$effective_lc" = "$auto_lc" ]; then
            case "$auto_pdp" in
                ip) drop_flag='-6' ;;
                ipv6) drop_flag='-4' ;;
            esac
        fi

        if [ "$replace_apn" = 1 ] || [ "$append_apn" = 1 ] || [ -n "$drop_flag" ]; then
            argc=$#
            idx=0
            next_is_apn=0
            while [ "$idx" -lt "$argc" ]; do
                tok=$1
                shift
                idx=$((idx + 1))
                if [ "$next_is_apn" = 1 ]; then
                    next_is_apn=0
                    case "$tok" in
                        -*)
                            set -- "$@" "$auto_apn"
                            ;;
                        *)
                            set -- "$@" "$auto_apn"
                            continue
                            ;;
                    esac
                fi
                if [ -n "$drop_flag" ] && [ "$tok" = "$drop_flag" ]; then
                    continue
                fi
                set -- "$@" "$tok"
                if [ "$replace_apn" = 1 ] && [ "$tok" = "-s" ]; then
                    next_is_apn=1
                fi
            done
            if [ "$next_is_apn" = 1 ]; then
                set -- "$@" "$auto_apn"
            elif [ "$append_apn" = 1 ]; then
                set -- "$@" -s "$auto_apn"
            fi
        fi
    fi
fi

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
