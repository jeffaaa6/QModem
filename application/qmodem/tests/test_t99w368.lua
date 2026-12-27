#!/usr/bin/env lua
-- T99W368 纯函数核心库离线单元测试（覆盖解析、漫游门禁、5G NSA/NR SCC0、选网回滚）
local script_dir = arg[0]:match("^(.*)/[^/]+$") or "."
package.path = script_dir .. "/../files/usr/lib/lua/?.lua;" .. package.path
local M = require "qmodem.t99w368"

local passed = 0
local function assert_eq(actual, expected, label)
    if actual ~= expected then
        io.stderr:write(string.format("FAIL [%s]: expected=%s actual=%s\n", label, tostring(expected), tostring(actual)))
        os.exit(1)
    end
    passed = passed + 1
end

-- 1. ID / PLMN / PID 校验
assert_eq(M.valid_id("2_1_4"), true, "valid_id normal")
assert_eq(M.valid_id("../bad"), false, "valid_id traversal")
assert_eq(M.valid_plmn("46001"), true, "valid_plmn 5-digit")
assert_eq(M.valid_plmn("454003"), true, "valid_plmn 6-digit")
assert_eq(M.valid_plmn("4601"), false, "valid_plmn short")
assert_eq(M.pid(" 1234\n"), 1234, "pid valid")
assert_eq(M.pid("1"), nil, "pid init rejected")

-- 2. AT 回复头与终止符强校验
assert_eq(M.at_matches("AT^DEBUG?", "RAT:LTE+NR\r\nOK\r\n"), true, "at_matches AT^DEBUG?")
assert_eq(M.at_matches("AT+DEBUG?", "RAT:LTE\r\nOK\r\n"), true, "at_matches AT+DEBUG?")
assert_eq(M.at_matches("AT+SLMODE?", "+SLMODE:1,0\r\nOK\r\n"), true, "at_matches AT+SLMODE?")
assert_eq(M.at_matches("AT^SYSCONFIG?", "^SYSCONFIG: 2,0,1,2\r\nOK\r\n"), true, "at_matches AT^SYSCONFIG?")
assert_eq(M.at_matches("AT+COPS?", "OK\r\n"), false, "at_matches missing header")

local resp, code, kind = M.at_reply("AT+CPIN?", { status = "success", command = "AT+CPIN?", response = "+CPIN: READY\r\nOK\r\n", end_flag_matched = "OK" })
assert_eq(code, 0, "at_reply ok code")
assert_eq(kind, "success", "at_reply ok kind")

local _, code_t, kind_t = M.at_reply("AT+CPIN?", { status = "timeout" })
assert_eq(code_t, 124, "at_reply timeout code")
assert_eq(kind_t, "timeout", "at_reply timeout kind")
local busy, busy_code = M.at_reply("ATI", {status="settings_pending"})
assert_eq(busy_code, 75, "settings lease is temporary")
assert_eq(M.at_error_detail(busy), "AT_SETTINGS_PENDING", "settings lease diagnostic")

local _, code_e, kind_e = M.at_reply("AT!PCVOLT?", { status = "success", command = "AT!PCVOLT?", response = "\r\nERROR\r\n", end_flag_matched = "ERROR" })
assert_eq(code_e, 0, "at_reply modem_error code")
assert_eq(kind_e, "modem_error", "at_reply modem_error kind")

-- 3. 注册状态、漫游门禁、AcT=12/13 网络类型
assert_eq(M.registration("+CEREG: 0,5\r\nOK", "CEREG"), 5, "cereg roaming")
assert_eq(M.registration("+C5GREG: 0,1\r\nOK", "C5GREG"), 1, "c5greg home")
assert_eq(M.data_registration(13, 5, 0), 5, "nsa uses eps")
assert_eq(M.data_registration(12, 0, 1), 1, "ng-ran uses nr")
assert_eq(M.network_type(13, "LTE+NR"), "5G NSA", "rat LTE+NR")
assert_eq(M.network_type(12, ""), "5G SA (NG-RAN)", "act 12 label")

