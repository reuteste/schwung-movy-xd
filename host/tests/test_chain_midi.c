/* test_chain_midi.c — what two MIDI FX and a synth hear, through schwung's own
 * chain host at the pinned tag: the code movy ships as chain-host.so.
 *
 * movy lets a track hold MIDI FX 1 and MIDI FX 2, and passes pressure and
 * controllers into the chain. Both rest on schwung's side of the seam, so a
 * pin bump that reorders the slots, folds channels together or drops an RPN
 * fails here and not in somebody's MPE synth.
 *
 * argv: the chain host, then the chain module's folder in the module tree. */

#include <dlfcn.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include "host/plugin_api_v1.h"

static int failed = 0;
static plugin_api_v2_t *api;
static void *inst;

static void eq(const char *what, const char *got, const char *want) {
    int ok = strcmp(got, want) == 0;
    printf("%s %s\n", ok ? "ok  " : "FAIL", what);
    if (!ok) { printf("     want %s\n     got  %s\n", want, got); failed++; }
}

static void quiet(const char *m) { (void)m; }
static int no_midi(const uint8_t *m, int n) { (void)m; (void)n; return 0; }
static int stopped(void) { return 0; }
static float bpm(void) { return 120.0f; }

static const char *get(const char *key) {
    static char buf[4096];
    int n = api->get_param(inst, key, buf, sizeof(buf));
    buf[n > 0 && n < (int)sizeof(buf) ? n : 0] = 0;
    return buf;
}

static void blocks(int n) {
    int16_t out[256];
    for (int i = 0; i < n; i++) api->render_block(inst, out, 128);
}

static void load(const char *slot, const char *module) {
    char key[64];
    snprintf(key, sizeof(key), "%s:module", slot);
    api->set_param(inst, key, module);
    snprintf(key, sizeof(key), "%s_module", slot);
    /* A swap may be staged and land on a later block. */
    for (int i = 0; i < 200 && strcmp(get(key), module) != 0; i++) { blocks(1); usleep(5000); }
    eq(slot, get(key), module);
}

static const char *play(int a, int b, int c) {
    uint8_t m[3] = { (uint8_t)a, (uint8_t)b, (uint8_t)c };
    api->on_midi(inst, m, (a & 0xF0) == 0xD0 ? 2 : 3, MOVE_MIDI_SOURCE_INTERNAL);
    blocks(1);
    return get("synth:heard");
}

int main(int argc, char **argv) {
    if (argc < 3) return 2;
    void *h = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
    if (!h) { printf("FAIL %s\n", dlerror()); return 1; }
    move_plugin_init_v2_fn init = (move_plugin_init_v2_fn)dlsym(h, MOVE_PLUGIN_INIT_V2_SYMBOL);
    static host_api_v1_t host;
    host.api_version = MOVE_PLUGIN_API_VERSION;
    host.sample_rate = 44100;
    host.frames_per_block = 128;
    host.log = quiet;
    host.midi_send_internal = no_midi;
    host.midi_send_external = no_midi;
    host.get_clock_status = stopped;
    host.get_bpm = bpm;
    api = init(&host);
    if (!api) { printf("FAIL the chain host refused\n"); return 1; }
    inst = api->create_instance(argv[2], NULL);
    if (!inst) { printf("FAIL no chain\n"); return 1; }

    load("synth", "record");
    load("midi_fx2", "octave");
    get("synth:heard");
    eq("MIDI FX 2 alone, MIDI FX 1 empty, is played", play(0x90, 60, 100), "90 72 100");
    play(0x80, 60, 0);

    load("midi_fx1", "spread");
    get("synth:heard");
    /* One pad: MIDI FX 1 answers on channels 4 and 5 with a bend range and a
     * bend; MIDI FX 2 raises the notes. All of it in order. */
    eq("MIDI FX 1 feeds MIDI FX 2, each note keeps its channel, RPN 0 and bend", play(0x90, 60, 100),
       "B3 101 0,B3 100 0,B3 6 48,E3 18 81,93 72 100,94 79 100");
    eq("poly aftertouch reaches the synth", play(0xA0, 60, 55), "A0 60 55");
    eq("channel pressure too", play(0xD0, 44, 0), "D0 44 0");
    eq("and a controller", play(0xB0, 74, 33), "B0 74 33");
    eq("and a bend on another channel", play(0xE5, 1, 2), "E5 1 2");

    api->destroy_instance(inst);
    printf("%d failed\n", failed);
    return failed ? 1 : 0;
}
