// A small terminal: enough of xterm for a shell and the SQLite shell, with no inline styles (a strict Content-Security-Policy forbids them).
export class MiniTerminal {
  constructor(box, label, send) {
    this.box = box; this.send = send; this.cols = 80; this.rows = 24; this.decoder = new TextDecoder();
    this.view = document.createElement("pre"); this.view.className = "view"; this.view.setAttribute("role", "log"); this.view.setAttribute("aria-live", "off"); this.view.setAttribute("aria-label", label);
    this.probe = document.createElement("span"); this.probe.className = "probe"; this.probe.textContent = "M".repeat(50);
    this.keys = document.createElement("textarea"); this.keys.className = "keys";
    for (const [name, value] of Object.entries({ "aria-label": label + "の入力", "aria-describedby": "keys", autocapitalize: "off", autocomplete: "off", autocorrect: "off", spellcheck: "false", inputmode: "email", rows: "1" })) this.keys.setAttribute(name, value);
    box.append(this.view, this.probe, this.keys);
    box.addEventListener("click", () => { if (!String(getSelection())) this.keys.focus({ preventScroll: true }); });
    this.listen(); this.reset();
  }
  reset() { this.lines = [""]; this.row = 0; this.col = 0; this.pending = ""; this.draw(); }
  size() {
    const cell = this.probe.getBoundingClientRect(), width = cell.width / 50, height = cell.height;
    if (!width) return false;
    this.cols = Math.max(20, Math.floor((this.view.clientWidth - 13) / width)); this.rows = Math.max(4, Math.floor((this.box.clientHeight - 12) / height));
    return true;
  }
  // ---- keyboard. The field always holds one space so that phones report Backspace.
  listen() {
    const field = this.keys, named = { Enter: "\r", Tab: "\t", Escape: "\x1b", ArrowUp: "\x1b[A", ArrowDown: "\x1b[B", ArrowRight: "\x1b[C", ArrowLeft: "\x1b[D", Home: "\x1b[H", End: "\x1b[F", Delete: "\x1b[3~", Backspace: "\x7f" };
    const refill = () => { field.value = " "; field.setSelectionRange(1, 1); };
    // iOS turns ' into a curly quote, which SQL does not accept.
    const straight = text => text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\r?\n/g, "\r");
    field.addEventListener("focus", refill);
    // Text still being converted by a Japanese keyboard stays in the field until it is settled.
    let composing = false;
    field.addEventListener("compositionstart", () => { composing = true; });
    field.addEventListener("compositionupdate", event => { this.draft = event.data; this.draw(); });
    field.addEventListener("keydown", event => {
      if (composing || event.isComposing || event.keyCode === 229 || event.metaKey || event.altKey) return;
      let data = named[event.key];
      if (event.key === "Tab" && event.shiftKey) return;
      if (event.ctrlKey) { if (!/^[a-z]$/i.test(event.key)) return; data = String.fromCharCode(event.key.toLowerCase().charCodeAt(0) - 96); }
      if (data) { event.preventDefault(); this.send(data); }
    });
    field.addEventListener("input", event => {
      if (composing || event.isComposing || event.inputType === "insertCompositionText") return;
      if (!field.value) this.send("\x7f"); else if (field.value.length > 1) this.send(straight(field.value.slice(field.value[0] === " " ? 1 : 0)));
      refill();
    });
    field.addEventListener("compositionend", () => { composing = false; this.draft = ""; this.draw(); this.send(straight(field.value.replace(/^ /, ""))); refill(); });
  }
  // ---- screen
  write(bytes) {
    let text = this.pending + this.decoder.decode(bytes, { stream: true }); this.pending = "";
    for (let i = 0; i < text.length;) {
      if (text[i] === "\x1b") {
        const match = /^\x1b(?:\[([?>]?)([\d;]*)([@-~])|\][^\x07]*\x07|[()][A-Z0-9]|[^[\]()])/.exec(text.slice(i, i + 200));
        if (!match) { this.pending = text.slice(i); break; }
        if (match[3] && !match[1]) this.escape(match[3], match[2].split(";").map(Number));
        i += match[0].length;
      } else this.put(text[i++]);
    }
    this.draw();
  }
  get top() { return Math.max(0, this.lines.length - this.rows); }
  move(row) { this.row = Math.max(0, row); while (this.lines.length <= this.row) this.lines.push(""); }
  put(c) {
    if (c === "\r") this.col = 0;
    else if (c === "\n") { if (this.col >= this.cols) this.col = this.cols - 1; this.move(this.row + 1); }
    else if (c === "\b") this.col = Math.max(0, Math.min(this.col, this.cols - 1) - 1);
    else if (c === "\t") this.col = Math.min(this.cols - 1, (this.col & ~7) + 8);
    else if (c >= " " && c !== "\x7f") {
      if (this.col >= this.cols) { this.col = 0; this.move(this.row + 1); }
      const line = this.lines[this.row].padEnd(this.col); this.lines[this.row] = line.slice(0, this.col) + c + line.slice(this.col + 1); this.col++;
    }
    if (this.lines.length > 600) { const cut = this.lines.length - 500; this.lines.splice(0, cut); this.row -= cut; }
  }
  escape(code, [a = 0, b = 0]) {
    const n = a || 1, line = this.lines[this.row], col = Math.min(this.col, this.cols - 1);
    if (code === "A") this.move(Math.max(this.top, this.row - n));
    else if (code === "B") this.move(this.row + n);
    else if (code === "C") this.col = Math.min(this.cols - 1, col + n);
    else if (code === "D") this.col = Math.max(0, col - n);
    else if (code === "G") this.col = n - 1;
    else if (code === "H") { const top = this.top; this.move(top + n - 1); this.col = Math.max(0, b - 1); }
    else if (code === "K") this.lines[this.row] = a === 0 ? line.slice(0, col) : a === 1 ? " ".repeat(col + 1) + line.slice(col + 1) : "";
    else if (code === "P") this.lines[this.row] = line.slice(0, col) + line.slice(col + n);
    else if (code === "@") this.lines[this.row] = line.slice(0, col).padEnd(col) + " ".repeat(n) + line.slice(col);
    else if (code === "J") { if (a >= 2) { this.lines = [""]; this.row = this.col = 0; } else { this.lines[this.row] = line.slice(0, col); this.lines.length = this.row + 1; } }
    else if (code === "n" && a === 6) this.send(`\x1b[${this.row - this.top + 1};${col + 1}R`);
  }
  draw() {
    if (this.frame) return;
    this.frame = setTimeout(() => {
      this.frame = 0;
      const line = this.lines[this.row] ?? "", cursor = document.createElement("span"), col = Math.min(this.col, this.cols - 1);
      cursor.className = "cursor"; cursor.textContent = line[col] ?? " ";
      const before = [...this.lines.slice(0, this.row), line.slice(0, col).padEnd(col)].join("\n"), after = [line.slice(col + 1), ...this.lines.slice(this.row + 1)].join("\n");
      const draft = document.createElement("u"); draft.textContent = this.draft ?? "";
      this.view.replaceChildren(before, draft, cursor, after); this.view.scrollTop = this.view.scrollHeight;
    }, 16);
  }
  text() { return this.lines.join("\n"); }
}
