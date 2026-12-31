#!/usr/bin/env bash
# The boot target (plan WP8): two doors into one body, and the rules that keep
# the boot from stranding the device. Each one only shows up on hardware, at
# boot, otherwise — the worst place to find out. Runs the REAL scripts against
# a fake movy-host; the content checks read code with comments stripped (a
# comment explaining a rule is not a violation of it — dbxhost's lesson).
set -u
cd "$(dirname "$0")/../.."
fails=0
ok()  { echo "  ok   $1"; }
bad() { echo "  FAIL $1"; fails=1; }
check() { local d="$1"; shift; if "$@"; then ok "$d"; else bad "$d"; fi; }
code() { sed -e 's/[[:space:]]*#.*$//' -e '/^[[:space:]]*$/d' "$1"; }
ENTRY=standalone/boot-entry.sh LAUNCH=standalone/launch.sh

echo "boot door"
# ---- module.json: the manager's registration, and first-match dispatch ----
check "module.json: standalone, no tool_config/capabilities, boot_target after id+name" python3 -c "
import json; t=open('module.json').read(); m=json.loads(t)
assert m['standalone'] is True and m['component_type'] == 'tool', 'not a standalone tool'
assert 'tool_config' not in m and 'capabilities' not in m, 'overtake keys left: first-match dispatch'
b=m['boot_target']; assert b == {'id':'movy-xd','name':'Movy XD','exec':'boot-entry.sh'}, b
# the host reads module.json by FIRST textual occurrence: a block above id/name renames the module
assert t.index('\"boot_target\"') > t.index('\"id\"') and t.index('\"boot_target\"') > t.index('\"name\"')
assert 0 < len(b['name']) <= 24 and '\"' not in b['name'] and '\\\\' not in b['name']"

# ---- one body, two doors ----
check "boot-entry.sh EXECs the same launcher the Tools menu runs, with --boot" \
      grep -qx 'exec "\$LAUNCHER" --boot' <(code "$ENTRY")
check "...which is the module's own \`standalone\`" grep -q 'LAUNCHER=.*/standalone"$' <(code "$ENTRY")
check "a missing launcher still boots stock Move" grep -q 'exec /opt/move/MoveOriginal' <(code "$ENTRY")
if code "$ENTRY" | grep -qE '&[[:space:]]*$|setsid|nohup'; then bad "boot-entry.sh forks: the watchdog checks the pid it exec-ed"
else ok "boot-entry.sh does not fork"; fi

# ---- the door is an argument, never inherited ----
if code "$LAUNCH" | grep -qE 'export[[:space:]]+DOOR|DOOR:-|\$\{?MOVY_DOOR'; then
    bad "the door can come from the environment — it would leak into the next Schwung session"
else ok "the door is never exported nor read from the environment"; fi

# ---- MoveLauncher is our supervisor at boot ----
if code "$LAUNCH" | grep -qE 'MoveLauncher|pause-launcher|resume-launcher|killall|pkill'; then
    bad "the launcher kills or pauses something — at boot MoveLauncher supervises US"
else ok "no sweep and no launcher pause"; fi

# ---- behaviour: run the real scripts against a fake movy-host ----
T=$(mktemp -d "${TMPDIR:-/tmp}/movy-boot-door.XXXXXX"); trap 'rm -rf "$T"' EXIT
export MOVY_LIBRARY="$T/lib"; mkdir -p "$T/lib"
mkdir -p "$T/mod" "$T/shm"
cp "$LAUNCH" "$T/mod/standalone"; cp "$ENTRY" "$T/mod/boot-entry.sh"
printf '#!/bin/sh\necho "args:$*" > "%s/ran"\n' "$T" > "$T/mod/movy-host"
chmod +x "$T/mod/standalone" "$T/mod/boot-entry.sh" "$T/mod/movy-host"
args() { cat "$T/ran" 2>/dev/null; rm -f "$T/ran"; }
MOVY_SHM="$T/shm" "$T/mod/boot-entry.sh"; got=$(args)
check "boot picker -> movy-host --boot (got '$got')" test "$got" = "args:--boot"
MOVY_SHM="$T/shm" "$T/mod/standalone"; got=$(args)
check "Tools menu -> movy-host with no door (got '$got')" test "$got" = "args:"
DOOR=boot MOVY_SHM="$T/shm" "$T/mod/standalone"; got=$(args)
check "an inherited DOOR=boot is inert (got '$got')" test "$got" = "args:"
MOVY_SHM="$T/shm" "$T/mod/standalone" --bogus; rc=$?
check "an unknown argument is refused, not guessed (rc $rc)" test "$rc" = 2

