// A tiny kernel: files, terminals, locks and a process table. It runs on the page; every process is a Worker of its own.
// A process asks for something with a message and stops until the answer arrives (process.js). No shared memory anywhere.
const NOENT = 44, BADF = 8, EXIST = 20, NOTEMPTY = 55, INVAL = 28;
const text = value => new TextEncoder().encode(value);

export class Terminal { // line editing as in a real tty: input is handed over a line at a time
  constructor(kernel, show) { Object.assign(this, { kernel, show, line: [], ready: [], readers: [], foreground: 0 }); }
  write(bytes) { const out = []; for (const b of bytes) { if (b === 10) out.push(13); out.push(b); } this.show(new Uint8Array(out)); }
  input(bytes) {
    for (const b of bytes) {
      if (b === 3) { this.show(text("^C\r\n")); this.line = []; if (this.foreground) this.kernel.kill(this.foreground, 130); else { this.ready.push(10); this.serve(); } }
      else if (b === 127 || b === 8) { if (this.line.length) { while (this.line.length && (this.line.pop() & 0xc0) === 0x80); this.show(text("\b \b")); } }
      else if (b === 13 || b === 10) { this.show(text("\r\n")); this.ready.push(...this.line, 10); this.line = []; this.serve(); }
      else if (b >= 32) { this.line.push(b); this.show(new Uint8Array([b])); }
    }
  }
  read(pid, size) { return new Promise(resolve => { this.readers.push({ pid, size, resolve }); this.serve(); }); }
  serve() { while (this.ready.length && this.readers.length) { const { size, resolve } = this.readers.shift(); const end = this.ready.indexOf(10) + 1; resolve(new Uint8Array(this.ready.splice(0, Math.min(size, end)))); } }
}

export class Kernel {
  files = new Map(); processes = new Map(); nextPid = 1; nextInode = 1; programs = {}; onchange = () => {};
  write(path, contents) { this.files.set(path, this.node(typeof contents === "string" ? text(contents) : contents)); }
  node(data = new Uint8Array(0), directory = false) { return { data, size: data.length, directory, inode: this.nextInode++, owner: null, queue: [] }; }
  read(path) { const f = this.files.get(path); return f && new TextDecoder().decode(f.data.subarray(0, f.size)); }

  spawn(args, terminal, output, parent = 0) {
    const program = this.programs[args[0]]; if (!program) return -1;
    const pid = this.nextPid++, worker = new Worker(new URL("process.js", import.meta.url), { type: "module" });
    const process = { pid, parent, args, terminal, worker, state: "run", fds: [], waiters: [], started: performance.now() };
    process.exited = new Promise(resolve => { process.finish = resolve; });
    for (let fd = 0; fd < 3; fd++) process.fds[fd] = { terminal };
    if (output) process.fds[1] = this.open(output, { create: true, truncate: true });
    this.processes.set(pid, process);
    worker.onmessage = async ({ data: [id, call, ...rest] }) => {
      process.state = call;
      const reply = this[`sys_${call}`](process, ...rest); this.onchange();
      const answer = await reply;
      if (this.processes.has(pid)) { process.state = "run"; worker.postMessage([id, answer]); }
      this.onchange();
    };
    worker.onerror = event => { terminal.write(text(`${args[0]}: ${event.message}\n`)); this.kill(pid, 134); };
    worker.postMessage({ program, args });
    this.onchange();
    return pid;
  }
  kill(pid, code = 137) {
    const process = this.processes.get(pid); if (!process) return false;
    process.worker.terminate(); this.processes.delete(pid);
    process.terminal.readers = process.terminal.readers.filter(r => r.pid !== pid);
    for (const file of process.fds) if (file?.node) this.unlock(file.node, file);
    process.finish(code); this.onchange();
    return true;
  }
  // Switches the machine off: every Worker ends and nobody is told.
  stop() { for (const { worker } of this.processes.values()) worker.terminate(); this.processes.clear(); }
  open(path, { create, truncate, exclusive, append } = {}) {
    let node = this.files.get(path);
    if (node && exclusive) return EXIST;
    if (!node) { if (!create) return NOENT; this.files.set(path, node = this.node()); }
    if (truncate) node.size = 0;
    return { node, path, at: 0, append };
  }
  unlock(node, file) { node.queue = node.queue.filter(w => w.file !== file); if (node.owner !== file) return; const next = node.queue.shift(); node.owner = next?.file ?? null; next?.resolve(0); }

