// WASI has no processes started through a shell; the SQLite shell only needs these for commands we do not offer.
#include <stdio.h>
static inline FILE *popen(const char *c, const char *m) { (void)c; (void)m; return NULL; }
static inline int pclose(FILE *f) { (void)f; return -1; }
static inline int gethostname(char *name, unsigned long size) { snprintf(name, size, "tiny-os"); return 0; }
