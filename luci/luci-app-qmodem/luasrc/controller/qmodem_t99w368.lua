module("luci.controller.qmodem_t99w368", package.seeall)
local http, json = require "luci.http", require "luci.jsonc"
local sys, util = require "luci.sys", require "luci.util"
local core = require "qmodem.t99w368"
local cli = "/usr/bin/lua /usr/share/qmodem/t99w368-network.lua "

function index()
    if not require("nixio.fs").access("/etc/config/qmodem") then return end
    entry({"admin", "modem", "qmodem", "network_registration"}, template("qmodem/network_registration"), "网络注册", 5).leaf = true
    entry({"admin", "modem", "qmodem", "registration_status"}, call("registration_status"), nil).leaf = true
    entry({"admin", "modem", "qmodem", "registration_action"}, post("registration_action"), nil).leaf = true
end

local function reply(value, code)
    if code then http.status(code) end
    http.prepare_content("application/json")
    http.header("Cache-Control", "no-store")
    http.write(json.stringify(value))
end

local function invoke(args)
    local quoted = {}; for _, value in ipairs(args) do quoted[#quoted + 1] = util.shellquote(value) end
    local value = json.parse(sys.exec(cli .. table.concat(quoted, " ")))
    return value or { ok = false, error = "后台未返回有效结果，请刷新或查看系统日志" }
end

function registration_status()
    if http.getenv("REQUEST_METHOD") ~= "GET" then return reply({ ok = false, error = "请使用 GET 查询" }, 405) end
    local id = http.formvalue("cfg")
    if not core.valid_id(id) then return reply({ ok = false, error = "无效模组标识" }, 400) end
    local value = invoke({ "status", id })
    reply(value, value.ok == false and 400 or nil)
end

function registration_action()
    local id, action = http.formvalue("cfg"), http.formvalue("action")
    if not core.valid_id(id) then return reply({ ok = false, error = "无效模组标识" }, 400) end
    local args
    if action == "policy" then
        local allow = http.formvalue("allow")
        if allow ~= "0" and allow ~= "1" then return reply({ ok = false, error = "无效漫游设置" }, 400) end
        args = { "policy", id, allow }
    elseif action == "scan" or action == "auto" then args = { "submit", id, action }
    elseif action == "manual" then
        local plmn = http.formvalue("plmn")
        if not core.valid_plmn(plmn) then return reply({ ok = false, error = "运营商代码必须为 5 或 6 位数字" }, 400) end
        args = { "submit", id, "manual", plmn }
    else return reply({ ok = false, error = "不支持的操作" }, 400) end
    local value = invoke(args)
    reply(value, value.ok == false and (value.busy and 409 or 400) or nil)
end
