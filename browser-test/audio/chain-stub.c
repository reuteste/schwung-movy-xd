/* A chain host with no modules, so that the engine mixes its tracks off the
 * box (kit.mjs). An audio track's chain has no synth, and here no FX either:
 * what is heard is the take. */
#include <stdint.h>
#include <string.h>

typedef struct {
    uint32_t api_version;
    void *(*create_instance)(const char *, const char *);
    void (*destroy_instance)(void *);
    void (*on_midi)(void *, const uint8_t *, int, int);
    void (*set_param)(void *, const char *, const char *);
    int (*get_param)(void *, const char *, char *, int);
    int (*get_error)(void *, char *, int);
    void (*render_block)(void *, int16_t *, int);
} plugin_api_v2;

static int chain;
static void *create(const char *dir, const char *json) { (void)dir; (void)json; return &chain; }
static void destroy(void *i) { (void)i; }
static void on_midi(void *i, const uint8_t *m, int n, int s) { (void)i; (void)m; (void)n; (void)s; }
static void set_param(void *i, const char *k, const char *v) { (void)i; (void)k; (void)v; }
static int get_param(void *i, const char *k, char *b, int n) { (void)i; (void)k; (void)b; (void)n; return -1; }
static int get_error(void *i, char *b, int n) { (void)i; (void)b; (void)n; return 0; }
static void render(void *i, int16_t *out, int frames) { (void)i; memset(out, 0, (size_t)frames * 4); }

static const plugin_api_v2 API = { 2, create, destroy, on_midi, set_param, get_param, get_error, render };
const plugin_api_v2 *move_plugin_init_v2(const void *host) { (void)host; return &API; }
