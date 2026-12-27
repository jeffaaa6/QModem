#!/usr/bin/lua
-- T99W368 漫游门禁、运营商扫描/手动选网与真实连接状态后台引擎
local nx, fs = require "nixio", require "nixio.fs"
local json, uci = require "luci.jsonc", require "luci.model.uci"
local quote = require("luci.util").shellquote
local core = require "qmodem.t99w368"
local ROOT, SELF = "/var/run/qmodem/t99w368", "/usr/share/qmodem/t99w368-network.lua"
local sequence = 0
fs.mkdir("/var/run/qmodem"); fs.mkdir(ROOT); fs.chmod(ROOT, "700")

local function path(cfg, name) return ROOT .. "/" .. cfg.id .. "/" .. name end
local function read_json(file)
    local data = fs.readfile(file)
    if not data then return nil end
    return json.parse(data)
end
local function write_json(file, data)
    sequence = sequence + 1
    local tmp = file .. "." .. nx.getpid() .. "." .. sequence
    assert(fs.writefile(tmp, json.stringify(data)))
    fs.chmod(tmp, "600"); assert(fs.rename(tmp, file))
end

local function process_table()
    local out = {}
    for name in fs.dir("/proc") do
        if name:match("^%d+$") then
            local stat = fs.readfile("/proc/" .. name .. "/stat") or ""
            local fields = {}; for value in (stat:match("^%d+ %(.+%) (.*)") or ""):gmatch("%S+") do fields[#fields + 1] = value end
            out[tonumber(name)] = { parent = tonumber(fields[2]), state = fields[1], start = fields[20],
                cmd = fs.readfile("/proc/" .. name .. "/cmdline") or "" }
        end
    end
    return out
end

local function kill_tree(pid)
    local tree, selected = process_table(), { [pid] = true }
    for _ = 1, 8 do
        for child, info in pairs(tree) do if selected[info.parent] then selected[child] = true end end
    end
    local function remaining(signal)
        local current, count = process_table(), 0
        for child in pairs(selected) do
            local info = current[child]
            if child ~= nx.getpid() and info and tree[child] and info.state ~= "Z" and info.start == tree[child].start then
                count = count + 1; if signal then nx.kill(child, signal) end
            end
        end
        return count
    end
    remaining(15)
    local deadline = os.time() + 2
    while remaining() > 0 and os.time() < deadline do nx.nanosleep(0, 100000000) end
    remaining(9)
end

local function run(argv, timeout)
    sequence = sequence + 1
    local file = ROOT .. "/exec-" .. nx.getpid() .. "-" .. sequence
    local args = {}; for _, value in ipairs(argv) do args[#args + 1] = quote(tostring(value)) end
    io.stdout:flush(); io.stderr:flush()
    local pid = nx.fork()
    if pid == 0 then
        local output, null = nx.open(file, "w", "600"), nx.open("/dev/null", "r")
        nx.dup(output, nx.stdout); nx.dup(output, nx.stderr); nx.dup(null, nx.stdin)
        output:close(); null:close()
        nx.exec("/bin/sh", "-c", "exec " .. table.concat(args, " ")); os.exit(127)
    end
    assert(pid and pid > 0, "无法启动子进程")
    local deadline, code = os.time() + (timeout or 10), 124
    while true do
        local waited, why, status = nx.waitpid(pid, "nohang")
        if waited == pid then code = why == "exited" and status or 128; break end
        if os.time() >= deadline then kill_tree(pid); nx.waitpid(pid); break end
        nx.nanosleep(0, 100000000)
    end
    local output = fs.readfile(file) or ""; fs.unlink(file)
    return output, code
end

local function configuration(id)
    assert(core.valid_id(id), "无效模组标识")
    local cursor = uci.cursor(); local c = cursor:get_all("qmodem", id)
    assert(c and c[".type"] == "modem-device" and c.name == "t99w368", "本页仅支持已识别的 T99W368")
    -- An enabled UCI section can be left over from the previous boot.
    if fs.stat("/var/run/qmodem/boot-scan/" .. id) then c.state = "disabled" end
    local alias = c.alias or id
    assert(alias:match("^[%w_%-]+$"), "无效网络接口名称")
    local port = c.override_at_port or c.at_port
    assert(type(port) == "string" and port:match("^/dev/[%w_.%-]+$"), "AT 串口未就绪")
    local canonical = fs.realpath(port) or port
    assert(canonical:match("^/dev/ttyUSB%d+$"), "AT 串口类型不匹配")
    fs.mkdir(ROOT .. "/" .. id); fs.chmod(ROOT .. "/" .. id, "700")
    return {
        id = id, raw = c, alias = alias, port = port, canonical = canonical,
        nic = c.network or "wwan0", allow = c.allow_roaming ~= "0",
        enabled = cursor:get("qmodem", "main", "enable_dial") ~= "0" and c.enable_dial == "1" and c.state ~= "disabled",
        mode = c.operator_mode == "manual" and "manual" or "auto", plmn = c.operator_plmn
    }
end

local function port_lock_path(canonical)
    -- 与 modem_util.sh 的 per-port flock 保持完全同一路径，彻底杜绝并发抢读
    local key = canonical:gsub("[^A-Za-z0-9_]", "_")
    return "/var/lock/qmodem-at-" .. key .. ".lock"
end

local AT_OVERHEAD = 12
local REGISTER_WAIT = 45
local function at(cfg, command, timeout)
    fs.mkdir("/var/lock")
    local lock = port_lock_path(cfg.canonical)
    local deadline, response, code, attempts = os.time() + 3, nil, nil, 0
    repeat
        attempts = attempts + 1
        response, code = run({ "flock", lock, "/usr/bin/lua", "/usr/share/qmodem/t99w368-at.lua", cfg.canonical,
            command, tostring(timeout or 3) }, (timeout or 3) + AT_OVERHEAD)
        if code == 0 and (core.at_matches(command, response) or core.at_error_detail(response)) then
            return response
        end
        nx.nanosleep(0, 200000000)
    until command:sub(-1) ~= '?' or attempts >= 3 or os.time() >= deadline
    -- Only forward the helper's typed diagnostic. Never expose process stderr.
    if code == 124 then return "ERROR: AT_TIMEOUT" end
    local diagnostic = response:match("^%s*ERROR:%s*(AT_[A-Z_]+)%s*$")
    if code ~= 0 and diagnostic then return "ERROR: " .. diagnostic end
    return "ERROR: AT_RESPONSE_MISMATCH"
end

local function busy(cfg) return fs.stat(path(cfg, "operation.lock"), "type") == "dir" end
local function fresh(sample, limit)
    return sample.timestamp and os.time() >= sample.timestamp and os.time() - sample.timestamp <= limit
end

local function integrated()
    local dial = fs.readfile("/usr/share/qmodem/modem_dial.sh") or ""
    local util = fs.readfile("/usr/share/qmodem/modem_util.sh") or ""
    return dial:find("t99w368-network.lua gate", 1, true) ~= nil
        and util:find("qmodem_t99_port", 1, true) ~= nil
        and fs.access("/usr/share/qmodem/t99w368-cm.sh")
        and fs.access("/usr/share/qmodem/t99w368-at.lua")
end

local function radio(cfg, force)
    -- status/info may be polled while modem_scand still owns discovery.
    if cfg.raw.state == "disabled" then return {} end
    local old = read_json(path(cfg, "radio.json")) or {}
    if busy(cfg) or not fs.access(cfg.port) or (not force and fresh(old, 9)) then return old end
    local lock = nx.open(path(cfg, "radio.lock"), "w", "600")
    if not lock or not lock:lock("tlock") then if lock then lock:close() end; return old end
    local ok, result = pcall(function()
        local cops = core.cops(at(cfg, "AT+COPS?"))
        local eps = core.registration(at(cfg, "AT+CEREG?"), 'CEREG')
        local nr
        if cops.act == 11 or cops.act == 12 or not core.registered(eps) then
            nr = core.registration(at(cfg, "AT+C5GREG?"), 'C5GREG')
        end
        local registration = core.data_registration(cops.act, eps, nr)
        local parsed = core.cells(at(cfg, "AT^debug?"))
        local sample = {
            timestamp = os.time(), cops = cops, registration = registration,
            eps_registration = eps, nr_registration = nr,
            plmn = cops.plmn or parsed.plmn, rat = parsed.rat, cells = parsed.cells,
            network_type = core.network_type(cops.act, parsed.rat)
        }
        -- 查询异常时保留上次有效样本，避免误报未注册触发错误断流
        if not cops.mode and not registration then return old end
        write_json(path(cfg, "radio.json"), sample); return sample
    end)
    lock:lock("ulock"); lock:close()
    return ok and result or old
end

local function cm_processes(cfg)
    local pids = {}
    for pid, info in pairs(process_table()) do
        local args = {}; for arg in info.cmd:gmatch("[^%z]+") do args[#args + 1] = arg end
        local name = args[1] and args[1]:match("([^/]+)$")
        if name == "quectel-CM-M" or name == "quectel-CM" then
            for i = 2, #args - 1 do
                if args[i] == "-i" and args[i + 1] == cfg.nic then pids[#pids + 1] = pid; break end
            end
        end
    end
    return pids
end

local function stop_locked(cfg)
    local pids, processes, published_owned = cm_processes(cfg), process_table(), false
    local published = core.pid(fs.readfile(path(cfg, "cm.pid")))
    if published and processes[published] then
        local parent = processes[published].parent
        for _ = 1, 8 do
            local info = processes[parent]
            if not info then break end
            if info.cmd:find("/usr/share/qmodem/t99w368-cm.sh", 1, true) and info.cmd:find("\0" .. cfg.id .. "\0", 1, true) then
                local exists = false; for _, candidate in ipairs(pids) do if candidate == published then exists = true end end
                if not exists then pids[#pids + 1] = published end
                published_owned = true; break
            end
            parent = info.parent
        end
    end
    for _, pid in ipairs(pids) do nx.kill(pid, 2) end
    local function pending_start()
        local current = published_owned and process_table()[published]
        return current and current.state ~= "Z" and current.start == processes[published].start
    end
    local deadline = os.time() + 5
    while (#cm_processes(cfg) > 0 or pending_start()) and os.time() < deadline do nx.nanosleep(0, 200000000) end
    for _, pid in ipairs(cm_processes(cfg)) do nx.kill(pid, 15) end
    if published_owned then
        local current = process_table()[published]
        if current and current.start == processes[published].start then nx.kill(published, 15) end
    end
    deadline = os.time() + 2
    while (#cm_processes(cfg) > 0 or pending_start()) and os.time() < deadline do nx.nanosleep(0, 100000000) end
    for _, pid in ipairs(cm_processes(cfg)) do nx.kill(pid, 9) end
    if pending_start() then nx.kill(published, 9) end
    run({ "ubus", "call", "network.interface." .. cfg.alias, "down" }, 5)
    run({ "ubus", "call", "network.interface." .. cfg.alias .. "v6", "down" }, 5)
end

local function stop_data(cfg)
    local _, code = run({ "flock", "/var/lock/qmodem-t99-handoff-" .. cfg.id,
        "/usr/bin/lua", SELF, "stop-locked", cfg.id }, 20)
    assert(code == 0, "暂停数据连接失败，请恢复自动选网后重试")
end

local function interface(cfg)
    local data = run({ "ubus", "call", "network.interface." .. cfg.alias, "status" }, 5)
    return json.parse(data) or {}
end

local function state(cfg, force)
    local r, net = radio(cfg, force), interface(cfg)
    local addresses = {}
    local kernel = run({ "ip", "addr", "show", "dev", cfg.nic }, 5)
    local link_up = kernel:find("LOWER_UP", 1, true) ~= nil
    for address in kernel:gmatch("%sinet%s+([%d%.]+)/") do
        if address ~= "0.0.0.0" then addresses[#addresses + 1] = address end
    end
    for line in kernel:gmatch("[^\r\n]+") do
        local address = line:match("inet6%s+([%x:]+)/")
        if address and line:find("scope global", 1, true) then addresses[#addresses + 1] = address end
    end
    local route = run({ "ip", "-4", "route", "show", "default", "dev", cfg.nic }, 5)
    local main_route = run({ "ip", "-4", "route", "get", "1.1.1.1" }, 5)
    local services = json.parse(run({ "ubus", "call", "service", "list", '{"name":"qmodem_network"}' }, 5)) or {}
    local instance = ((services.qmodem_network or {}).instances or {})["modem_" .. cfg.id] or {}
    local cm = cm_processes(cfg)
    local registration = fresh(r, 30) and r.registration or nil
    local allowed, reason = core.policy(cfg.allow, registration)
    local code, label = core.connection({
        busy = busy(cfg), allowed = allowed, enabled = cfg.enabled,
        registration = registration, up = net.up == true, link_up = link_up, pending = net.pending == true,
        address = #addresses > 0, route = route:match("default") ~= nil,
        manager = #cm == 1, manager_count = #cm, dialer = instance.running == true
    })
    local scan = read_json(path(cfg, "scan.json")) or {}
    local job = read_json(path(cfg, "job.json"))
    if job then job.elapsed = math.max(0, (job.finished or os.time()) - (job.started or os.time())) end
    return {
        id = cfg.id, name = "T99W368", alias = cfg.alias, nic = cfg.nic, allow_roaming = cfg.allow,
        integration_ready = integrated(),
        enabled = cfg.enabled, operator_mode = cfg.mode, operator_plmn = cfg.plmn,
        radio = r, radio_age = r.timestamp and os.time() - r.timestamp or nil, radio_fresh = fresh(r, 30) and true or false,
        registration_text = core.registration_text(registration, fresh(r, 30)),
        connection = {
            code = code, label = label, up = net.up == true or link_up, netifd_up = net.up == true, link_up = link_up, pending = net.pending == true,
            addresses = addresses, manager_running = #cm > 0, manager_count = #cm, dialer_running = instance.running == true,
            has_default_route = route:match("default") ~= nil, default_exit = main_route:match(" dev ([^ ]+)"),
            uptime = net.uptime
        },
        policy_reason = reason, job = job,
        operators = scan.operators or {}, scan_timestamp = scan.timestamp, scan_valid = fresh(scan, 1800) and true or false
    }
end

local function selection_ready(cfg)
    return cfg.mode ~= "manual" or (core.valid_plmn(cfg.plmn) and fs.readfile(path(cfg, "selected")) == cfg.plmn)
end

local function gate(cfg)
    if not cfg.enabled or busy(cfg) or not selection_ready(cfg) then return false end
    if cfg.allow then return true end
    local r = radio(cfg, false)
    return core.policy(false, fresh(r, 30) and r.registration or nil)
end

local function resolve_dial(cfg)
    if not fs.access(cfg.port) then return nil end
    local detected = nil
    for attempt = 1, 2 do
        local response = at(cfg, "AT+CGCONTRDP", 3)
        detected = core.cgcontrdp(response)
        if detected then break end
        if attempt < 2 then nx.nanosleep(1) end
    end
    local summary = {
        timestamp = os.time(),
        detected = detected ~= nil,
        cid = detected and detected.cid or nil,
        pdp_type = detected and detected.pdp_type or nil,
        source = detected and "cgcontrdp" or "none"
    }
    pcall(write_json, path(cfg, "dial-auto.json"), summary)
    return detected
end

local function save_selection(cfg, mode, plmn)
    local cursor = uci.cursor()
    cursor:set("qmodem", cfg.id, "operator_mode", mode)
    if mode == "manual" then cursor:set("qmodem", cfg.id, "operator_plmn", plmn)
    else cursor:delete("qmodem", cfg.id, "operator_plmn") end
    cursor:commit("qmodem")
    fs.writefile(path(cfg, "selected"), mode == "manual" and plmn or "auto")
    fs.chmod(path(cfg, "selected"), "600")
end

local function wait_registered(cfg, plmn)
    local deadline = os.time() + REGISTER_WAIT
    repeat
        local cops = core.cops(at(cfg, "AT+COPS?"))
        local family = (cops.act == 11 or cops.act == 12) and 'C5GREG' or 'CEREG'
        local reg = core.registration(at(cfg, 'AT+' .. family .. '?'), family)
        if core.registered(reg) and (not plmn or cops.plmn == plmn) then return true end
        nx.nanosleep(1)
    until os.time() >= deadline
    return false
end

local function worker(cfg, action, plmn, id)
    local job = read_json(path(cfg, "job.json"))
    if not job or job.id ~= id or job.phase ~= "queued" or not busy(cfg) then return end
    local function require_current()
        local current = read_json(path(cfg, "job.json"))
        assert(current and current.id == id and current.phase == "running" and
            current.pid == nx.getpid() and busy(cfg), "选网任务已失效")
    end
    job.pid = nx.getpid(); job.phase = "running"; job.message = action == "scan" and "正在扫描运营商，请稍候" or "正在注册网络，请稍候"
    write_json(path(cfg, "job.json"), job)
    local ok, result = core.select(action, plmn, {
        pause = function() require_current(); stop_data(cfg) end,
        prepare = function()
            local pin = at(cfg, "AT+CPIN?")
            if not pin:match("%+CPIN:%s*READY") then return core.at_error_detail(pin) or "SIM_NOT_READY" end
            local cfun = at(cfg, "AT+CFUN?")
            if not cfun:match("%+CFUN:%s*1[%s\r\n]") then
                local enabled = at(cfg, "AT+CFUN=1", 10)
                if not enabled:match("[\r\n]OK") then return core.at_error_detail(enabled) or "CFUN_NOT_READY" end
            end
        end,
        at = function(command, timeout)
            require_current()
            -- Reserve a complete COPS + registration phase on progress only.
            -- The last COPS?/CEREG? pair can finish after the registration deadline.
            local query_tail = 2 * (3 + 3 + AT_OVERHEAD + 2)
            local deadline = os.time() + timeout + AT_OVERHEAD + REGISTER_WAIT + query_tail + 15
            if deadline > job.deadline then
                job.deadline = deadline
                write_json(path(cfg, "job.json"), job)
            end
            return at(cfg, command, timeout)
        end,
        wait_registered = function(expected) return wait_registered(cfg, expected) end,
        save_scan = function(operators)
            require_current()
            write_json(path(cfg, "scan.json"), { timestamp = os.time(), operators = operators })
        end,
        save_selection = function(mode, selected) require_current(); save_selection(cfg, mode, selected) end,
        resume = function() end -- 拨号守护在选网锁释放后自动按门禁状态恢复连接
    })
    job.phase = ok and "completed" or "failed"; job.finished = os.time(); job.result = result
    job.message = result.message; job.pid = nil
    local current = read_json(path(cfg, "job.json")) or {}
    if current.id ~= id or current.pid ~= nx.getpid() or current.phase ~= "running" then return end
    write_json(path(cfg, "job.json"), job)
    fs.unlink(path(cfg, "operation.lock/owner")); fs.rmdir(path(cfg, "operation.lock")); fs.unlink(path(cfg, "radio.json"))
end

local function detached(argv)
    io.stdout:flush(); io.stderr:flush()
    local pid = nx.fork()
    if pid == 0 then
        nx.setsid()
        local null = nx.open("/dev/null", "w+")
        nx.dup(null, nx.stdin); nx.dup(null, nx.stdout); nx.dup(null, nx.stderr); null:close()
        nx.exec("/usr/bin/lua", SELF, unpack(argv)); os.exit(127)
    end
    return pid
end

local function submit(cfg, action, plmn, internal, reuse_lock)
    if cfg.raw.state == "disabled" then return { ok = false, error = "模组尚未识别，请等待设备就绪" } end
    assert(integrated(), "配套拨号补丁未就绪，请先完成安装")
    assert(fs.access(cfg.port), "AT 串口未就绪，请检查模组")
    assert(action == "scan" or action == "auto" or action == "manual", "无效操作")
    if action == "manual" then
        assert(core.valid_plmn(plmn), "运营商代码必须为 5 或 6 位数字")
        if not internal then
            local scan, available = read_json(path(cfg, "scan.json")) or {}, false
            assert(scan.timestamp and os.time() - scan.timestamp <= 1800, "请先扫描运营商")
            for _, row in ipairs(scan.operators or {}) do
                if row.plmn == plmn and (row.status == 1 or row.status == 2) then available = true end
            end
            assert(available, "只能选择扫描结果中当前或可用的运营商")
        end
    end
    if not reuse_lock and not fs.mkdir(path(cfg, "operation.lock")) then return { ok = false, error = "已有选网任务正在运行", busy = true } end
    fs.chmod(path(cfg, "operation.lock"), "700")
    local id = tostring(os.time()) .. "-" .. nx.getpid()
    local job = { id = id, action = action, plmn = plmn, phase = "queued", started = os.time(), deadline = os.time() + 300,
        message = "任务已提交" }
    write_json(path(cfg, "job.json"), job)
    local pid = detached({ "worker", cfg.id, action, plmn or "", id })
    if not pid or pid <= 0 then
        if not reuse_lock then fs.rmdir(path(cfg, "operation.lock")) end
        job.phase = "failed"; job.message = "无法启动选网任务"
        write_json(path(cfg, "job.json"), job); return { ok = false, error = job.message }
    end
    -- The worker publishes its PID atomically with the running job, before any AT I/O.
    return { ok = true, job = job }
end

local function check(cfg)
    if not integrated() then return end
    local cursor, changed = uci.cursor(), false
    if cfg.raw.use_ubus ~= '1' then
        cursor:set('qmodem', cfg.id, 'use_ubus', '1'); cursor:commit('qmodem')
    end
    for _, name in ipairs({ cfg.alias, cfg.alias .. "v6" }) do
        if cursor:get("network", name) == "interface" and
            (cursor:get("network", name, "modem_config") == cfg.id or cursor:get("network", name, "device") == cfg.nic or
             cursor:get("network", name, "ifname") == cfg.nic) and cursor:get("network", name, "auto") ~= "0" then
            cursor:set("network", name, "auto", "0"); changed = true
        end
    end
    if changed then cursor:commit("network") end
    if #cm_processes(cfg) > 1 then stop_data(cfg); return end
    -- ttyUSB can appear before ATI succeeds. Allow data cleanup, but leave the
    -- port to modem_scand, including when a stale job would trigger recovery.
    if cfg.raw.state == "disabled" or not fs.access(cfg.port) then
        local net = interface(cfg)
        if (not cfg.allow or not cfg.enabled) and (#cm_processes(cfg) > 0 or net.up or net.pending) then stop_data(cfg) end
        return
    end
    if busy(cfg) then
        local job = read_json(path(cfg, "job.json")) or {}
        local pid = core.pid(tostring(job.pid)) or core.pid(fs.readfile(path(cfg, "operation.lock/owner")))
        local command = pid and fs.readfile("/proc/" .. pid .. "/cmdline") or ""
        local alive = job.id and command:find("\0" .. SELF .. "\0worker\0" .. cfg.id .. "\0", 1, true)
            and command:find("\0" .. job.id .. "\0", 1, true)
        if (job.deadline and os.time() > job.deadline) or (not alive and os.time() - (job.started or 0) > 10) then
            local current = read_json(path(cfg, "job.json")) or {}
            if not busy(cfg) or current.id ~= job.id or current.pid ~= job.pid or current.deadline ~= job.deadline then return end
            if alive then kill_tree(pid) end
            job.phase = "failed"; job.message = "任务中断或超时，正在恢复自动选网"; job.finished = os.time()
            write_json(path(cfg, "job.json"), job)
            submit(cfg, "auto", nil, true, true)
        end
        return
    end
    local r = radio(cfg, false)
    if cfg.mode == "manual" and core.valid_plmn(cfg.plmn) and (not selection_ready(cfg) or (r.cops and r.cops.mode == 0)) then
        submit(cfg, "manual", cfg.plmn, true); return
    end
    if cfg.mode == "auto" and cfg.enabled and r.cops and r.cops.mode and r.cops.mode ~= 0 then
        submit(cfg, "auto", nil, true); return
    end
    local allowed = core.policy(cfg.allow, fresh(r, 30) and r.registration or nil)
    local net = interface(cfg)
    if (not allowed or not cfg.enabled) and (#cm_processes(cfg) > 0 or net.up or net.pending) then stop_data(cfg) end
end

local function rows(s, group)
    local out = {}
    local function add(key, value, label, class, unit)
        if value == nil or value == "" then return end
        local row = { key = key, value = tostring(value) .. (unit and (" " .. unit) or ""), full_name = label,
            class = class, class_origin = class, type = "plain_text" }
        out[#out + 1] = row
    end
    local function format_num(v)
        local n = tonumber(v)
        if not n then return tostring(v) end
        local formatted = string.format("%.1f", n):gsub("%.0$", "")
        if formatted == "-0" then formatted = "0" end
        return formatted
    end
    local function add_bar(key, value, label, min_v, max_v, unit, class)
        if value == nil or value == "" then return end
        local row = {
            key = key, value = format_num(value), full_name = label,
            min_value = format_num(min_v), max_value = format_num(max_v), unit = unit,
            class = class, class_origin = class, type = "progress_bar"
        }
        out[#out + 1] = row
    end
    if group == "connection" then
        add("connect_status", s.connection.code == "connected" and "Yes" or "No", "Connect Status", "Base Information")
        add("data_state", s.connection.label, "数据状态", "Base Information")
        add("data_addresses", table.concat(s.connection.addresses, ", "), "蜂窝地址", "Base Information")
        add("default_exit", s.connection.default_exit, "当前默认出口", "Base Information")
    elseif group == "network" then
        add("Network Type", s.radio_fresh and s.radio.network_type or "未知（等待更新）", "Network Type", "Network Information")
        add("registration", s.registration_text, "注册状态", "Network Information")
        add("operator_code", s.radio.plmn, "运营商代码", "Network Information")
        add("roaming_policy", s.allow_roaming and "允许" or "禁止", "数据漫游", "Network Information")
    elseif group == "cells" then
        if not s.radio_fresh then
            add("cell_sample", "样本已过期，等待模组响应", "小区状态", "Cell Information")
            return { modem_info = out }
        end
        local lte_scell_idx, nr_scell_idx = 0, 0
        for i, cell in ipairs(s.radio.cells or {}) do
            local class = cell.role
            if cell.role == "LTE 辅载波" then
                lte_scell_idx = lte_scell_idx + 1
                class = cell.role .. " " .. lte_scell_idx
            elseif cell.role == "5G NR 辅载波" then
                nr_scell_idx = nr_scell_idx + 1
                class = cell.role .. " " .. nr_scell_idx
            end
            local prefix = "t99_cell_" .. i .. "_"
            add(prefix .. "mcc", cell.mcc, "MCC", class)
            add(prefix .. "mnc", cell.mnc, "MNC", class)
            add(prefix .. "cell_id", cell.cell_id, "小区 ID (Cell ID)", class)
            add(prefix .. "tac", cell.tac, "跟踪区码 (TAC)", class)
            add(prefix .. "band", cell.band, "频段", class)
            add(prefix .. "bandwidth", cell.bandwidth_mhz, "带宽", class, "MHz")
            add(prefix .. "channel", cell.channel, "信道", class)
            add(prefix .. "pci", cell.pci, "物理小区 ID (PCI)", class)
            add_bar(prefix .. "rsrp", cell.rsrp, "参考信号接收功率 (RSRP)", -140, -44, "dBm", class)
            add_bar(prefix .. "rsrq", cell.rsrq, "参考信号接收质量 (RSRQ)", -19.5, -3, "dB", class)
            add_bar(prefix .. "rssi", cell.rssi, "接收信号强度 (RSSI)", -120, -20, "dBm", class)
            add_bar(prefix .. "sinr", cell.sinr, "信噪比 (SINR)", 0, 30, "dB", class)
            add(prefix .. "tx_power", cell.tx_power, "发射功率 (TX Power)", class)
        end
    end
    return { modem_info = out }
end

local function main()
    local action, id = arg[1], arg[2]
    if action == "monitor" then
        while true do
            local cursor = uci.cursor()
            cursor:foreach("qmodem", "modem-device", function(c)
                if c.name == "t99w368" then
                    local ok = pcall(function() check(configuration(c[".name"])) end)
                    if not ok then nx.syslog("err", "qmodem-t99w368: monitor check failed") end
                end
            end)
            nx.nanosleep(10)
        end
    end
    local cfg = configuration(id)
    if action == "status" then return state(cfg, false)
    elseif action == "info" then return rows(state(cfg, false), arg[3])
    elseif action == "gate" then os.exit(gate(cfg) and 0 or 3)
    elseif action == "prelaunch" then
        if not gate(cfg) then os.exit(3) end
        if #cm_processes(cfg) > 0 then stop_locked(cfg) end
        if not gate(cfg) then os.exit(3) end
        return { ok = true }
    elseif action == "resolve-dial" then
        local detected = resolve_dial(cfg)
        if detected and core.is_internet_apn(detected.apn) then
            io.write("apn=" .. detected.apn .. "\n")
            if detected.pdp_type == "ip" or detected.pdp_type == "ipv6" or detected.pdp_type == "ipv4v6" then
                io.write("pdp=" .. detected.pdp_type .. "\n")
            end
        end
        return nil
    elseif action == "check" then check(cfg); return { ok = true }
    elseif action == "stop-locked" then stop_locked(cfg); return { ok = true }
    elseif action == "stop-data" then stop_data(cfg); return { ok = true }
    elseif action == "policy" then
        assert(integrated(), "配套拨号补丁未就绪，请先完成安装")
        assert(arg[3] == "0" or arg[3] == "1", "无效漫游设置")
        local cursor = uci.cursor(); cursor:set("qmodem", id, "allow_roaming", arg[3]); cursor:commit("qmodem")
        return { ok = true }
    elseif action == "submit" then return submit(cfg, arg[3], arg[4], false)
    elseif action == "worker" then
        local ok, err = pcall(function() worker(cfg, arg[3], arg[4] ~= "" and arg[4] or nil, arg[5]) end)
        if not ok then
            local job = read_json(path(cfg, "job.json")) or {}
            if job.id ~= arg[5] then return nil end
            job.message = "选网任务异常，等待自动恢复"; job.error = tostring(err)
            write_json(path(cfg, "job.json"), job)
        end
        return nil
    end
    error("无效操作")
end

local ok, result = pcall(main)
if not ok then print(json.stringify({ ok = false, error = tostring(result):gsub("^.-:%d+: ", "") })); os.exit(1) end
if result then print(json.stringify(result)) end
