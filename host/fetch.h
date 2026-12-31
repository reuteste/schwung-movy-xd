/* One file from the web at a time, fetched by schwung's curl.
 *
 * schwung's host_http_* functions start curl with fork(), which stalls the
 * audio thread for 4-20 ms (mkdir_p.h). This one uses posix_spawn: glibc's
 * child shares the address space until curl takes over, so nothing is copied
 * and only the calling thread waits.
 *
 * Nothing waits for the download either: mh_fetch_poll asks once per tick. */
#ifndef MH_FETCH_H
#define MH_FETCH_H

#define MH_FETCH_NONE    -2     /* nothing was started, or its result was taken */
#define MH_FETCH_RUNNING -1

/* Starts fetching `url` (https only) into `path`, which appears only when the
 * whole file is there. 0, or -1 when one is running already or curl does not
 * start. */
int mh_fetch_start(const char *curl, const char *url, const char *path);

/* MH_FETCH_*, or curl's exit code once: 0 = `path` is there, 22 = the server
 * has no such file, anything else = no answer. */
int mh_fetch_poll(void);

/* Ends a running one; `path` is left as it was. */
void mh_fetch_cancel(void);

#endif
