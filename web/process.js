// One process: a WebAssembly program with its own memory. JSPI turns "send a message, wait for the answer" into a blocking call.
let next = 0; const pending = new Map();
const call = (...message) => new Promise(resolve => { pending.set(++next, resolve); postMessage([next, ...message]); });
onmessage = ({ data }) => { if (Array.isArray(data)) { pending.get(data[0])(data[1]); pending.delete(data[0]); } else run(data); };

async function run({ program, args }) {
  let memory; const view = () => new DataView(memory.buffer), bytes = (at, size) => new Uint8Array(memory.buffer, at, size);
  const string = (at, size) => new TextDecoder().decode(bytes(at, size)), path = (at, size) => "/" + string(at, size).replace(/^[./]+/, "").replace(/\/$/, "");
  const list = args.map(a => new TextEncoder().encode(a + "\0")), u32 = (at, value) => view().setUint32(at, value, true), u64 = (at, value) => view().setBigUint64(at, BigInt(value), true);
  const vectors = (at, count) => Array.from({ length: count }, (_, i) => [view().getUint32(at + i * 8, true), view().getUint32(at + i * 8 + 4, true)]);
  const stat = (at, s) => { if (typeof s === "number") return s; bytes(at, 64).fill(0); u64(at + 8, s.inode); view().setUint8(at + 16, s.type); u64(at + 24, 1); u64(at + 32, s.size); return 0; };
  const read = async (fd, at, count, result, offset) => {
    let total = 0;
    for (const [to, size] of vectors(at, count)) { if (!size) continue; const got = await call("read", fd, size, offset === undefined ? undefined : Number(offset) + total); if (typeof got === "number") return got; bytes(to, size).set(got); total += got.length; if (got.length < size) break; }
    u32(result, total); return 0;
  };
  const write = async (fd, at, count, result, offset) => {
    const parts = vectors(at, count).map(([from, size]) => bytes(from, size).slice()), all = new Uint8Array(await new Blob(parts).arrayBuffer());
    const error = await call("write", fd, all, offset === undefined ? undefined : Number(offset)); u32(result, all.length); return error;
  };
  const blocking = { // every one of these may stop the program for as long as the kernel likes
    fd_read: (fd, at, n, r) => read(fd, at, n, r), fd_pread: (fd, at, n, offset, r) => read(fd, at, n, r, offset),
    fd_write: (fd, at, n, r) => write(fd, at, n, r), fd_pwrite: (fd, at, n, offset, r) => write(fd, at, n, r, offset),
    path_open: async (_, __, at, size, flags, ___, ____, fdflags, r) => { const got = await call("open", path(at, size), { create: !!(flags & 1), exclusive: !!(flags & 4), truncate: !!(flags & 8), append: !!(fdflags & 1) }); if (typeof got === "number") return got; u32(r, got.fd); return 0; },
    fd_close: fd => call("close", fd),
    fd_seek: async (fd, offset, whence, r) => { const got = await call("seek", fd, Number(offset), whence); if (typeof got === "number") return got; u64(r, got.at); return 0; },
    fd_fdstat_get: async (fd, r) => { const s = fd === 3 ? { type: 3 } : await call("stat", fd); if (typeof s === "number") return 8; bytes(r, 24).fill(0); view().setUint8(r, s.type); const rights = s.type === 2 ? 0x1fffffdbn : 0x1fffffffn; u64(r + 8, rights); u64(r + 16, rights); return 0; },
    fd_filestat_get: async (fd, r) => stat(r, await call("stat", fd)), path_filestat_get: async (_, __, at, size, r) => stat(r, await call("stat", path(at, size))),
    fd_filestat_set_size: (fd, size) => call("truncate", fd, Number(size)),
    path_create_directory: (_, at, size) => call("mkdir", path(at, size)), path_remove_directory: (_, at, size) => call("unlink", path(at, size)), path_unlink_file: (_, at, size) => call("unlink", path(at, size)),
    fd_readdir: async (fd, at, size, cookie, r) => {
      const names = await call("list"); let used = 0;
      for (let i = Number(cookie); i < names.length && used < size; i++) {
        const name = new TextEncoder().encode(names[i]), entry = new Uint8Array(24 + name.length), v = new DataView(entry.buffer);
        v.setBigUint64(0, BigInt(i + 1), true); v.setBigUint64(8, BigInt(i + 1), true); v.setUint32(16, name.length, true); v.setUint8(20, 4); entry.set(name, 24);
        const part = entry.subarray(0, size - used); bytes(at + used, part.length).set(part); used += part.length;
      }
      u32(r, used); return 0;
    },
    poll_oneoff: async (at, events, count, r) => {
      let least = Infinity, clock = 0;
      for (let i = 0; i < count; i++) { const base = at + i * 48; if (view().getUint8(base + 8) !== 0) continue; let ms = Number(view().getBigUint64(base + 24, true)) / 1e6; if (view().getUint16(base + 40, true) & 1) ms -= view().getUint32(base + 16, true) === 0 ? Date.now() : performance.now(); if (ms < least) { least = ms; clock = i; } }
      if (least !== Infinity) await new Promise(done => setTimeout(done, Math.max(0, least)));
      bytes(events, 32).fill(0); view().setBigUint64(events, view().getBigUint64(at + clock * 48, true), true); u32(r, 1); return 0;
    },
    proc_exit: async code => { await call("exit", code); await new Promise(() => {}); },
  };
  const nothing = () => 0; // memory is the disk, so there is nothing to flush
  const direct = {
    fd_sync: nothing, fd_datasync: nothing, fd_fdstat_set_flags: nothing, path_filestat_set_times: nothing, fd_filestat_set_times: nothing,
    args_sizes_get: (count, size) => { u32(count, list.length); u32(size, list.reduce((n, a) => n + a.length, 0)); return 0; },
    args_get: (pointers, at) => { for (const a of list) { u32(pointers, at); bytes(at, a.length).set(a); pointers += 4; at += a.length; } return 0; },
    environ_sizes_get: (count, size) => { u32(count, 0); u32(size, 0); return 0; }, environ_get: () => 0,
    clock_time_get: (id, _, r) => { u64(r, Math.round((id === 0 ? Date.now() : performance.now()) * 1e6)); return 0; },
    random_get: (at, size) => { crypto.getRandomValues(bytes(at, size)); return 0; },
    fd_prestat_get: (fd, r) => { if (fd !== 3) return 8; u32(r, 0); u32(r + 4, 1); return 0; }, fd_prestat_dir_name: (_, at) => { bytes(at, 1)[0] = 47; return 0; },
  };
  const os = {
    spawn: async (at, size, out, outSize, foreground) => call("spawn", string(at, size).split("\0").slice(0, -1), outSize ? path(out, outSize) : "", !!foreground),
    wait: pid => call("wait", pid), kill: pid => call("kill", pid), flock: (fd, exclusive) => call("flock", fd, !!exclusive),
    ps: async (at, size) => { const all = (await call("ps")).subarray(0, size); bytes(at, all.length).set(all); return all.length; },
  };
  const suspending = calls => Object.fromEntries(Object.entries(calls).map(([name, f]) => [name, new WebAssembly.Suspending(f)]));
  // Anything a program asks for that is missing answers "not supported" (58) instead of failing to start.
  const missing = Object.fromEntries(WebAssembly.Module.imports(program).filter(i => i.module === "wasi_snapshot_preview1").map(i => [i.name, () => 58]));
  const { exports } = await WebAssembly.instantiate(program, { wasi_snapshot_preview1: { ...missing, ...direct, ...suspending(blocking) }, os: suspending(os) });
  memory = exports.memory;
  try { await WebAssembly.promising(exports._start)(); await call("exit", 0); } catch (error) { setTimeout(() => { throw error; }); }
}
