/* A synth that hangs on request, for scenarios/hang.ts. A held note is a saw;
 * the param `hang` = <ms> makes the next render_block take that long. Never
 * shipped: the scenario builds it, installs it and takes it away again. */
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "host/plugin_api_v1.h"

typedef struct {
    atomic_int hang_ms;
    int note;               /* -1: silent */
    float level, phase;
} hang_t;

static void *create(const char *dir, const char *json) {
    (void)dir; (void)json;
    hang_t *h = calloc(1, sizeof *h);
    if (h) { h->note = -1; h->level = 0.5f; }
    return h;
}
static void destroy(void *p) { free(p); }

static void on_midi(void *p, const uint8_t *m, int len, int source) {
    (void)source;
    hang_t *h = p;
    if (len < 3) return;
    if ((m[0] & 0xf0) == 0x90 && m[2] > 0) h->note = m[1];
    else if (((m[0] & 0xf0) == 0x80 || (m[0] & 0xf0) == 0x90) && m[1] == h->note) h->note = -1;
}

static void set_param(void *p, const char *key, const char *val) {
    hang_t *h = p;
    if (!strcmp(key, "hang")) atomic_store(&h->hang_ms, atoi(val));
    else if (!strcmp(key, "level")) h->level = strtof(val, NULL);
}

static int get_param(void *p, const char *key, char *buf, int n) {
    hang_t *h = p;
    if (!strcmp(key, "level")) return snprintf(buf, n, "%.3f", h->level);
    return -1;
}

static int get_error(void *p, char *buf, int n) { (void)p; (void)buf; (void)n; return 0; }

static void render(void *p, int16_t *out, int frames) {
    hang_t *h = p;
    int ms = atomic_exchange(&h->hang_ms, 0);
    if (ms > 0) {
        struct timespec t = { ms / 1000, (ms % 1000) * 1000000L };
        while (nanosleep(&t, &t) != 0) { }
    }
    for (int i = 0; i < frames; i++) {
        int16_t v = 0;
        if (h->note >= 0) {
            h->phase += 220.0f / 44100.0f;
            if (h->phase >= 1.0f) h->phase -= 1.0f;
            v = (int16_t)((h->phase * 2.0f - 1.0f) * h->level * 12000.0f);
        }
        out[2 * i] = out[2 * i + 1] = v;
    }
}

static plugin_api_v2_t api = {
    .api_version = 2,
    .create_instance = create, .destroy_instance = destroy, .on_midi = on_midi,
    .set_param = set_param, .get_param = get_param, .get_error = get_error, .render_block = render,
};

plugin_api_v2_t *move_plugin_init_v2(const host_api_v1_t *host) { (void)host; return &api; }