local ok_h, why_h = M.policy(false, 1)
assert_eq(ok_h, true, "policy home allowed")
assert_eq(why_h, "home", "policy home reason")
local ok_r, why_r = M.policy(false, 5)
assert_eq(ok_r, false, "policy roaming blocked")
assert_eq(why_r, "roaming_blocked", "policy roaming reason")
local ok_u, why_u = M.policy(false, nil)
assert_eq(ok_u, false, "policy unknown blocked")
assert_eq(why_u, "registration_pending", "policy unknown reason")

-- 4. 实机 5G NSA + LTE 4CA + NR SCC0 报文解析
local sample_nsa = [[
RAT:LTE+NR
mcc:454,mnc:03
lte_cell_id:154474497
pcell: lte_band:3 lte_band_width:10.0MHz
channel:1750 pci:487
lte_rsrp:-90.8dBm,rsrq:-11.2dB
lte_rssi:-61.0dBm,lte_snr:0.6dB
scell: lte_band:40 lte_band_width:20.0MHz
channel:39350 pci:219
lte_rsrp:-101.1dBm,rsrq:-14.1dB
lte_rssi:-77.2dBm,lte_snr:NA

nr_band:n78
nr_band_width:40.0MHz
nr_channel:638112
nr_pci:814
nr_rsrp:-77dBm rx_diversity: 15 (-88.7dBm,-79.9dBm,-76.7dBm,-84.2dBm)
nr_rsrq:-12dB
nr_snr:7.5dB
NR SCC0
band: 1
channel: 432030
bandwith: 10.0MHz
]]
local parsed = M.cells(sample_nsa)
assert_eq(parsed.rat, "LTE+NR", "parsed rat")
assert_eq(parsed.plmn, "45403", "parsed plmn")
assert_eq(#parsed.cells, 4, "parsed cell count (pcell+scell+nr+nr_scc0)")
assert_eq(parsed.cells[1].band, "B3", "lte pcell band")
assert_eq(parsed.cells[1].cell_id, "154474497", "lte pcell cell_id")
assert_eq(parsed.cells[1].mcc, "454", "lte pcell mcc")
assert_eq(parsed.cells[1].mnc, "03", "lte pcell mnc")
assert_eq(parsed.cells[1].rssi, -61.0, "lte pcell rssi")
assert_eq(parsed.cells[2].band, "B40", "lte scell band")

-- 5.5 quectel-CM-M -d 直配模式（netifd up=false 但 link_up=true）连接状态判定
local c_code, c_label = M.connection({
    busy = false, allowed = true, enabled = true, registration = 5,
    up = false, link_up = true, pending = false,
    address = true, route = true, manager = true, manager_count = 1, dialer = true
})
assert_eq(c_code, "connected", "direct-ip link_up connected code")
assert_eq(c_label, "数据连接已建立", "direct-ip link_up connected label")
assert_eq(parsed.cells[3].role, "5G NR", "nr pcell role")
assert_eq(parsed.cells[3].band, "n78", "nr pcell band")
assert_eq(parsed.cells[3].bandwidth_mhz, 40.0, "nr pcell bw")
assert_eq(parsed.cells[4].role, "5G NR 辅载波", "nr scc role")
assert_eq(parsed.cells[4].band, "n1", "nr scc band")
assert_eq(parsed.cells[4].bandwidth_mhz, 10.0, "nr scc bw typo compat")
assert_eq(parsed.cells[4].channel, 432030, "nr scc channel")

-- 5. 实机内地 4 家运营商 AT+COPS=? 报文解析
local sample_cops = '+COPS: (1,"CHN-UNICOM","UNICOM","46001",7),(1,"CHINA MOBILE","CMCC","46000",7),(1,"CHN-UNICOM","UNICOM","46001",12),(1,"CHN-CT","CT","46011",12),(2,"CHN-CT","CT","46011",7),(1,"CHINA BROADNET","CBN","46015",7),,(0,1,2,3,4),(0,1,2)\r\nOK\r\n'
local ops = M.operators(sample_cops)
assert_eq(#ops, 4, "operators deduped count")
assert_eq(ops[1].plmn, "46011", "current operator sorted first")
assert_eq(ops[1].status, 2, "current operator status")
assert_eq(ops[1].technologies["7"], true, "ct has lte")
assert_eq(ops[1].technologies["12"], true, "ct has 5g sa")

-- 6. 选网失败自动回滚 AT+COPS=0,0 与错误详情校验（含 LTE 回退均拒网）
local log = {}
local sel_ok, sel_res = M.select("manual", "46000", {
    pause = function() log[#log + 1] = "pause" end,
    prepare = function() log[#log + 1] = "prepare" end,
    at = function(cmd)
        log[#log + 1] = cmd
        if cmd:find("46000", 1, true) then return "\r\n+CME ERROR: no network service\r\n" end
        return "\r\nOK\r\n"
    end,
    wait_registered = function() return true end,
    save_scan = function() end,
    save_selection = function(mode) log[#log + 1] = "save:" .. mode end,
    resume = function() log[#log + 1] = "resume" end,
})
assert_eq(sel_ok, false, "manual rejected returns false")
assert_eq(sel_res.recovered, true, "manual rejected auto-recovers")
assert_eq(sel_res.detail, "+CME ERROR: no network service", "manual rejected captures cme error detail")
assert_eq(sel_res.message:find("+CME ERROR: no network service", 1, true) ~= nil, true, "manual rejected message includes detail")
assert_eq(table.concat(log, "|"), 'pause|prepare|AT+COPS=1,2,"46000"|AT+COPS=1,2,"46000",7|save:auto|AT+COPS=0,0|resume', "rollback sequence exact")

-- 6.1 手动选网撞 5G SA 秒拒时自动回退 LTE (AcT=7) 成功（复现 46011 实机场景）
local log_fb = {}
local fb_ok, fb_res = M.select("manual", "46011", {
    pause = function() log_fb[#log_fb + 1] = "pause" end,
    prepare = function() log_fb[#log_fb + 1] = "prepare" end,
    at = function(cmd)
        log_fb[#log_fb + 1] = cmd
        if cmd == 'AT+COPS=1,2,"46011"' then return "\r\n+CME ERROR: no network service\r\n" end
        if cmd == 'AT+COPS=1,2,"46011",7' then return "\r\nOK\r\n" end
        return "\r\nERROR\r\n"
    end,
    wait_registered = function(expected)
        log_fb[#log_fb + 1] = "wait:" .. tostring(expected)
        return expected == "46011"
    end,
    save_scan = function() end,
    save_selection = function(mode, plmn) log_fb[#log_fb + 1] = "save:" .. mode .. ":" .. tostring(plmn) end,
    resume = function() log_fb[#log_fb + 1] = "resume" end,
})
assert_eq(fb_ok, true, "manual lte fallback succeeds")
assert_eq(fb_res.fallback_act, 7, "manual lte fallback records act 7")
assert_eq(fb_res.detail, "+CME ERROR: no network service", "keep initial rejection after fallback success")
assert_eq(table.concat(log_fb, "|"), 'pause|prepare|AT+COPS=1,2,"46011"|AT+COPS=1,2,"46011",7|wait:46011|save:manual:46011|resume', "lte fallback sequence exact")

-- 6.2 首次手动选网即成功时不额外发 ,7
local log_direct = {}
local dir_ok, dir_res = M.select("manual", "45403", {
    pause = function() log_direct[#log_direct + 1] = "pause" end,
    prepare = function() log_direct[#log_direct + 1] = "prepare" end,
    at = function(cmd)
        log_direct[#log_direct + 1] = cmd
        return "\r\nOK\r\n"
    end,
    wait_registered = function() return true end,
    save_scan = function() end,
    save_selection = function(mode, plmn) log_direct[#log_direct + 1] = "save:" .. mode .. ":" .. tostring(plmn) end,
    resume = function() log_direct[#log_direct + 1] = "resume" end,
})
assert_eq(dir_ok, true, "manual direct succeeds")
assert_eq(dir_res.fallback_act, nil, "manual direct has no fallback_act")
assert_eq(table.concat(log_direct, "|"), 'pause|prepare|AT+COPS=1,2,"45403"|save:manual:45403|resume', "manual direct skips lte fallback")

-- 6.3 串口超时不盲目再耗 90 秒重试 ,7，直接回滚并记录 AT_TIMEOUT
local log_to = {}
local to_ok, to_res = M.select("manual", "45403", {
    pause = function() log_to[#log_to + 1] = "pause" end,
    prepare = function() log_to[#log_to + 1] = "prepare" end,
    at = function(cmd)
        log_to[#log_to + 1] = cmd
        if cmd:find("45403", 1, true) then return "\r\nERROR: AT_TIMEOUT\r\n" end
        return "\r\nOK\r\n"
    end,
    wait_registered = function() return true end,
    save_scan = function() end,
    save_selection = function(mode) log_to[#log_to + 1] = "save:" .. mode end,
    resume = function() log_to[#log_to + 1] = "resume" end,
})
assert_eq(to_ok, false, "manual timeout returns false")
assert_eq(to_res.detail, "AT_TIMEOUT", "manual timeout captures AT_TIMEOUT")
assert_eq(table.concat(log_to, "|"), 'pause|prepare|AT+COPS=1,2,"45403"|save:auto|AT+COPS=0,0|resume', "timeout skips lte fallback")

assert_eq(M.at_error_detail("AT+COPS=1,2,\"46011\"\r\n+CME ERROR: no network service\r\n"), "+CME ERROR: no network service", "at_error_detail cme")
assert_eq(M.at_error_detail("\r\nERROR: AT_TIMEOUT\r\n"), "AT_TIMEOUT", "at_error_detail local")
assert_eq(M.at_error_detail("\r\nERROR\r\n"), "ERROR", "at_error_detail plain")
assert_eq(M.at_error_detail("\r\nOK\r\n"), nil, "at_error_detail ok nil")

-- 7. AT+CGCONTRDP 自动 APN/PDP 解析与命令行参数改写校验
assert_eq(M.strip_apn_oi('"example.apn.mnc005.mcc525.gprs"'), "example.apn", "strip_apn_oi strips 3GPP OI")
assert_eq(M.strip_apn_oi("mobile.three.com.hk"), "mobile.three.com.hk", "strip_apn_oi preserves normal fqdn")
assert_eq(M.is_internet_apn("ims"), false, "is_internet_apn filters ims")
assert_eq(M.is_internet_apn("SOS"), false, "is_internet_apn filters sos")
assert_eq(M.is_internet_apn("auto"), false, "is_internet_apn filters auto")
assert_eq(M.is_internet_apn("cmnet"), true, "is_internet_apn accepts cmnet")

-- 7.1 纯 IPv4 默认承载 + IMS 承载混合（过滤 IMS，优先 CID 1）
local cg_v4 = table.concat({
    '+CGCONTRDP: 1,5,"net.mnc005.mcc525.gprs","10.42.13.234.255.255.255.252","10.42.13.233","8.8.8.8","1.1.1.1"',
    '+CGCONTRDP: 2,6,"ims","fe80::1","","",""',
    'OK'
}, "\r\n")
local det_v4 = M.cgcontrdp(cg_v4)
assert_eq(det_v4 ~= nil, true, "cgcontrdp v4 detected")
assert_eq(det_v4.cid, 1, "cgcontrdp v4 cid")
assert_eq(det_v4.apn, "net", "cgcontrdp v4 stripped apn")
assert_eq(det_v4.has_ipv4, true, "cgcontrdp v4 has_ipv4")
assert_eq(det_v4.has_ipv6, false, "cgcontrdp v4 has_ipv6")
assert_eq(det_v4.pdp_type, "ip", "cgcontrdp v4 pdp_type")

-- 7.2 双栈（两行同 CID，覆盖冒号 IPv6 与 3GPP 16段点分 IPv6）
local cg_dual = table.concat({
    '+CGCONTRDP: 1,5,"cmnet","10.10.0.2.255.255.255.0","10.10.0.1","223.5.5.5",""',
    '+CGCONTRDP: 1,5,"cmnet","2409:8900:1234::1","fe80::1","2409:8000::1",""',
    'OK'
}, "\r\n")
local det_dual = M.cgcontrdp(cg_dual)
assert_eq(det_dual.apn, "cmnet", "cgcontrdp dual apn")
assert_eq(det_dual.pdp_type, "ipv4v6", "cgcontrdp dual pdp_type")

local cg_v6_dotted = '+CGCONTRDP: 3,7,"v6only","36.9.137.0.0.1.0.2.0.0.0.0.0.0.0.1","0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0"\r\nOK\r\n'
local det_v6 = M.cgcontrdp(cg_v6_dotted)
assert_eq(det_v6.cid, 3, "cgcontrdp dotted v6 cid")
assert_eq(det_v6.apn, "v6only", "cgcontrdp dotted v6 apn")
assert_eq(det_v6.pdp_type, "ipv6", "cgcontrdp dotted v6 pdp_type")

assert_eq(M.cgcontrdp("\r\nOK\r\n"), nil, "cgcontrdp empty returns nil")
assert_eq(M.cgcontrdp('+CGCONTRDP: 2,6,"ims","fe80::1"\r\nOK\r\n'), nil, "cgcontrdp only ims returns nil")

-- 7.3 参数改写：自动 APN + 双栈 -> 纯 IPv4 对齐
local rw1, meta1 = M.rewrite_cm_args({ "quectel-CM-M", "-4", "-6", "-s", "auto", "-i", "wwan0", "-d", "-M", "10" }, det_v4)
assert_eq(table.concat(rw1, " "), "quectel-CM-M -4 -s net -i wwan0 -d -M 10", "rewrite auto+dual to detected v4")
assert_eq(meta1.apn_source, "cgcontrdp", "rewrite meta1 apn_source")
assert_eq(meta1.pdp_source, "cgcontrdp", "rewrite meta1 pdp_source")

-- 7.4 参数改写：自动 APN + 双栈默认承载 -> 替换 APN 且保持双栈
local rw2, meta2 = M.rewrite_cm_args({ "quectel-CM-M", "-4", "-6", "-s", "auto", "-i", "wwan0" }, det_dual)
assert_eq(table.concat(rw2, " "), "quectel-CM-M -4 -6 -s cmnet -i wwan0", "rewrite auto+dual keeps dual")
assert_eq(meta2.pdp_source, "user", "rewrite meta2 keeps dual")

-- 7.5 参数改写：用户手动填自定义 APN -> 100% 尊重用户参数，不改 APN 也不降单栈
local rw3, meta3 = M.rewrite_cm_args({ "quectel-CM-M", "-4", "-6", "-s", "custom.priv", "-i", "wwan0" }, det_v4)
assert_eq(table.concat(rw3, " "), "quectel-CM-M -4 -6 -s custom.priv -i wwan0", "rewrite respects user custom apn")
assert_eq(meta3.changed, false, "rewrite meta3 unchanged")

-- 7.6 参数改写：未传 -s 且单栈 -4 -> 仅追加检测 APN
local rw4, meta4 = M.rewrite_cm_args({ "quectel-CM-M", "-4", "-i", "wwan0" }, det_v4)
assert_eq(table.concat(rw4, " "), "quectel-CM-M -4 -i wwan0 -s net", "rewrite appends missing -s")
assert_eq(meta4.apn_source, "cgcontrdp", "rewrite meta4 apn_source")

print(string.format("t99w368 unit tests passed (%d assertions)", passed))
