#!/usr/bin/env lua5.1
-- Run the CLI worker with an in-memory job file, fake clock and AT child.
local root = (arg[0]:match("^(.*)/[^/]+$") or ".") .. "/../files/usr/"
local core = dofile(root .. "lib/lua/qmodem/t99w368.lua")
local function noop() end
local function exercise(scenario)
    local now, command, output, code, rollback, calls = 1000, nil, nil, nil, false, 0
    local job = { id="one", started=now, deadline=now+300, phase="queued" }
    local cfg = { [".type"]="modem-device", name="t99w368", at_port="/dev/ttyUSB3",
        state="enabled", use_ubus="1", enable_dial="1", alias="wwan0", operator_mode="auto" }
    local cursor = { get_all=function() return cfg end, get=noop, set=noop, commit=noop, delete=noop }
    local fs = {
        mkdir=noop, chmod=noop, rename=function() return true end, realpath=function(p) return p end,
        access=function() return true end, unlink=noop, rmdir=noop,
        stat=function(p) if p:match("/operation.lock$") then return "dir" end end,
        readfile=function(p)
            if p:match("/job.json$") then
                local copy = {}
                for k,v in pairs(job) do copy[k] = v end
                return copy
            end
            if p:find("/exec%-") then return output end
        end,
        writefile=function(p,data)
            if p:find("/job.json.", 1, true) then
                job = {}
                for k,v in pairs(data) do job[k]=v end
            end
            return true
        end
    }
    local function child()
        code, output = 0, "\r\nOK\r\n"
        if command == "AT+CPIN?" then
            output = scenario=="pin" and "+CME ERROR: 10\r\n" or "+CPIN: READY\r\nOK\r\n"
        elseif command == "AT+CFUN?" then output = "+CFUN: 1\r\nOK\r\n"
        elseif command == "AT+COPS?" then output = '+COPS: 1,2,"46011",7\r\nOK\r\n'
        elseif command == "AT+CEREG?" then
            output = scenario=="slow" and not rollback and "+CEREG: 0,2\r\nOK\r\n" or "+CEREG: 0,1\r\nOK\r\n"
        elseif command and command:find("AT+COPS=",1,true) then
            calls = calls+1
            if scenario=="slow" then now = now+89 end
            assert(now <= job.deadline, "monitor deadline elapsed during COPS")
            if command=="AT+COPS=0,0" then
                rollback=true
                if scenario=="triple" then output,code=core.at_reply(command,{status="timeout"}) end
            elseif command:match(",7$") then
                if scenario=="triple" then output="\r\n+CME ERROR: 32\r\n" end
            elseif scenario=="timeout" or scenario=="settings_pending" then
                output,code=core.at_reply(command,{status=scenario})
            else output="\r\n+CME ERROR: 30\r\n" end
        end
        command=nil
        return 101
    end
    local libs = {
        ["nixio"]={ getpid=function() return 200 end, nanosleep=function(n) now=now+n end,
            fork=child, waitpid=function(pid) return pid,"exited",code end },
        ["nixio.fs"]=fs, ["qmodem.t99w368"]=core,
        ["luci.model.uci"]={cursor=function() return cursor end},
        ["luci.jsonc"]={parse=function(x) return x end, stringify=function(x) return x end},
        ["luci.util"]={shellquote=function(x) if x:match("^AT") then command=x end return x end}
    }
    local env = setmetatable({require=function(k) return assert(libs[k],k) end,
        arg={"worker","2_1_4","manual","46011","one"},
        os={time=function() return now end,exit=function() error("unexpected exit") end}},{__index=_G})
    setfenv(assert(loadfile(root .. "share/qmodem/t99w368-network.lua")),env)()
    assert(job.result,job.error)
    if scenario == "pin" then
        assert(job.result.detail=="+CME ERROR: 10" and job.message:find("10"))
    elseif scenario == "slow" then
        assert(job.finished-job.started==312 and job.finished < job.deadline and job.result.recovered)
    elseif scenario == "triple" then
        assert(job.result.detail=="+CME ERROR: 30" and job.result.fallback_detail=="+CME ERROR: 32")
        assert(job.result.rollback_detail=="AT_TIMEOUT" and not job.result.recovered)
        assert(job.message:find("30") and job.message:find("32") and job.result.recovery:find("AT_TIMEOUT"))
    elseif scenario == "fallback" then
        assert(job.phase=="completed" and job.result.fallback_act==7 and job.result.detail=="+CME ERROR: 30")
    else
        assert(calls==2 and rollback and job.result.recovered)
        assert(job.result.detail=="AT_" .. scenario:upper())
    end
end
for _,mode in ipairs({"timeout","settings_pending","triple","slow","fallback","pin"}) do exercise(mode) end
print("PASS: worker timeout, lease conflict, independent failure details, slow rollback and LTE recovery")
