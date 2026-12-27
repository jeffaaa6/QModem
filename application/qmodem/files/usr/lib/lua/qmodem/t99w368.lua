-- T99W368 纯函数 AT 解析、漫游门禁与选网状态机核心库
local M = {}
local function trim(s) return (tostring(s or ""):gsub("^%s+", ""):gsub("%s+$", "")) end
M.trim = trim

function M.pid(text)
    if type(text) ~= "string" then return nil end
    local value = text:match("^%s*(%d+)%s*$")
    local pid = value and tonumber(value)
    return pid and pid > 1 and pid <= 4194304 and pid or nil
end

function M.valid_id(s)
    return type(s) == "string" and #s > 0 and #s <= 64 and s:match("^[%w_]+$") ~= nil
end

function M.valid_plmn(s)
    return type(s) == "string" and (#s == 5 or #s == 6) and s:match("^%d+$") ~= nil
end

function M.strip_apn_oi(apn)
    local s = trim(apn)
    s = s:gsub('^"(.*)"$', '%1')
    s = trim(s)
    -- 3GPP 核心网常在 APN 后附加 .mncXXX.mccYYY.gprs 运营商标识，拨号时取基础 APN 兼容性最好
    local stripped = s:gsub("%.[mM][nN][cC]%d+%.[mM][cC][cC]%d+%.[gG][pP][rR][sS]$", "")
    return stripped
end

function M.valid_apn(apn)
    return type(apn) == "string" and #apn >= 1 and #apn <= 63 and apn:match("^[%w%.%-_]+$") ~= nil
end

local NON_INTERNET_APNS = {
    ims = true, sos = true, hos = true, xcap = true,
    emergency = true, mms = true, ut = true, cbs = true,
    fota = true, supl = true, e911 = true, auto = true,
}

function M.is_internet_apn(apn)
    local cleaned = M.strip_apn_oi(apn)
    if not M.valid_apn(cleaned) then return false end
    return not NON_INTERNET_APNS[cleaned:lower()]
end

local function parse_dotted_bytes(text)
    local nums = {}
    for part in (text or ""):gmatch("[^%.]+") do
        if not part:match("^%d+$") then return nil end
        local n = tonumber(part)
        if not n or n < 0 or n > 255 then return nil end
        nums[#nums + 1] = n
    end
    return nums
end

local function detect_cgcontrdp_family(addr)
    addr = trim(addr)
    if addr == "" then return nil end
    -- 标准冒号格式 IPv6（如 2409:8900::1 或 fe80::1）
    if addr:find(":", 1, true) then
        if addr:match("^[%x:]+$") and addr:match("[1-9a-fA-F]") then
            return "ipv6"
        end
        return nil
    end
    -- 3GPP 点分十进制格式：4/8 段为 IPv4(+掩码)，16/32 段为 IPv6(+掩码)
    local nums = parse_dotted_bytes(addr)
    if not nums then return nil end
    if #nums == 4 or #nums == 8 then
        if nums[1] == 0 and nums[2] == 0 and nums[3] == 0 and nums[4] == 0 then return nil end
        return "ipv4"
    end
    if #nums == 16 or #nums == 32 then
        for i = 1, 16 do
            if nums[i] ~= 0 then return "ipv6" end
        end
        return nil
    end
    return nil
end

function M.cgcontrdp(text)
    local by_cid, order = {}, {}
    for line in (text or ""):gmatch("[^\r\n]+") do
        local body = line:match("^%s*%+CGCONTRDP:%s*(.+)$")
        if body then
            local v = M.csv(body)
            local cid = v and tonumber(v[1])
            local raw_apn = v and v[3] or ""
            local apn = M.strip_apn_oi(raw_apn)
            if cid and cid >= 0 and M.valid_apn(apn) then
                local entry = by_cid[cid]
                if not entry then
                    entry = {
                        cid = cid,
                        apn = apn,
                        raw_apn = raw_apn,
                        has_ipv4 = false,
                        has_ipv6 = false,
                    }
                    by_cid[cid] = entry
                    order[#order + 1] = entry
                end
                local fam = detect_cgcontrdp_family(v[4])
                if fam == "ipv4" then entry.has_ipv4 = true
                elseif fam == "ipv6" then entry.has_ipv6 = true end
            end
        end
    end

    local contexts = {}
    for _, entry in ipairs(order) do
        if entry.has_ipv4 and entry.has_ipv6 then
            entry.pdp_type = "ipv4v6"
        elseif entry.has_ipv4 then
            entry.pdp_type = "ip"
        elseif entry.has_ipv6 then
            entry.pdp_type = "ipv6"
        else
            entry.pdp_type = nil
        end
        contexts[#contexts + 1] = entry
    end

    local best = nil
    for _, entry in ipairs(contexts) do
        if M.is_internet_apn(entry.apn) then
            if not best then
                best = entry
            else
                local entry_cid1 = entry.cid == 1
                local best_cid1 = best.cid == 1
                if entry_cid1 and not best_cid1 then
                    best = entry
                elseif entry_cid1 == best_cid1 then
                    local entry_has_ip = entry.pdp_type ~= nil
                    local best_has_ip = best.pdp_type ~= nil
                    if entry_has_ip and not best_has_ip then
                        best = entry
                    elseif entry_has_ip == best_has_ip and entry.cid < best.cid then
                        best = entry
                    end
                end
            end
        end
    end

    if not best then return nil end
    return {
        cid = best.cid,
        apn = best.apn,
        raw_apn = best.raw_apn,
        has_ipv4 = best.has_ipv4,
        has_ipv6 = best.has_ipv6,
        pdp_type = best.pdp_type,
        contexts = contexts,
    }
end

function M.rewrite_cm_args(argv, detected)
    local out = {}
    for i = 1, #argv do out[i] = argv[i] end
    local meta = { changed = false, apn_source = "user", pdp_source = "user" }
    if type(detected) ~= "table" or not M.is_internet_apn(detected.apn) then
        return out, meta
    end

    local has_v4, has_v6, s_idx, apn_val = false, false, nil, nil
    local i = 1
    while i <= #out do
        local tok = out[i]
        if tok == "-4" then
            has_v4 = true
        elseif tok == "-6" then
            has_v6 = true
        elseif tok == "-s" then
            s_idx = i
            if i + 1 <= #out and out[i + 1]:sub(1, 1) ~= "-" then
                apn_val = out[i + 1]
            end
        end
        i = i + 1
    end

    local effective_apn = apn_val
    local is_auto_apn = (s_idx == nil) or (apn_val == nil) or (apn_val == "") or (apn_val:lower() == "auto")
    if is_auto_apn then
        if s_idx and apn_val ~= nil then
            out[s_idx + 1] = detected.apn
        elseif s_idx then
            table.insert(out, s_idx + 1, detected.apn)
        else
            out[#out + 1] = "-s"
            out[#out + 1] = detected.apn
        end
        effective_apn = detected.apn
        meta.changed = true
        meta.apn_source = "cgcontrdp"
        meta.resolved_apn = detected.apn
    end

    -- 仅在双栈默认模式且实际使用同一默认承载 APN 时，按核心网实际下发协议族对齐，避免与 CID 1 冲突
    if has_v4 and has_v6 and effective_apn and effective_apn:lower() == detected.apn:lower() then
        local drop_flag = nil
        if detected.pdp_type == "ip" then
            drop_flag = "-6"
        elseif detected.pdp_type == "ipv6" then
            drop_flag = "-4"
        end
        if drop_flag then
            local filtered = {}
            for _, tok in ipairs(out) do
                if tok ~= drop_flag then filtered[#filtered + 1] = tok end
            end
            out = filtered
            meta.changed = true
            meta.pdp_source = "cgcontrdp"
            meta.resolved_pdp = detected.pdp_type
        end
    end

    return out, meta
end

function M.csv(text)
    local values, part, quoted, escaped = {}, {}, false, false
    for i = 1, #text do
        local c = text:sub(i, i)
        if escaped then part[#part + 1] = c; escaped = false
        elseif c == "\\" and quoted then escaped = true
        elseif c == '"' then quoted = not quoted
        elseif c == ',' and not quoted then values[#values + 1] = trim(table.concat(part)); part = {}
        else part[#part + 1] = c end
    end
    if quoted then return nil end
    values[#values + 1] = trim(table.concat(part))
    return values
end

function M.cops(text)
    local line = (text or ""):match("%+COPS:%s*([^\r\n]+)")
    local v = line and M.csv(line)
    if not v then return {} end
    return { mode = tonumber(v[1]), format = tonumber(v[2]), operator = v[3],
             act = tonumber(v[4]), plmn = M.valid_plmn(v[3]) and v[3] or nil }
end

function M.at_matches(command, text)
    local prefix = ({
        ['AT+COPS?'] = '%+COPS:',
        ['AT+CEREG?'] = '%+CEREG:',
        ['AT+C5GREG?'] = '%+C5GREG:',
        ['AT+CPIN?'] = '%+CPIN:',
        ['AT+CFUN?'] = '%+CFUN:',
        ['AT^DEBUG?'] = 'RAT:',
        ['AT+DEBUG?'] = 'RAT:',
        ['AT+SLMODE?'] = '%+SLMODE:',
        ['AT^SLMODE?'] = '%+SLMODE:',
        ['AT^SYSCONFIG?'] = '%^SYSCONFIG:',
    })[trim(command):upper()]
    if not prefix then return true end
    for line in (text or ''):gmatch('[^\r\n]+') do
        if line:match('^%s*' .. prefix) then return true end
    end
    return false
end

function M.at_reply(command, reply)
    local function fail(label, code, kind) return '\r\nERROR: ' .. label .. '\r\n', code, kind end
    if type(reply) ~= 'table' then return fail('AT_TRANSPORT_UNAVAILABLE', 69, 'transport_error') end
    if reply.status == 'settings_pending' then return fail('AT_SETTINGS_PENDING', 75, 'busy') end
    if reply.status == 'timeout' then return fail('AT_TIMEOUT', 124, 'timeout') end
    if reply.status ~= 'success' then return fail('AT_TRANSPORT_ERROR', 69, 'transport_error') end
    if reply.command ~= command or type(reply.response) ~= 'string' or #reply.response > 32768 then
        return fail('AT_RESPONSE_INVALID', 65, 'protocol_error')
    end
    local ending = reply.end_flag_matched
    if ending == 'ERROR' or ending == '+CME ERROR:' or ending == '+CMS ERROR:' or ending == 'NO CARRIER' then
        return reply.response, 0, 'modem_error'
    end
    if ending ~= 'OK' or not M.at_matches(command, reply.response) then
        return fail('AT_RESPONSE_MISMATCH', 65, 'protocol_error')
    end
    return reply.response, 0, 'success'
end

function M.registration(text, family)
    local line
    if family then
        if family ~= 'CEREG' and family ~= 'C5GREG' then return nil end
        line = (text or ''):match('%+' .. family .. ':%s*([^\r\n]+)')
    else
        line = (text or ""):match("%+C5GREG:%s*([^\r\n]+)")
            or (text or ""):match("%+CEREG:%s*([^\r\n]+)")
            or (text or ""):match("%+CREG:%s*([^\r\n]+)")
    end
    local v = line and M.csv(line)
    if not v then return nil end
    -- 查询返回为 <n>,<stat>，主动上报 URC 可能仅含 <stat>
    local stat = tonumber(v[#v == 1 and 1 or 2])
    return stat and stat >= 0 and stat <= 10 and stat or nil
end

function M.registered(stat) return stat == 1 or stat == 5 end

function M.data_registration(act, eps, nr)
    if act == 11 or act == 12 then return nr end
    -- EN-DC (5G NSA) 依赖 EPS 注册，C5GREG 未注册不代表数据注册失败
    if act == 7 or act == 10 or act == 13 then return eps end
    if M.registered(eps) then return eps end
    if M.registered(nr) then return nr end
    return eps
end

function M.registration_text(stat, current)
    if not current then return '样本已过期，等待更新' end
    if stat == nil then return '本次未读到注册状态' end
    if stat == 1 then return '本地注册' end
    if stat == 5 then return '漫游注册' end
    if stat == 0 then return '未注册（模组报告）' end
    return '模组注册状态码：' .. tostring(stat)
end

function M.policy(allow_roaming, stat)
    if allow_roaming ~= false then return true, "allowed" end
    if stat == 1 then return true, "home" end
    if stat == 5 then return false, "roaming_blocked" end
    return false, "registration_pending"
end

function M.network_type(act, rat)
    rat = trim(rat):upper()
    if rat == "LTE+NR" or rat == "NR5G_NSA" then return "5G NSA" end
    if rat == "NR5G_SA" then return "5G SA" end
    if rat == "LTE" then return "4G LTE" end
    -- 仅凭 COPS AcT=13 只表示基站支持 EN-DC，不代表已激活 NR 辅载波
    if act == 13 then return "LTE/NR（NSA 可用）" end
    if act == 11 then return "5G SA" end
    if act == 12 then return "5G SA (NG-RAN)" end
    if act == 7 or act == 10 then return "4G LTE" end
    if act == 2 or act == 4 or act == 5 or act == 6 then return "3G" end
    if act == 0 or act == 1 or act == 3 then return "2G" end
    return "未知"
end

local function field(text, name)
    return (text or ""):match(name .. ":%s*([^%s,\r\n]+)")
end

local function number(text, name)
    local s = field(text, name)
    return s and tonumber(s:match("^([+-]?%d+%.?%d*)")) or nil
end

function M.cells(text)
    text = (text or ""):gsub("\r", "")
    local out = { rat = field(text, "RAT"), cells = {} }
    local mcc, mnc = text:match("mcc:%s*(%d+),%s*mnc:%s*(%d+)")
    if mcc and #mcc == 3 and mnc and (#mnc == 2 or #mnc == 3) then
        out.mcc = mcc
        out.mnc = mnc
        out.plmn = mcc .. mnc
    end
    local lte_cell_id = field(text, "lte_cell_id")
    local lte_tac = field(text, "lte_tac")
    local lte_tx_pwr = field(text, "lte_tx_pwr")
    if lte_tx_pwr == "NA" then lte_tx_pwr = nil end
    local nr_cell_id = field(text, "nr_cell_id")
    local nr_tac = field(text, "nr_tac")
    local nr_tx_pwr = field(text, "nr_tx_pwr")
    if nr_tx_pwr == "NA" then nr_tx_pwr = nil end

    -- 截取 NR 段之前的内容解析 LTE pcell / scell，避免跨段误匹配
    local nr_pos = text:find("nr_band:") or text:find("NR%s+SCC%d+") or (#text + 1)
    local lte_part = text:sub(1, nr_pos - 1)
    local starts = {}
    for p, role in lte_part:gmatch("()([ps]cell):") do starts[#starts + 1] = { p = p, role = role } end
    for i, start in ipairs(starts) do
        local block = lte_part:sub(start.p, starts[i + 1] and starts[i + 1].p - 1 or #lte_part)
        local band = number(block, "lte_band")
        if band then
            local is_pcell = start.role == "pcell"
            out.cells[#out.cells + 1] = {
                role = is_pcell and "LTE 主载波" or "LTE 辅载波",
                mcc = is_pcell and out.mcc or nil,
                mnc = is_pcell and out.mnc or nil,
                cell_id = is_pcell and lte_cell_id or nil,
                tac = is_pcell and lte_tac or nil,
                tx_power = is_pcell and lte_tx_pwr or nil,
                band = "B" .. band,
                bandwidth_mhz = number(block, "lte_band_width"),
                channel = number(block, "channel"),
                pci = number(block, "pci"),
                rsrp = number(block, "lte_rsrp"),
                rsrq = number(block, "rsrq"),
                rssi = number(block, "lte_rssi"),
                sinr = number(block, "lte_snr")
            }
        end
    end

    -- 解析 5G NR 主载波（截断到 NR SCC0 之前）
    local nr_part = text:sub(nr_pos)
    local scc_first = nr_part:find("NR%s+SCC%d+") or (#nr_part + 1)
    local nr_pcell = nr_part:sub(1, scc_first - 1)
    local nr = field(nr_pcell, "nr_band")
    if nr and nr:match("^[nN]?%d+$") then
        out.cells[#out.cells + 1] = {
            role = "5G NR",
            mcc = #out.cells == 0 and out.mcc or nil,
            mnc = #out.cells == 0 and out.mnc or nil,
            cell_id = nr_cell_id,
            tac = nr_tac,
            tx_power = nr_tx_pwr,
            band = "n" .. nr:gsub("^[nN]", ""),
            bandwidth_mhz = number(nr_pcell, "nr_band_width"),
            channel = number(nr_pcell, "nr_channel"),
            pci = number(nr_pcell, "nr_pci"),
            rsrp = number(nr_pcell, "nr_rsrp"),
            rsrq = number(nr_pcell, "nr_rsrq"),
            rssi = number(nr_pcell, "nr_rssi"),
            sinr = number(nr_pcell, "nr_snr")
        }
    end

    -- 解析 5G NR 辅载波（例如 NR SCC0，兼容固件拼写 bandwith / bandwidth）
    local scc_starts = {}
    for p, idx in nr_part:gmatch("()NR%s+SCC(%d+)") do scc_starts[#scc_starts + 1] = { p = p, idx = idx } end
    for i, start in ipairs(scc_starts) do
        local block = nr_part:sub(start.p, scc_starts[i + 1] and scc_starts[i + 1].p - 1 or #nr_part)
        local sband = field(block, "band") or field(block, "nr_band")
        if sband and sband:match("^[nN]?%d+$") then
            out.cells[#out.cells + 1] = {
                role = "5G NR 辅载波",
                band = "n" .. sband:gsub("^[nN]", ""),
                bandwidth_mhz = number(block, "bandwidth") or number(block, "bandwith") or number(block, "nr_band_width"),
                channel = number(block, "channel") or number(block, "nr_channel"),
                pci = number(block, "pci") or number(block, "nr_pci"),
                rsrp = number(block, "rsrp") or number(block, "nr_rsrp"),
                rsrq = number(block, "rsrq") or number(block, "nr_rsrq"),
                sinr = number(block, "snr") or number(block, "nr_snr")
            }
        end
    end

    return out
end

function M.operators(text)
    local tuples, start, depth, quoted, escaped = {}, nil, 0, false, false
    for i = 1, #(text or "") do
        local c = text:sub(i, i)
        if escaped then escaped = false
        elseif c == "\\" and quoted then escaped = true
        elseif c == '"' then quoted = not quoted
        elseif not quoted and c == '(' then
            if depth == 0 then start = i + 1 end
            depth = depth + 1
        elseif not quoted and c == ')' then
            depth = depth - 1
            if depth == 0 and start then tuples[#tuples + 1] = text:sub(start, i - 1) end
        end
    end
    local list, by_code, rank = {}, {}, { [0] = 0, [3] = 1, [1] = 2, [2] = 3 }
    for _, tuple in ipairs(tuples) do
        local v = M.csv(tuple)
        local stat = v and tonumber(v[1])
        if v and rank[stat] and M.valid_plmn(v[4]) then
            local row = by_code[v[4]]
            if not row then
                row = { plmn = v[4], name = v[2] ~= "" and v[2] or v[3], status = stat, technologies = {} }
                list[#list + 1] = row; by_code[row.plmn] = row
            elseif rank[stat] > rank[row.status] then row.status = stat end
            local act = tonumber(v[5])
            if act and act >= 0 and act <= 13 then row.technologies[tostring(act)] = true end
        end
    end
    table.sort(list, function(a, b)
        if rank[a.status] ~= rank[b.status] then return rank[a.status] > rank[b.status] end
        return a.plmn < b.plmn
    end)
    return list
end

function M.connection(input)
    if input.busy then return "selection", "选网处理中" end
    if not input.allowed then
        if input.up or input.manager then return "roaming_stopping", "正在停止不允许的数据连接" end
        if input.registration == 5 then return "roaming_blocked", "已禁止漫游数据" end
        return "registration_pending", "等待本地网络注册" end
    if not input.enabled then return "disabled", "数据拨号已关闭" end
    if input.manager_count and input.manager_count > 1 then return "recovering", "检测到重复拨号进程，正在恢复" end
    -- 兼容 quectel-CM-M -d 直配内核 IP/路由模式（netifd DHCP 状态可能为 false，但内核链路 LOWER_UP + IP + 路由 + CM 均就绪）
    if (input.up or input.link_up) and input.address and input.route and input.manager then return "connected", "数据连接已建立" end
    if input.pending or input.manager or input.dialer then return "connecting", "拨号中" end
    if M.registered(input.registration) then return "registered", "已注册，数据未连接" end
    return "unregistered", "尚未注册网络"
end

function M.at_error_detail(text)
    if type(text) ~= "string" then return nil end
    for line in text:gmatch("[^\r\n]+") do
        local s = trim(line)
        local cme = s:match("^(%+CM[ES] ERROR:.*)$")
        if cme then return cme end
        local local_err = s:match("^ERROR:%s*(.+)$")
        if local_err and #local_err > 0 then return local_err end
    end
    for line in text:gmatch("[^\r\n]+") do
        local s = trim(line)
        if s == "ERROR" or s == "NO CARRIER" then return s end
    end
    return nil
end

local function should_fallback_lte(response)
    local detail = M.at_error_detail(response)
    if not detail then return false end
    return detail:match("^%+CM[ES] ERROR:") ~= nil or detail == "ERROR"
end

-- 副作用由调用方注入，便于离线单测完整覆盖选网与回滚路径
function M.select(action, plmn, d)
    assert(action == "scan" or action == "auto" or (action == "manual" and M.valid_plmn(plmn)))
    local paused = false
    local detail, fallback_detail, rollback_detail
    local function reason()
        if not detail then return "" end
        local text = "（" .. detail
        if fallback_detail then text = text .. "，LTE 回退：" .. fallback_detail end
        return text .. "）"
    end
    local ok, result = pcall(function()
        d.pause(); paused = true
        local preparation_error = d.prepare()
        if preparation_error then
            detail = preparation_error
            error("SIM 或模组无线功能尚未就绪" .. reason())
        end
        if action == "scan" then
            local response = d.at("AT+COPS=?", 180)
            local operators = M.operators(response)
            if #operators == 0 or not response:match("[\r\n]OK") then
                detail = M.at_error_detail(response)
                error("扫描未返回有效运营商列表" .. reason())
            end
            d.save_scan(operators)
            return { message = "扫描完成，数据连接按原设置恢复", operators = operators }
        end
        local command = action == "manual" and ('AT+COPS=1,2,"' .. plmn .. '"') or "AT+COPS=0,0"
        local response = d.at(command, 90)
        local fallback_act = nil
        if not response:match("[\r\n]OK") then detail = M.at_error_detail(response) end
        if action == "manual" and detail and should_fallback_lte(response) then
            -- 目标 PLMN 同时广播 5G SA 与 LTE 且 SIM 不支持 5G SA 漫游时，
            -- 无 <AcT> 的手动选网会被 5G SA 秒拒，自动回退显式指定 LTE (AcT=7)
            response = d.at('AT+COPS=1,2,"' .. plmn .. '",7', 90)
            if response:match("[\r\n]OK") then
                fallback_act = 7
            else
                fallback_detail = M.at_error_detail(response) or "AT_RESPONSE_INVALID"
            end
        end
        if not response:match("[\r\n]OK") then
            error("模组拒绝选网或操作超时" .. reason())
        end
        if not d.wait_registered(action == "manual" and plmn or nil) then error("未能完成目标网络注册" .. reason()) end
        d.save_selection(action, plmn)
        if fallback_act then
            return {
                message = "网络注册成功（已回退 4G/LTE 接入），数据连接按当前拨号与漫游设置恢复",
                fallback_act = fallback_act,
                detail = detail,
            }
        end
        return { message = "网络注册成功，数据连接按当前拨号与漫游设置恢复" }
    end)
    local recovered = false
    if not ok and paused and action ~= "scan" then
        local rollback = pcall(function()
            d.save_selection("auto")
            local response = d.at("AT+COPS=0,0", 90)
            if not response:match("[\r\n]OK") then
                rollback_detail = M.at_error_detail(response) or "AT_RESPONSE_INVALID"
                return
            end
            recovered = d.wait_registered(nil)
            if not recovered then rollback_detail = "REGISTRATION_TIMEOUT" end
        end)
        recovered = rollback and recovered
    end
    local resumed, resume_error = pcall(d.resume)
    if not resumed then return false, { message = "注册任务结束，但恢复拨号失败", detail = tostring(resume_error) } end
    if not ok then
        return false, {
            message = tostring(result):gsub("^.-:%d+: ", ""),
            detail = detail,
            fallback_detail = fallback_detail,
            rollback_detail = rollback_detail,
            recovered = recovered,
            recovery = recovered and "已恢复自动选网" or (action == "scan" and "已恢复原拨号设置" or
                ("请点击恢复自动选网" .. (rollback_detail and ("（" .. rollback_detail .. "）") or ""))),
        }
    end
    return true, result
end

return M
