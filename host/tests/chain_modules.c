/* chain_modules.c — the three modules test_chain_midi.c puts in a chain, one
 * per -D: SPREAD (a MIDI FX that answers a note the MPE way: its own channel,
 * RPN 0, its own bend), OCTAVE (a MIDI FX that raises notes and passes the
 * rest) and RECORD (a synth that keeps every message it is given). */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "host/plugin_api_v1.h"
#include "host/midi_fx_api_v1.h"

static void set_param(void *i, const char *k, const char *v) { (void)i; (void)k; (void)v; }

#if defined(SPREAD) || defined(OCTAVE)
static int out1(uint8_t out[][3], int lens[], int n, int a, int b, int c) {
    out[n][0] = (uint8_t)a; out[n][1] = (uint8_t)b; out[n][2] = (uint8_t)c;
    lens[n] = 3;
    return n + 1;
}

static int process(void *inst, const uint8_t *in, int len, uint8_t out[][3], int lens[], int max) {
    (void)inst; (void)max;
    int st = in[0] & 0xF0, b = len > 1 ? in[1] : 0, c = len > 2 ? in[2] : 0, n = 0;
#ifdef SPREAD
    if (st == 0x90) {
        n = out1(out, lens, n, 0xB3, 101, 0);
        n = out1(out, lens, n, 0xB3, 100, 0);
        n = out1(out, lens, n, 0xB3, 6, 48);
        n = out1(out, lens, n, 0xE3, 0x12, 0x51);
        n = out1(out, lens, n, 0x93, b, c);
        return out1(out, lens, n, 0x94, b + 7, c);
    }
#else
    if (st == 0x90 || st == 0x80) return out1(out, lens, 0, in[0], b + 12, c);
#endif
    n = out1(out, lens, n, in[0], b, c);
    lens[0] = len;
    return n;
}

static void *create(const char *d, const char *c) { (void)d; (void)c; return calloc(1, 1); }
static int tick(void *i, int f, int r, uint8_t out[][3], int lens[], int max) {
    (void)i; (void)f; (void)r; (void)out; (void)lens; (void)max;
    return 0;
}
static int get_param(void *i, const char *k, char *b, int n) { (void)i; (void)k; (void)b; (void)n; return -1; }

midi_fx_api_v1_t *move_midi_fx_init(const struct host_api_v1 *host) {
    (void)host;
    static midi_fx_api_v1_t api = { MIDI_FX_API_VERSION, create, free, process, tick, set_param, get_param };
    return &api;
}
#endif

#ifdef RECORD
typedef struct { char log[2048]; } rec_t;

static void *create(const char *d, const char *c) { (void)d; (void)c; return calloc(1, sizeof(rec_t)); }
static void on_midi(void *i, const uint8_t *m, int len, int source) {
    (void)source;
    rec_t *r = i;
    size_t at = strlen(r->log);
    snprintf(r->log + at, sizeof(r->log) - at, "%s%02X %d %d", at ? "," : "", m[0], len > 1 ? m[1] : 0, len > 2 ? m[2] : 0);
}
/* Reading takes what was heard since the last read. */
static int get_param(void *i, const char *k, char *b, int n) {
    rec_t *r = i;
    if (strcmp(k, "heard") != 0) return -1;
    int len = snprintf(b, (size_t)n, "%s", r->log);
    r->log[0] = 0;
    return len;
}
static int get_error(void *i, char *b, int n) { (void)i; (void)b; (void)n; return 0; }
static void render(void *i, int16_t *out, int frames) { (void)i; memset(out, 0, (size_t)frames * 4); }

plugin_api_v2_t *move_plugin_init_v2(const host_api_v1_t *host) {
    (void)host;
    static plugin_api_v2_t api = { MOVE_PLUGIN_API_VERSION_2, create, free, on_midi, set_param, get_param, get_error, render };
    return &api;
}
#endif