  // System calls. A call that has to wait returns a promise that somebody else's call settles.
  sys_exit(p, code) { this.kill(p.pid, code); }
  sys_read(p, fd, size, at) {
    const file = p.fds[fd]; if (!file) return BADF;
    if (file.terminal) return file.terminal.read(p.pid, size);
    const from = at ?? file.at, bytes = file.node.data.slice(from, Math.min(from + size, file.node.size));
    if (at === undefined) file.at += bytes.length;
    return bytes;
  }
  sys_write(p, fd, bytes, at) {
    const file = p.fds[fd]; if (!file) return BADF;
    if (file.terminal) { file.terminal.write(bytes); return 0; }
    const { node } = file, from = at ?? (file.append ? node.size : file.at), end = from + bytes.length;
    if (end > node.data.length) { const grown = new Uint8Array(Math.max(end, node.data.length * 2)); grown.set(node.data.subarray(0, node.size)); node.data = grown; }
    if (from > node.size) node.data.fill(0, node.size, from);
    node.data.set(bytes, from); node.size = Math.max(node.size, end); if (at === undefined) file.at = end;
    return 0;
  }
  sys_open(p, path, flags) {
    const file = path === "/" ? { node: this.node(undefined, true), path, at: 0 } : this.open(path, flags);
    if (typeof file === "number") return file;
    let fd = 4; while (p.fds[fd]) fd++;
    p.fds[fd] = file; return { fd };
  }
  sys_close(p, fd) { const file = p.fds[fd]; if (!file) return BADF; if (file.node) this.unlock(file.node, file); p.fds[fd] = undefined; return 0; }
  sys_seek(p, fd, offset, whence) { const f = p.fds[fd]; if (!f?.node) return 70; const at = offset + (whence === 0 ? 0 : whence === 1 ? f.at : f.node.size); if (at < 0) return INVAL; f.at = at; return { at }; }
  sys_stat(p, target) { const f = typeof target === "number" ? p.fds[target] : { node: target === "/" ? this.node(undefined, true) : this.files.get(target) }; return f?.terminal ? { type: 2, size: 0, inode: 0 } : f?.node ? { type: f.node.directory ? 3 : 4, size: f.node.size, inode: f.node.inode } : NOENT; }
  sys_truncate(p, fd, size) { const { node } = p.fds[fd]; if (size > node.data.length) { const grown = new Uint8Array(size); grown.set(node.data.subarray(0, node.size)); node.data = grown; } if (size > node.size) node.data.fill(0, node.size, size); node.size = size; return 0; }
  sys_list() { return [...this.files.keys()].filter(path => path.lastIndexOf("/") === 0).map(path => path.slice(1)); }
  sys_mkdir(p, path) { const old = this.files.get(path); if (old) { old.tried = { pid: p.pid, at: performance.now() }; return EXIST; } this.files.set(path, Object.assign(this.node(undefined, true), { maker: p.pid })); return 0; }
  sys_unlink(p, path) { if ([...this.files.keys()].some(k => k.startsWith(path + "/"))) return NOTEMPTY; return this.files.delete(path) ? 0 : NOENT; }
  sys_spawn(p, args, output, foreground) { const pid = this.spawn(args, p.terminal, output, p.pid); if (pid > 0 && foreground) p.terminal.foreground = pid; return pid; }
  async sys_wait(p, pid) { const child = this.processes.get(pid); const code = child ? await child.exited : 0; p.terminal.foreground = 0; return code; }
  sys_kill(p, pid) { return this.kill(pid) ? 0 : 1; }
  sys_sleep(p, ms) { return new Promise(resolve => setTimeout(resolve, ms, 0)); }
  sys_ps() { return text("PID  STATE  COMMAND\n" + [...this.processes.values()].map(p => `${String(p.pid).padEnd(4)} ${p.state.padEnd(6)} ${p.args.join(" ")}\n`).join("")); }
  sys_flock(p, fd, exclusive) {
    const file = p.fds[fd], node = file?.node; if (!node) return BADF;
    if (!exclusive) { this.unlock(node, file); return 0; }
    if (!node.owner || node.owner === file) { node.owner = file; return 0; }
    return new Promise(resolve => node.queue.push({ file, resolve }));
  }
}
