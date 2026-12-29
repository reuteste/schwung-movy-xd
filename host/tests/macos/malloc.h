/* glibc's malloc.h, as far as schwung's chain host uses it. */
#pragma once
#include <stdlib.h>
static inline int malloc_trim(size_t pad) { (void)pad; return 0; }
