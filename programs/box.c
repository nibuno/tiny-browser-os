// One binary, many small programs: argv[0] picks one. Plain C on WASI, plus five calls of our own kernel ("os").
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <dirent.h>
#include <sys/file.h>
#define OS(name) __attribute__((import_module("os"), import_name(#name)))
OS(spawn) int os_spawn(const char *args, int length, const char *output, int output_length, int foreground);
OS(wait) int os_wait(int pid);
OS(kill) int os_kill(int pid);
OS(ps) int os_ps(char *buffer, int size);
OS(flock) int os_flock(int fd, int exclusive);

static int sh(void) {
  char line[512];
  for (;;) {
    printf("$ "); fflush(stdout);
    if (!fgets(line, sizeof line, stdin)) return 0;
    char args[512], *output = "", *word; int length = 0, background = 0, count = 0;
    for (word = strtok(line, " \n"); word; word = strtok(NULL, " \n")) {
      if (!strcmp(word, "&")) { background = 1; continue; }
      if (!strcmp(word, ">")) { output = strtok(NULL, " \n"); if (!output) output = ""; continue; }
      strcpy(args + length, word); length += strlen(word) + 1; count++;
    }
    if (!count) continue;
    if (!strcmp(args, "exit")) return 0;
    int pid = os_spawn(args, length, output, strlen(output), !background);
    if (pid < 0) printf("%s: not found\n", args);
    else if (background) printf("[%d]\n", pid);
    else { int code = os_wait(pid); if (code) printf("exit %d\n", code); }
  }
}

// The critical section of the lesson: take the lock, read the stock, wait for Enter, write it back.
static int buy(int locked) {
  int fd = open("/seats", O_RDWR), left = 0; char text[16] = "";
  if (fd < 0) { perror("/seats"); return 1; }
  if (locked) { printf("asking for the lock\n"); fflush(stdout); os_flock(fd, 1); }
  read(fd, text, sizeof text - 1); left = atoi(text);
  printf("%d left. Press Enter to buy 2. ", left); fflush(stdout); fgets(text, sizeof text, stdin);
  if (left < 2) { printf("sold out\n"); return 1; }
  lseek(fd, 0, SEEK_SET); dprintf(fd, "%d \n", left - 2); printf("bought 2\n");
  return 0;
}

int main(int argc, char **argv) {
  const char *name = argv[0]; char buffer[4096]; int n;
  if (!strcmp(name, "sh")) return sh();
  if (!strcmp(name, "echo")) { for (int i = 1; i < argc; i++) printf("%s%s", argv[i], i + 1 < argc ? " " : ""); printf("\n"); return 0; }
  if (!strcmp(name, "cat")) {
    int fd = argc > 1 ? open(argv[1], O_RDONLY) : 0; if (fd < 0) { perror(argv[1]); return 1; }
    while ((n = read(fd, buffer, sizeof buffer)) > 0) write(1, buffer, n);
    return 0;
  }
  if (!strcmp(name, "ls")) { DIR *d = opendir("/"); struct dirent *e; while (d && (e = readdir(d))) printf("%s\n", e->d_name); return 0; }
  if (!strcmp(name, "ps")) { n = os_ps(buffer, sizeof buffer); fwrite(buffer, 1, n, stdout); return 0; }
  if (!strcmp(name, "kill")) return argc > 1 && os_kill(atoi(argv[1])) ? 1 : 0;
  if (!strcmp(name, "sleep")) return sleep(argc > 1 ? atoi(argv[1]) : 1);
  if (!strcmp(name, "spin")) for (volatile unsigned long i = 0;; i++) {}
  if (!strcmp(name, "buy")) return buy(argc > 1 && !strcmp(argv[1], "--lock"));
  fprintf(stderr, "%s: not found\n", name); return 127;
}
