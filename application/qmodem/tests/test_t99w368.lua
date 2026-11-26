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

-- 6. 选网失败自动回滚 AT+COPS=0,0 校验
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
assert_eq(table.concat(log, "|"), 'pause|prepare|AT+COPS=1,2,"46000"|save:auto|AT+COPS=0,0|resume', "rollback sequence exact")

print(string.format("t99w368 unit tests passed (%d assertions)", passed))
