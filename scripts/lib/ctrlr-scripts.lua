-- Runs the scripts of a Ctrlr panel and writes down what they would send.
--
--   lua ctrlr-scripts.lua job.lua
--
-- The job (written by ctrlr-scripts.mjs) returns the panel as a table. For
-- each control and each of its positions this prints one line:
--   <control> TAB <position> TAB <channel> TAB V<number> | M<hex bytes> | E<reason>
--
-- The scripts come from strangers. They see only what `env` below holds: no
-- files, no programs, no `load`, no `require`, and a limit on their steps.

local job = dofile(arg[1])
local out = {}
local sent, channel, reads
local STEPS = 3000000

local function noop() end
local int = function(n) return n and (math.tointeger(math.floor(n)) or 0) or 0 end

-- --- messages --------------------------------------------------------------

local function bytes_of(x)
    if type(x) == "string" then
        local b = {}
        for w in x:gmatch("[^%s:;,]+") do
            local h = w:gsub("[^%x]", "")
            b[#b + 1] = math.min(tonumber(h, 16) or 0, 255)
        end
        return b
    elseif type(x) == "table" and x.__bytes then
        return x.__bytes
    elseif type(x) == "table" then
        local b = {}
        for i = 1, #x do
            local v = x[i]
            if type(v) == "string" then v = tonumber(v, 16) or tonumber(v) end
            if type(v) ~= "number" then error("a message with something else than numbers", 0) end
            b[i] = int(v) % 256
        end
        return b
    end
    error("a message made of " .. type(x), 0)
end

local Block = {}
Block.__index = Block
local function block(x, fill)
    if type(x) == "number" then local b = {} for i = 1, x do b[i] = fill and 0 or 0 end return setmetatable({ __bytes = b }, Block) end
    return setmetatable({ __bytes = x and { table.unpack(bytes_of(x)) } or {} }, Block)
end
function Block:getByte(i) return self.__bytes[int(i) + 1] or 0 end
function Block:setByte(i, v) self.__bytes[int(i) + 1] = int(v) % 256 end
function Block:getSize() return #self.__bytes end
Block.getLuaData, Block.getData, Block.getMidiMessage = function(s) return s end, function(s) return s end, function(s) return s end
function Block:append(o) for _, v in ipairs(bytes_of(o)) do self.__bytes[#self.__bytes + 1] = v end end
function Block:insert(o, at) for i, v in ipairs(bytes_of(o)) do table.insert(self.__bytes, math.min(int(at) + i, #self.__bytes + 1), v) end end
function Block:toHexString() local t = {} for i, v in ipairs(self.__bytes) do t[i] = ("%02x"):format(v) end return table.concat(t, " ") end
function Block:getRange(a, n) local t = {} for i = 1, int(n) do t[i] = self.__bytes[int(a) + i] or 0 end return block(t) end
function Block:copyFrom(o, at) for i, v in ipairs(bytes_of(o)) do self.__bytes[int(at) + i] = v end end

local function send(m) sent[#sent + 1] = bytes_of(m) end

-- --- BigInteger ------------------------------------------------------------

local Big = {}
Big.__index = Big
local function big(n) return setmetatable({ n = int(n) & 0xFFFFFFFF }, Big) end
function Big:getBitRangeAsInt(a, n) return (self.n >> int(a)) & ((1 << int(n)) - 1) end
function Big:setBitRangeAsInt(a, n, v)
    local mask = ((1 << int(n)) - 1) << int(a)
    self.n = (self.n & ~mask) | ((int(v) << int(a)) & mask)
    return self
end
function Big:setBit(i, on) if on == nil or (on and on ~= 0) then self.n = self.n | (1 << int(i)) else self.n = self.n & ~(1 << int(i)) end return self end
function Big:clearBit(i) return self:setBit(i, false) end
function Big:isBitSet(i) return (self.n >> int(i)) & 1 == 1 end
function Big:toInteger() return self.n end
Big.getBitRange = function(s, a, n) return big(s:getBitRangeAsInt(a, n)) end

-- --- the panel -------------------------------------------------------------

-- What only draws or stores can be ignored. Anything else that is missing
-- must stop the script: a guess would end up in a message.
local QUIET = { "^set", "^repaint", "^add", "^remove", "^clear", "^delete", "^draw", "^fill", "^toFront", "^toBack", "^start", "^stop",
    "^resized", "^update", "^select", "^dialog", "^put", "^write", "^send" }
local function quiet(kind, methods)
    return function(_, name)
        if methods[name] then return methods[name] end
        if type(name) == "string" then
            for _, p in ipairs(QUIET) do if name:find(p) then return noop end end
        end
        error(kind .. ":" .. tostring(name) .. " is not known here", 0)
    end
end

local mods, byName, fresh = {}, {}, {}
local Mod, Comp, Panel = {}, {}, {}
local modMeta, compMeta = { __index = quiet("modulator", Mod) }, { __index = quiet("component", Comp) }

local function mapped(m, v) return m.map and m.map[int(v) - m.min + 1] or v end
local function see(m) if reads and m ~= reads.me then reads[m.name] = true end end

function Mod:getValue() local m = rawget(self, "m") see(m) return m.value end
Mod.getModulatorValue = Mod.getValue
function Mod:getValueMapped() local m = rawget(self, "m") see(m) return mapped(m, m.value) end
Mod.getMidiValue, Mod.getMappedValue = Mod.getValueMapped, Mod.getValueMapped
function Mod:getValueNonMapped() return self:getValue() end
function Mod:getMaxMapped() local m = rawget(self, "m") return mapped(m, m.max) end
function Mod:getMinMapped() local m = rawget(self, "m") return mapped(m, m.min) end
function Mod:getMaxModulatorValue() return rawget(self, "m").max end
function Mod:getMinModulatorValue() return rawget(self, "m").min end
Mod.getMaxNonMapped, Mod.getMinNonMapped, Mod.getMaxValue, Mod.getMinValue =
    Mod.getMaxModulatorValue, Mod.getMinModulatorValue, Mod.getMaxModulatorValue, Mod.getMinModulatorValue
function Mod:setModulatorValue(v) local m = rawget(self, "m") if type(v) == "number" then m.value = v end end
Mod.setValue, Mod.setValueNonMapped = Mod.setModulatorValue, Mod.setModulatorValue
function Mod:setValueMapped(v)
    local m = rawget(self, "m")
    if type(v) ~= "number" then return end
    for i, x in ipairs(m.map or {}) do if x == v then m.value = m.min + i - 1 return end end
    if not m.map then m.value = v end
end
function Mod:getName() return rawget(self, "m").name end
Mod.getModulatorName, Mod.getLuaName = Mod.getName, Mod.getName
function Mod:getComponent() return rawget(self, "m").comp end
function Mod:getVstIndex() return int(tonumber(rawget(self, "m").prop.vstIndex)) end
function Mod:getRestoreState() return false end
local function prop(t, k) return t[k] == nil and "" or t[k] end
function Mod:getPropertyString(k) return prop(rawget(self, "m").prop, k) end
function Mod:getProperty(k) local v = prop(rawget(self, "m").prop, k) return tonumber(v) or v end
Mod.getPropertyDouble, Mod.getPropertyInt = Mod.getProperty, Mod.getProperty
function Mod:setProperty(k, v) rawget(self, "m").prop[k] = tostring(v) end
Mod.setPropertyString, Mod.setPropertyInt = Mod.setProperty, Mod.setProperty

function Comp:getOwner() return rawget(self, "m").obj end
function Comp:getValue() return rawget(self, "m").obj:getValue() end
function Comp:setValue(v) return rawget(self, "m").obj:setModulatorValue(v) end
function Comp:getPropertyString(k) return prop(rawget(self, "m").cprop, k) end
function Comp:getProperty(k) local v = prop(rawget(self, "m").cprop, k) return tonumber(v) or v end
Comp.getPropertyDouble, Comp.getPropertyInt = Comp.getProperty, Comp.getProperty
function Comp:setProperty(k, v) rawget(self, "m").cprop[k] = tostring(v) end
Comp.setPropertyString, Comp.setPropertyInt = Comp.setProperty, Comp.setProperty
function Comp:getText()
    local m = rawget(self, "m") see(m)
    return m.names and m.names[int(m.value) - m.min + 1] or m.cprop.uiLabelText or ""
end
Comp.getComponentText, Comp.getSelectedText = Comp.getText, Comp.getText
function Comp:getSelectedId() return self:getValue() + 1 end
function Comp:getSelectedItemIndex() return self:getValue() end
function Comp:getToggleState() return self:getValue() ~= 0 end
Comp.isVisible = function() return true end

local pprop = {}
local function modulator(_, name)
    local m = byName[tostring(name)]
    return m and m.obj or nil
end
Panel.getModulatorByName, Panel.getModulator = modulator, modulator
function Panel:getComponent(name) local m = modulator(nil, name) return m and m:getComponent() end
function Panel:getLabel(name) return self:getComponent(name) end
Panel.getCombo, Panel.getSlider, Panel.getButton, Panel.getImageButton, Panel.getToggleButton, Panel.getListBox, Panel.getLCDLabelComponent, Panel.getLabelComponent =
    Panel.getLabel, Panel.getLabel, Panel.getLabel, Panel.getLabel, Panel.getLabel, Panel.getLabel, Panel.getLabel, Panel.getLabel
function Panel:getModulatorByIndex(i) local m = mods[int(i) + 1] return m and m.obj end
Panel.getModulatorByIndexAsArray = Panel.getModulatorByIndex
function Panel:getNumModulators() return #mods end
function Panel:getModulatorWithProperty(k, v)
    for _, m in ipairs(mods) do if tostring(m.prop[k]) == tostring(v) then return m.obj end end
end
function Panel:getProperty(k)
    if k == "panelMidiOutputChannelDevice" or k == "panelMidiOutputChannel" then return channel end
    local v = prop(pprop, k)
    return tonumber(v) or v
end
function Panel:getPropertyString(k) return tostring(self:getProperty(k)) end
Panel.getPropertyInt, Panel.getPropertyDouble = Panel.getProperty, Panel.getProperty
function Panel:setProperty(k, v) pprop[k] = tostring(v) end
Panel.setPropertyString, Panel.setPropertyInt = Panel.setProperty, Panel.setProperty
Panel.getRestoreState, Panel.getProgramState, Panel.getBootstrapState = function() return false end, function() return false end, function() return false end
Panel.isRestoring = Panel.getRestoreState
function Panel:sendMidiMessageNow(m) send(m) end
Panel.sendMidi, Panel.sendMidiNow = function(_, m) send(m) end, function(_, m) send(m) end
function Panel:getGlobalVariable(i) return job.globals[int(i) + 1] or -1 end
function Panel:setGlobalVariable(i, v) job.globals[int(i) + 1] = int(v) end
local panel = setmetatable({}, { __index = quiet("panel", Panel) })

-- --- what a script can see ---------------------------------------------------

-- Ctrlr runs Lua 5.1, where 3.0 prints as "3" and "%x" takes any number.
local function format(f, ...)
    local a, i = { ... }, 0
    f:gsub("%%[%-+ #0]*%d*%.?%d*([%a%%])", function(c)
        if c == "%" then return end
        i = i + 1
        if c:find("[diuxXoc]") and tonumber(a[i]) then a[i] = int(tonumber(a[i])) end
        if c == "s" and math.type(a[i]) == "float" and a[i] == math.floor(a[i]) then a[i] = int(a[i]) end
    end)
    return string.format(f, table.unpack(a, 1, math.max(i, #a)))
end
local str = {}
for k, v in pairs(string) do str[k] = v end
str.dump, str.format, str.gfind = nil, format, string.gmatch
str.rep = function(s, n) if #s * n > 100000 then error("a text too long", 0) end return string.rep(s, int(n)) end
local mth = {}
for k, v in pairs(math) do mth[k] = v end
mth.mod, mth.pow, mth.random, mth.randomseed = math.fmod, function(a, b) return a ^ b end, function() error("it uses chance", 0) end, noop
local tab = {}
for k, v in pairs(table) do tab[k] = v end
tab.getn = function(t) return #t end
tab.maxn = tab.getn
local bit = {
    band = function(a, ...) a = int(a) for _, b in ipairs({ ... }) do a = a & int(b) end return a end,
    bor = function(a, ...) a = int(a) for _, b in ipairs({ ... }) do a = a | int(b) end return a end,
    bxor = function(a, ...) a = int(a) for _, b in ipairs({ ... }) do a = a ~ int(b) end return a end,
    bnot = function(a) return ~int(a) end, lshift = function(a, n) return (int(a) << int(n)) & 0xFFFFFFFF end,
    rshift = function(a, n) return (int(a) & 0xFFFFFFFF) >> int(n) end, tohex = function(a) return ("%08x"):format(int(a) & 0xFFFFFFFF) end,
}
-- Drawing, dialogs and timers: there, and silent.
local void = setmetatable({}, { __index = function() return noop end, __call = noop })
local env = {
    panel = panel, string = str, math = mth, table = tab, bit = bit, bit32 = bit, pairs = pairs, ipairs = ipairs, next = next,
    tostring = function(v) if math.type(v) == "float" and v == math.floor(v) then v = int(v) end return tostring(v) end,
    tonumber = function(v, b) if b then return tonumber(tostring(v), int(b)) end return tonumber(v) end,
    type = function(v) return type(v) end, select = select, unpack = table.unpack, error = error,
    pcall = pcall, assert = assert, console = noop, print = noop, L = function(x) return x end, S = function(x) return x end,
    String = function(x) return x or "" end, CtrlrMidiMessage = block, MidiMessage = block, MemoryBlock = block, CtrlrLuaMemoryBlock = block,
    BigInteger = big, utils = void, timer = void, sleep = noop, Colour = function() return void end, Font = function() return void end,
    Rectangle = function() return void end, AlertWindow = void,
}
env._G = env

local function limited(f, ...)
    debug.sethook(function() error("its script does not end", 0) end, "", STEPS)
    local r = table.pack(pcall(f, ...))
    debug.sethook()
    return table.unpack(r, 1, r.n)
end

-- --- the run -------------------------------------------------------------------

for i, m in ipairs(job.mods) do
    m.start = m.value
    m.obj = setmetatable({ m = m }, modMeta)
    m.comp = setmetatable({ m = m }, compMeta)
    mods[i] = m
    if not byName[m.name] then byName[m.name] = m end
end
for k, v in pairs(job.prop) do pprop[k] = v end

channel, sent = 1, {}
for _, c in ipairs(job.code) do
    local f = load(c.code, "=" .. c.name, "t", env)
    if f then limited(f) end
end
for _, name in ipairs(job.start) do
    if type(env[name]) == "function" then limited(env[name], panel) end
end
for _, m in ipairs(mods) do fresh[m] = m.value end

local function reset()
    for m, v in pairs(fresh) do m.value = v end
    sent = {}
end

local function run(c, v, ch)
    reset()
    channel = ch
    c.m.value = v
    local f = env[c.call]
    if type(f) ~= "function" then return "Eits script is missing" end
    local ok, r = limited(f, c.m.obj, c.kind == "value" and c.map and c.map[v - c.m.min + 1] or v, 4)
    if not ok then return "E" .. tostring(r):gsub("[\r\n\t]", " ") end
    if c.kind == "value" then
        if type(r) ~= "number" then return "Eits script gives no number" end
        return "V" .. int(r)
    end
    local t = {}
    for _, m in ipairs(sent) do for _, b in ipairs(m) do t[#t + 1] = ("%02X"):format(b) end end
    return "M" .. table.concat(t)
end

for i, c in ipairs(job.calls) do
    c.m = mods[c.mod]
    reads = { me = c.m }
    local bad = false
    for v = c.m.min, c.m.max do
        local r = run(c, v, 1)
        out[#out + 1] = ("%d\t%d\t1\t%s"):format(i, v, r)
        if r:sub(1, 1) == "E" then bad = true break end
    end
    if not bad and c.kind ~= "value" then
        for _, v in ipairs({ c.m.min, c.m.max }) do out[#out + 1] = ("%d\t%d\t2\t%s"):format(i, v, run(c, v, 2)) end
    end
    reads.me = nil
    local names = {}
    for n in pairs(reads) do names[#names + 1] = n end
    table.sort(names)
    reads = nil
    if #names > 0 then out[#out + 1] = ("%d\t0\t0\tR%s"):format(i, (table.concat(names, ", "):gsub("[\r\n\t]", " "))) end
end
io.write(table.concat(out, "\n"), "\n")
