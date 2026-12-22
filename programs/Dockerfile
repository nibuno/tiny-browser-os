FROM alpine:3.24 AS build
RUN apk add --no-cache clang lld wasi-libc wasi-compiler-rt
COPY box.c compat.h /
RUN clang --target=wasm32-wasip1 --sysroot=/usr/share/wasi-sysroot -Os -s /box.c -o /box.wasm; ls -l /box.wasm
# The official SQLite shell, unchanged. Locking uses its own "unix-dotfile" scheme: a lock is a directory next to the database.
ADD https://sqlite.org/2026/sqlite-amalgamation-3550000.zip /sqlite.zip
RUN echo "c3408626159420e3096ff78825648787eb92e3e1250ecbae1ea096cfeb1fd782  /sqlite.zip" | sha256sum -c && mkdir /s && unzip -j -q /sqlite.zip -d /s && cd /s && ls && clang --target=wasm32-wasip1 --sysroot=/usr/share/wasi-sysroot -Os -s \
 -DSQLITE_THREADSAFE=0 -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_OMIT_WAL -DSQLITE_DEFAULT_UNIX_VFS='"unix-dotfile"' -DSQLITE_NOHAVE_SYSTEM -DSQLITE_OMIT_POPEN -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_GETPID -D_WASI_EMULATED_PROCESS_CLOCKS -DHAVE_USLEEP=1 -include /compat.h \
 shell.c sqlite3.c -lwasi-emulated-signal -lwasi-emulated-getpid -lwasi-emulated-process-clocks -o /sqlite3.wasm 2>&1 | grep -E "error|undefined" | head -30; test -s /sqlite3.wasm; ls -l /*.wasm
FROM scratch
COPY --from=build /*.wasm /
