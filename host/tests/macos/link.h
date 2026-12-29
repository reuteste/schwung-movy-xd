/* glibc's link.h, as far as schwung's chain host uses it: it asks a module's
 * load address for its log, and takes a refusal. */
#pragma once
struct link_map { unsigned long l_addr; char *l_name; };
#define RTLD_DI_LINKMAP 2
static inline int dlinfo(void *handle, int request, void *out) { (void)handle; (void)request; (void)out; return -1; }
