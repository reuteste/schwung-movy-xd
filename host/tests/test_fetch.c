/* fetch.c: a download by a child that is spawned, not forked. curl is a script
 * here, so every answer it can give is given. */
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/wait.h>
#include <unistd.h>

#include "fetch.h"

static int fails, checks;
#define CHECK(c, ...) do { checks++; if (!(c)) { fails++; printf("  FAIL %s:%d ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

static int forks;
static void count_fork(void) { forks++; }
static char root[] = "/tmp/fetch-XXXXXX", curl[256], out[256], part[256], args[256];

static void script(const char *body) {
    FILE *f = fopen(curl, "w");
    fprintf(f, "#!/bin/sh\nfor a; do printf '%%s\\n' \"$a\"; done > '%s'\nwhile [ \"$1\" != -o ]; do shift; done; out=$2\n%s\n", args, body);
    fclose(f);
    chmod(curl, 0755);
}
static int there(const char *p) { return access(p, F_OK) == 0; }
static int has(const char *p, const char *want) {
    char b[4096] = "";
    FILE *f = fopen(p, "r");
    if (!f) return 0;
    b[fread(b, 1, sizeof b - 1, f)] = '\0';
    fclose(f);
    return strstr(b, want) != NULL;
}
static int finish(void) {
    for (int i = 0; i < 1000; i++) { int r = mh_fetch_poll(); if (r != MH_FETCH_RUNNING) return r; usleep(5000); }
    return -99;
}
static double now(void) { struct timeval t; gettimeofday(&t, NULL); return (double)t.tv_sec + (double)t.tv_usec / 1e6; }

int main(void) {
    if (!mkdtemp(root)) { perror("mkdtemp"); return 1; }
    snprintf(curl, sizeof curl, "%s/curl", root); snprintf(out, sizeof out, "%s/a b.json", root);
    snprintf(part, sizeof part, "%s.part", out); snprintf(args, sizeof args, "%s/args", root);
    pthread_atfork(count_fork, NULL, NULL);
    const char *url = "https://example.com/a%20b.json";

    CHECK(mh_fetch_poll() == MH_FETCH_NONE, "nothing was started");
    script("printf '{\"ok\":1}' > \"$out\"; sleep 0.2");
    CHECK(mh_fetch_start(curl, url, out) == 0, "it starts");
    CHECK(mh_fetch_poll() == MH_FETCH_RUNNING, "it runs");
    CHECK(mh_fetch_start(curl, url, out) == -1, "one at a time");
    usleep(100000);
    CHECK(!there(out), "half a file is not there under its name");
    CHECK(finish() == 0 && has(out, "{\"ok\":1}") && !there(part), "the whole one is");
    CHECK(mh_fetch_poll() == MH_FETCH_NONE, "its result is told once");
    CHECK(has(args, "--url\nhttps://example.com/a%20b.json\n"), "the address is one argument");
    CHECK(has(args, "--max-time\n") && has(args, "--max-filesize\n") && has(args, "=https\n"), "time, size and protocol have a limit");

    script("printf 'half' > \"$out\"; exit 22");
    mh_fetch_start(curl, url, out);
    CHECK(finish() == 22, "a file the server does not have");
    CHECK(has(out, "{\"ok\":1}") && !there(part), "the old one stays, the rest is gone");

    script("printf 'half' > \"$out\"; sleep 20");
    mh_fetch_start(curl, url, out);
    usleep(150000);
    double t = now();
    mh_fetch_cancel();
    CHECK(now() - t < 1.0, "a cancelled one ends at once");
    CHECK(mh_fetch_poll() == MH_FETCH_NONE && !there(part) && has(out, "{\"ok\":1}"), "and leaves nothing");
    mh_fetch_cancel();

    CHECK(mh_fetch_start(curl, "http://example.com/x", out) == -1, "https only");
    CHECK(mh_fetch_start(curl, "file:///etc/passwd", out) == -1, "no local files");
    CHECK(mh_fetch_start(curl, NULL, out) == -1 && mh_fetch_start(curl, url, NULL) == -1, "an address and a place are needed");
    char gone[300];
    snprintf(gone, sizeof gone, "%s/no-curl", root);
    /* glibc says so at once, others by the exit code. */
    CHECK(mh_fetch_start(gone, url, out) == -1 || finish() == 127, "no curl, no download");
    script("printf x > \"$out\"");
    CHECK(mh_fetch_start(curl, url, out) == 0 && finish() == 0, "and the next one works");

    CHECK(forks == 0, "the whole point: never a fork (%d)", forks);
    pid_t pid = fork();
    if (pid == 0) _exit(0);
    waitpid(pid, NULL, 0);
    CHECK(forks == 1, "the counter sees one (%d)", forks);

    char rm[300];
    snprintf(rm, sizeof rm, "rm -rf %s", root);
    if (system(rm) != 0) fails++;
    printf("fetch: %d checks, %d failed\n", checks, fails);
    return fails != 0;
}
