#!/usr/bin/lua
-- 在共享 per-port flock 下经 ubus at-daemon.sendat 发送 AT，确保单读取者访问串口
local fs, nx = require 'nixio.fs', require 'nixio'
local json, uci = require 'luci.jsonc', require 'luci.model.uci'
local quote = require('luci.util').shellquote
local core = require 'qmodem.t99w368'

local function is_t99w368_port(target)
    if fs.realpath('/dev/t99w368-at') == target then return true end
    local matched = false
    pcall(function()
        local cursor = uci.cursor()
        cursor:foreach('qmodem', 'modem-device', function(c)
            if c.name ~= 't99w368' then return end
            -- 注意：不能对 { c.override_at_port, c.at_port } 用 ipairs，override 为 nil 会提前截断循环
            for _, key in ipairs({ 'override_at_port', 'at_port' }) do
                local field = c[key]
                if type(field) == 'string' and #field > 0 then
                    if (fs.realpath(field) or field) == target then matched = true end
                end
            end
        end)
    end)
    return matched
end

local port, command, timeout = arg[1], arg[2], tonumber(arg[3] or '3')
if type(port) == 'string' then port = fs.realpath(port) or port end
if not port or not port:match('^/dev/ttyUSB%d+$') or not is_t99w368_port(port) or
   type(command) ~= 'string' or #command == 0 or #command > 512 or command:find('[%z\r\n]') or
   not timeout or timeout % 1 ~= 0 or timeout < 1 or timeout > 190 then
    io.write('\r\nERROR: AT_INVALID_REQUEST\r\n'); os.exit(64)
end

local started, micros = nx.gettimeofday()
local request = json.stringify({ at_port = port, at_cmd = command, timeout = timeout })
local pipe = io.popen('ubus -t ' .. (timeout + 3) .. ' call at-daemon sendat ' .. quote(request) .. ' 2>/dev/null')
local raw = pipe and pipe:read('*a') or ''
if pipe then pipe:close() end
local reply = #raw <= 65536 and json.parse(raw) or nil
-- A lease rejection is returned before the daemon builds a per-port response.
if reply and reply.port ~= port and not (reply.status == "settings_pending" and not reply.port) then reply = nil end
local response, code, kind = core.at_reply(command, reply)
local finished, end_micros = nx.gettimeofday()
local elapsed = math.max(0, math.floor((finished - started) * 1000 + (end_micros - micros) / 1000))

-- 仅记录无参数、无负载、无隐私标识的内存统计计数
pcall(function()
    local root = '/var/run/qmodem/t99w368'
    if fs.stat(root, 'type') ~= 'dir' then return end
    local filename = root .. '/at-counters.json'
    local counters = json.parse(fs.readfile(filename) or '') or { requests = 0, by_kind = {}, by_command = {} }
    counters.requests = counters.requests + 1
    counters.by_kind[kind] = (counters.by_kind[kind] or 0) + 1
    local token = command:upper():match('^AT[%+%^!]([%w_]+)') or command:upper()
    local known = {
        COPS = true, CEREG = true, C5GREG = true, CPIN = true, CFUN = true,
        DEBUG = true, TEMP = true, CSQ = true, ATI = true, CIMI = true,
        CNUM = true, ICCID = true, PCVOLT = true, SLMODE = true,
        BAND_PREF = true, SYSCONFIG = true, USBSWITCH = true, PCIEMODE = true,
        CGCONTRDP = true
    }
    if not known[token] then token = 'OTHER' end
    counters.by_command[token] = (counters.by_command[token] or 0) + 1
    counters.last_time = finished
    counters.max_elapsed_ms = math.max(counters.max_elapsed_ms or 0, elapsed)
    local tmp = filename .. '.' .. nx.getpid()
    assert(fs.writefile(tmp, json.stringify(counters)))
    fs.chmod(tmp, '600')
    assert(fs.rename(tmp, filename))
end)

io.write(response); io.stdout:flush(); os.exit(code)
