#define _GNU_SOURCE
#include <fcntl.h>
#include <limits.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

#include "fetch.h"

extern char **environ;

static pid_t g_child;
static char g_path[PATH_MAX], g_part[PATH_MAX];

int mh_fetch_start(const char *curl, const char *url, const char *path) {
    if (g_child > 0 || !curl || !url || !path || strncmp(url, "https://", 8) != 0) return -1;
    if (snprintf(g_path, sizeof g_path, "%s", path) >= (int)sizeof g_path) return -1;
    if (snprintf(g_part, sizeof g_part, "%s.part", path) >= (int)sizeof g_part) return -1;
    /* -k as in every call schwung makes: the Move has no list of certificate
     * authorities for this curl. What is fetched is data, never run. No
     * redirects, so the host that is asked is the one that answers. HTTP/1.1,
     * because over HTTP/2 a file that is not there can end as 56 (a broken
     * connection) in place of 22. */
    char *argv[] = { (char *)curl, "-fsSk", "--http1.1", "--globoff", "--proto", "=https", "--connect-timeout", "8",
                     "--max-time", "30", "--max-filesize", "1048576", "-o", g_part, "--url", (char *)url, NULL };

    posix_spawn_file_actions_t files;
    posix_spawnattr_t attr;
    if (posix_spawn_file_actions_init(&files) != 0) return -1;
    if (posix_spawnattr_init(&attr) != 0) { posix_spawn_file_actions_destroy(&files); return -1; }
    for (int fd = 0; fd <= 2; fd++) posix_spawn_file_actions_addopen(&files, fd, "/dev/null", O_RDWR, 0);
    /* MoveLauncher blocks TERM in everything it starts (docs/standalone/movy-host.md). */
    sigset_t none;
    sigemptyset(&none);
    posix_spawnattr_setsigmask(&attr, &none);
    posix_spawnattr_setflags(&attr, POSIX_SPAWN_SETSIGMASK);

    unlink(g_part);
    pid_t child = 0;
    int rc = posix_spawn(&child, curl, &files, &attr, argv, environ);
    posix_spawnattr_destroy(&attr);
    posix_spawn_file_actions_destroy(&files);
    if (rc != 0) return -1;
    g_child = child;
    return 0;
}

int mh_fetch_poll(void) {
    if (g_child <= 0) return MH_FETCH_NONE;
    int status = 0;
    pid_t r = waitpid(g_child, &status, WNOHANG);
    if (r == 0) return MH_FETCH_RUNNING;
    g_child = 0;
    int code = r > 0 && WIFEXITED(status) ? WEXITSTATUS(status) : 127;
    if (code == 0 && rename(g_part, g_path) != 0) code = 23;    /* curl's own "cannot write" */
    if (code != 0) unlink(g_part);
    return code;
}

void mh_fetch_cancel(void) {
    if (g_child <= 0) return;
    kill(g_child, SIGKILL);
    while (waitpid(g_child, NULL, 0) < 0) { if (kill(g_child, 0) != 0) break; }
    g_child = 0;
    unlink(g_part);
}