# ---- a Tools session returns to Schwung, not to the default boot target ----
# launch-standalone.sh restarts Move THROUGH the selector, which boots the
# default (movy): a close from Tools came straight back into movy. The Tools
# door leaves a one-shot marker; the boot door consumes it and hands over.
printf '#!/bin/sh\necho "schwung" > "%s/ran"\n' "$T" > "$T/schwung-entry"; chmod +x "$T/schwung-entry"
boot() { SCHWUNG_ENTRY="$T/schwung-entry" MOVY_SHM="$T/shm" "$T/mod/boot-entry.sh"; }
rm -f "$T/shm/.movy-return"
MOVY_SHM="$T/shm" "$T/mod/standalone" --boot; args >/dev/null
check "the boot door leaves no return marker" test ! -e "$T/shm/.movy-return"
MOVY_SHM="$T/shm" "$T/mod/standalone"; args >/dev/null
check "the Tools door leaves a return marker" test -e "$T/shm/.movy-return"
boot; got=$(args)
check "the selector run after a Tools close -> Schwung (got '$got')" test "$got" = "schwung"
check "...and the marker is consumed" test ! -e "$T/shm/.movy-return"
boot; got=$(args)
check "the next boot -> movy-host --boot again (got '$got')" test "$got" = "args:--boot"

# ---- the first start copies Movy's library, once, and only reads it ----
L="$T/lib"; run() { MOVY_SHM="$T/shm" "$T/mod/standalone" --boot; args >/dev/null; }
run; check "no Movy library: nothing is made" test ! -e "$L/Movy-XD"
mkdir -p "$L/Movy/Sets/m1/audio" "$L/Movy/Sounds/Lead 1" "$L/Movy/Trash/m0" "$T/movy"
echo idx > "$L/Movy/library.json"; echo wav > "$L/Movy/Sets/m1/audio/t1.wav"; echo s > "$L/Movy/Sounds/Lead 1/sound.json"
echo '{"link":true}' > "$T/movy/prefs.json"
before=$(cd "$L/Movy" && find . -type f -exec cksum {} + | sort)
mkdir -p "$L/.Movy-XD.copying/half"
run
check "Sets, sounds and the index are copied" test "$(cat "$L/Movy-XD/library.json" "$L/Movy-XD/Sets/m1/audio/t1.wav" "$L/Movy-XD/Sounds/Lead 1/sound.json" | tr '\n' ' ')" = "idx wav s "
check "...the trash is not, nor a cut-short copy" test ! -e "$L/Movy-XD/Trash" -a ! -e "$L/Movy-XD/half" -a ! -e "$L/.Movy-XD.copying"
check "...the settings come too" grep -q link "$T/mod/prefs.json"
check "...and Movy's own files are unchanged" test "$before" = "$(cd "$L/Movy" && find . -type f -exec cksum {} + | sort)"
echo mine > "$L/Movy-XD/library.json"; echo '{}' > "$T/mod/prefs.json"; run
check "a later start copies nothing over" test "$(cat "$L/Movy-XD/library.json" "$T/mod/prefs.json" | tr '\n' ' ')" = "mine {} "

# ---- the EXT tracks' synth module, where a chain finds it ----
M="$T/modules"; gear="$M/sound_generators/movy-gear"; mkdir -p "$T/mod/movy-gear" "$M/sound_generators"
run() { MOVY_SHM="$T/shm" MOVY_MODULES="$M" "$T/mod/standalone" >/dev/null 2>&1; args >/dev/null; }
run; check "movy-gear is linked into Schwung's synths" test "$gear" -ef "$T/mod/movy-gear"
run; check "...once" test ! -e "$T/mod/movy-gear/movy-gear"
rm "$gear"; ln -s /nowhere "$gear"
run; check "...and put right when it points elsewhere" test "$gear" -ef "$T/mod/movy-gear"
rm "$gear"; rmdir "$M/sound_generators"
run; check "no Schwung synth folder: nothing is made" test ! -e "$M/sound_generators"

# ---- controls: the absence checks can fire ----
printf 'export DOOR=boot\n' > "$T/c1"; code "$T/c1" | grep -qE 'export[[:space:]]+DOOR' \
    && ok "control: an exported door IS detected" || bad "control: the export check is inert"
printf '# MoveLauncher in a comment\n' > "$T/c2"; code "$T/c2" | grep -q MoveLauncher \
    && bad "control: a comment counts as code" || ok "control: comments are not code"

# ---- movy-link (Ableton Link) starts with every movy-host, from the shell ----
# Never from movy-host (a fork there stalls audio), and fresh each time: a new
# movy-host makes a new segment the old helper never sees.
check "every movy-host start is preceded by start_link" python3 -c "
import re,subprocess
lines=subprocess.run(['sed','-e','s/[[:space:]]*#.*\$//','-e','/^[[:space:]]*\$/d','$LAUNCH'],capture_output=True,text=True).stdout.splitlines()
runs=[i for i,l in enumerate(lines) if '\"\$DIR/movy-host\"' in l and not l.strip().startswith('[ -x')]
runs+=[i for i,l in enumerate(lines) if l.strip().startswith('[ -x \"\$DIR/movy-host\" ] && exec')]
assert len(runs)>=3, runs
for i in runs: assert 'start_link' in lines[i-1], (i, lines[i-1], lines[i])"
check "start_link replaces the old helper by name, never by pattern" grep -q 'pidof movy-link' <(code "$LAUNCH")
check "...and backgrounds the new one" grep -qE '"[$]DIR/movy-link" .*&$' <(code "$LAUNCH")
[ "$fails" = 0 ] && echo "BOOT DOOR OK" || echo "BOOT DOOR FAILED"
exit "$fails"
