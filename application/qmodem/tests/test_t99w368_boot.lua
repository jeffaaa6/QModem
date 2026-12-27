#!/usr/bin/env lua5.1
-- Run the real CLI against an isolated device. No actual UCI, AT, processes or locks.
local root = (arg[0]:match("^(.*)/[^/]+$") or ".") .. "/../files/usr/"
local script = arg[1] or root .. "share/qmodem/t99w368-network.lua"
local core = dofile(root .. "lib/lua/qmodem/t99w368.lua")
local function noop() end
local function exercise(opts)
    local cfg = { [".type"]="modem-device", name="t99w368", at_port="/dev/ttyUSB3",
        state=opts.state or "disabled", use_ubus="1", enable_dial="1", alias="wwan0",
        operator_mode=opts.mode or "manual", operator_plmn="45403" }
    local seen = { radio=0, jobs=0, stops=0 }
    local cursor = { get_all=function() return cfg end, get=noop }
    local fs = {
        mkdir=function() return true end,
        stat=function(file)
            if opts.pending and file == "/var/run/qmodem/boot-scan/2_1_4" then return "reg" end
            if (opts.stale or opts.worker) and file:match("/operation.lock$") then return "dir" end
        end,
        chmod=noop, realpath=function(p) return p end, access=function() return true end,
        dir=function() return noop end, rename=function() return true end,
        writefile=function(_,data)
            if type(data)=="table" and data.phase=="queued" then
                seen.jobs=seen.jobs+1
                seen.action=data.action
            end
            return true
        end,
        readfile=function(file)
            if file:match("modem_dial.sh$") then return "t99w368-network.lua gate" end
            if file:match("modem_util.sh$") then return "qmodem_t99_port" end
            if opts.worker and file:match("/job.json$") then
                return {id="original",pid=123,started=os.time()-30,deadline=os.time()+180,phase="running"}
            end
            if opts.worker and file=="/proc/123/cmdline" then
                return "/usr/bin/lua\0/usr/share/qmodem/t99w368-network.lua\0worker\0" ..
                    "2_1_4\0manual\0" .. "46011\0" .. opts.worker .. "\0"
            end
            if file:match("/job.json$") and opts.stale then return { deadline=1 } end
            if file:match("/radio.json$") and opts.cache then
                return { timestamp=os.time(), cops={mode=1}, registration=5 }
            end
            if file:match("/exec%-") then return "" end
        end, unlink=noop
    }
    local nx = {
        getpid=function() return 100 end,
        open=function() seen.radio=seen.radio+1 end,
        fork=function() return 101 end,
        waitpid=function(pid) return pid,"exited",0 end
    }
    local libs = {
        ["nixio"]=nx, ["nixio.fs"]=fs, ["qmodem.t99w368"]=core,
        ["luci.model.uci"]={cursor=function() return cursor end},
        ["luci.jsonc"]={parse=function(x) if x=="" then return { up=opts.up } end return x end,stringify=function(x) return x end},
        ["luci.util"]={shellquote=function(s)
            if s=="stop-locked" then seen.stops=seen.stops+1 end
            return s
        end}
    }
    local env = setmetatable({
        require=function(k) return assert(libs[k],k) end,
        arg={ opts.cmd or "check","2_1_4","auto" },
        print=function(result) seen.result=result end,
        os={time=os.time,exit=function() error(seen.result.error or "unexpected exit") end}
    }, {__index=_G})
    setfenv(assert(loadfile(script)),env)()
    return seen
end

for _,opts in ipairs({{}, {mode="auto"}, {stale=true}, {up=true},
    {state="enabled",pending=true}, {state="enabled",pending=true,stale=true}}) do
    local s=exercise(opts)
    assert(s.radio==0 and s.jobs==0, "disabled monitor accessed radio or scheduled selection")
    assert(s.stops==(opts.up and 1 or 0), "unexpected disabled data cleanup")
end
assert(exercise({cmd="status"}).radio==0, "status competed with modem detection")
assert(exercise({state="enabled",pending=true,cmd="status"}).radio==0, "stale enabled status polled AT")
assert(exercise({state="enabled",pending=true,cmd="submit"}).result.ok==false, "queued before fresh detection")
local request=exercise({cmd="submit"})
assert(request.jobs==0 and request.result.ok==false, "disabled selection request accepted")
assert(exercise({state="enabled"}).action=="manual", "manual selection did not resume")
assert(exercise({state="enabled",mode="auto",cache=true}).action=="auto", "auto selection did not resume")
assert(exercise({state="enabled",stale=true}).action=="auto", "stale job recovery did not resume")
assert(exercise({state="enabled",worker="original"}).jobs==0, "live worker without owner file interrupted")
assert(exercise({state="enabled",worker="different"}).action=="auto", "PID reuse blocked recovery")
assert(exercise({state="enabled",mode="auto"}).radio==1, "enabled radio refresh skipped")
print("PASS: disabled boot, stale job, data cleanup, status and enabled selection")
