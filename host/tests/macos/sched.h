/* macOS's sched.h plus the glibc calls schwung's bus worker places itself
 * with; a Mac test has no core 3 to keep clear of. */
#pragma once
#include_next <sched.h>
typedef struct { unsigned long bits; } cpu_set_t;
#define CPU_ZERO(s) ((s)->bits = 0)
#define CPU_SET(c, s) ((s)->bits |= 1ul << (c))
#define sched_setaffinity(pid, size, set) ((void)(set), 0)
#define sched_setscheduler(pid, policy, param) ((void)(param), 0)
