#!/bin/sh
# 仅对 T99W368 生效，复用实时漫游门禁与 5G NSA/CA 诊断，不影响其他厂商实现
t99w368_emit()
{
    local group="$1" payload old_ns keys row key value title category kind min_value max_value unit
    payload=$(/usr/bin/lua /usr/share/qmodem/t99w368-network.lua info "$config_section" "$group")
    [ "$group" != connection ] || connect_status=$(printf '%s' "$payload" | jsonfilter -e '@.modem_info[0].value')
    json_set_namespace t99_display old_ns
    if ! json_load "$payload" || ! json_select modem_info; then
        json_set_namespace "$old_ns"
        return 1
    fi
    json_get_keys keys
    for row in $keys; do
        json_select "$row"
        json_get_var key key
        json_get_var value value
        json_get_var title full_name
        json_get_var category class
        json_get_var kind type
        json_get_var min_value min_value
        json_get_var max_value max_value
        json_get_var unit unit
        json_select ..
        json_set_namespace "$old_ns"
        if [ "$kind" = "progress_bar" ]; then
            add_bar_info_entry "$key" "$value" "$title" "$min_value" "$max_value" "$unit" "$category"
        else
            add_plain_info_entry "$key" "$value" "$title" "$category"
        fi
        json_set_namespace t99_display
    done
    json_cleanup
    json_set_namespace "$old_ns"
}

get_connect_status()
{
    connect_status=No
    t99w368_emit connection
}

network_info()
{
    t99w368_emit network
}

cell_info()
{
    t99w368_emit cells
}
