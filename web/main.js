// The page: two terminals, a list of processes, and lessons that offer one step at a time.
import { Kernel, Terminal } from "./kernel.js";
import { MiniTerminal } from "./terminal.js";
const $ = id => document.getElementById(id), encoder = new TextEncoder(), decoder = new TextDecoder();
const A = 0, B = 1, BUY = "UPDATE seats SET n = n - 2 WHERE n >= 2;";

// A step: {who, lines, sees, from?, needs?, note}. note is shown once `sees` holds for what that terminal (`from`, or `who`) printed.
// needs: the terminals that must still run the lesson's program.
const waitsForLock = () => at(B).some(p => p.state === "flock"), waitsForSqlite = () => !left.length && at(B).some(p => p.args[0] === "sqlite3" && p.state !== "read") && kernel.files.has("/shop.db.lock") && performance.now() - quiet > 600 && !PROMPT.test(screens[B].text());
const LESSONS = [
  { name: "ロックなし", file: "/seats", lead: "残り2枚の席を、AとBが2枚ずつ買います。在庫はファイル /seats にあります。", steps: [
    { who: A, lines: ["buy"], sees: /2 left/, note: "Aは残り2枚を読みました。まだ書き込んでいません。" },
    { who: B, lines: ["buy"], sees: /2 left/, note: "Bも残り2枚を読みました。" },
    { who: A, lines: [""], needs: [A], sees: /bought 2/, note: "Aが2枚買いました。" },
    { who: B, lines: [""], needs: [B], sees: /bought 2/, note: "Bも2枚買えました。2枚の席が4枚売れています。" },
  ] },
  { name: "ロックあり", file: "/seats", lead: "今度は、残りを読む前に /seats をロックします。", steps: [
    { who: A, lines: ["buy --lock"], sees: /2 left/, note: "Aはロックを取り、残り2枚を読みました。" },
    { who: B, lines: ["buy --lock"], sees: waitsForLock, note: "Aがロックを持っているので、カーネルはBに返事をしません。Bは止まっています。" },
    { who: A, lines: [""], needs: [A, B], from: B, sees: /0 left/, note: "Aが終わってロックを手放すと、Bが動きだしました。Bが読んだ残りは0枚です。" },
    { who: B, lines: [""], needs: [B], sees: /sold out/, note: "Bは売り切れです。売れたのは2枚だけです。" },
  ] },
  { name: "SQLite", file: "/shop.db", lead: "SQLite の公式シェルを2つ動かし、1つのデータベースを使います。", steps: [
    { who: A, lines: ["sqlite3 shop.db", "CREATE TABLE seats(n INT); INSERT INTO seats VALUES (2);"], sees: () => idle(A) && kernel.files.get("/shop.db")?.size > 0, note: "Aは、残り2枚のテーブルを作りました。" },
    { who: A, lines: ["BEGIN IMMEDIATE; " + BUY], sees: () => idle(A) && kernel.files.has("/shop.db.lock"), note: "Aは2枚を引きました。まだ COMMIT していません。" },
    { who: B, lines: ["sqlite3 shop.db", ".timeout 3600000", BUY + " SELECT changes() AS changed;"], sees: waitsForSqlite, note: "Bは、Aのトランザクションが終わるのを待っています。" },
    { who: A, lines: ["COMMIT;"], needs: [A, B], from: B, sees: /changed[^]*\b0\b/, note: "Bの更新は0行でした。残りが0枚になっていたからです。" },
  ] },
  { name: "無限ループ", file: "/seats", rows: 3, lead: "終わらないプログラムを動かしたまま、別の端末を使います。", steps: [
    { who: A, lines: ["spin &", "spin &"], sees: () => at(A).filter(p => p.args[0] === "spin").length === 2, note: "無限ループが2つ動いています。" },
    { who: B, lines: ["ps"], sees: /spin\n[^]*spin\n/, note: "Bはすぐに応答しました。プロセスごとに別の Worker で動くからです。ループは「最初に戻す」で止まります。" },
  ] },
];
const ASTRAY = "手順と違う結果になりました。「最初に戻す」でやり直せます。";
const PROMPT = /(\$|>) +$/, /* erased text leaves spaces */ STATES = { run: "実行中", read: "入力待ち", flock: "ロック待ち", wait: "子プロセス待ち", sleep: "スリープ中" };

let kernel, terminals, heard, left = [], quiet = 0, lesson = 0, step = 0, busy = false, late, drawing = 0, ending, drawn = [], programs = {};
const screens = ["A", "B"].map((name, i) => new MiniTerminal($("t" + i), "端末 " + name, data => { quiet = performance.now(); terminals?.[i].input(encoder.encode(data)); }));
const at = i => [...kernel.processes.values()].filter(p => p.terminal === terminals[i]);
const idle = i => !left.length && heard[i] && performance.now() - quiet > 150 && PROMPT.test(screens[i].text());

function boot() {
  kernel?.stop(); clearTimeout(late);
  const mine = kernel = new Kernel();
  Object.assign(kernel, { programs, onchange: () => { if (mine === kernel) redraw(); } });
  kernel.write("/seats", "2\n");
  heard = ["", ""]; left = []; step = 0; busy = false;
  terminals = screens.map((screen, i) => {
    screen.reset(); screen.size();
    const terminal = new Terminal(mine, bytes => { if (mine !== kernel) return; screen.write(bytes); heard[i] += decoder.decode(bytes).replaceAll("\r", ""); quiet = performance.now(); });
    return terminal;
  });
  for (const terminal of terminals) { // a shell that ends is started again
    const login = () => { if (mine === kernel) mine.processes.get(mine.spawn(["sh"], terminal)).exited.then(login); };
    login();
  }
  arrange(); redraw();
}

// What the kernel knows, drawn as it is: each process with its state, the lesson's file, and who has or wants its lock.
function show() {
  drawing = 0;
  const { file } = LESSONS[lesson], node = kernel.files.get(file), mark = kernel.files.get(file + ".lock"); // SQLite's lock is a directory beside the file
  const side = pid => terminals.indexOf(kernel.processes.get(pid)?.terminal), of = entry => [...kernel.processes.values()].find(p => p.fds.includes(entry))?.pid;
  const retries = mark?.tried && performance.now() - mark.tried.at < 400 ? mark.tried.pid : 0;
  const owner = mark ? side(mark.maker) : node?.owner ? side(of(node.owner)) : -1, waiting = mark ? [side(retries)] : (node?.queue ?? []).map(w => side(of(w.file)));
  for (const i of [A, B]) {
    const rows = at(i).map(p => {
      const row = document.createElement("li"), held = p.state === "flock" || p.pid === retries;
      row.className = p.state === "wait" ? "parent" : held ? "held" : p.state === "read" || p.state === "sleep" ? "" : "run";
      for (const [tag, text] of [["span", p.pid], ["code", p.args.join(" ")], ["span", held ? "ロック待ち" : STATES[p.state] ?? "実行中"], ["i", ""]]) row.append(Object.assign(document.createElement(tag), { textContent: text }));
      if (held) row.lastChild.className = "stripes";
      return row;
    });
    const looks = rows.map(row => row.outerHTML).join(""); // drawn only when it differs, so a reader keeps its place
    if (looks !== drawn[i]) { drawn[i] = looks; $("p" + i).replaceChildren(...rows); }
    const has = owner === i, waits = waiting.includes(i), label = document.createElement("b");
    label.textContent = "AB"[i] + (has && waits ? "が保持・待ち" : has ? "が保持" : waits ? "は待ち" : "");
    $("l" + i).className = has ? "owner" : waits ? "stripes" : ""; $("l" + i).replaceChildren(label);
  }
  $("lockname").textContent = mark && owner < 0 ? "ロック（持ち主は終了）" : "ロック";
  const seats = file === "/seats";
  $("path").textContent = file; const contents = !node ? "なし" : seats ? kernel.read(file).split("\n")[0].trim() : node.size / 1024 + " KB";
  $("contents").className = seats && contents.length < 5 ? "" : "words"; $("contents").textContent = contents;
  clearTimeout(ending); if (retries) ending = setTimeout(redraw, 450); // nobody tells the page when the retries end
}
const redraw = () => { drawing ||= requestAnimationFrame(show); };

const lines = step => step.lines.map(line => line || "Enter キー").join("\n");
// Unseen copies of every text that can appear here keep the height of the longest.
function reserve(box, texts) {
  box.querySelectorAll(".ghost").forEach(ghost => ghost.remove());
  for (const text of new Set(texts)) { const ghost = document.createElement(box.firstElementChild.tagName); ghost.className = "ghost"; ghost.setAttribute("aria-hidden", "true"); ghost.textContent = text; box.append(ghost); }
}
// The lesson's texts, and room for the longest of them.
function arrange() {
  $("machine").classList.toggle("many", LESSONS[lesson].rows > 1);
  reserve($("commands"), LESSONS[lesson].steps.map(lines));
  guide();
}
function guide(note) {
  const { steps, lead } = LESSONS[lesson], next = steps[step], after = LESSONS[lesson + 1] ?? LESSONS[0];
  [...$("lessons").children].forEach((button, i) => button.setAttribute("aria-pressed", String(i === lesson)));
  $("count").textContent = `${step} / ${steps.length}`;
  $("note").textContent = note ?? lead;
  $("next").textContent = next ? lines(next) : "";
  $("run").textContent = next ? `${"AB"[next.who]}で実行` : `「${after.name}」へ`;
}

// A step counts however it was done, with the button or by hand. Lines go in one at a time, each when the program before it is ready to read.
function feed() {
  if (!left.length) return;
  const { who, line, wait } = left[0];
  if (wait && !PROMPT.test(screens[who].text())) return;
  left.shift(); screens[who].send(line + "\r");
}
function check() {
  feed();
  const now = LESSONS[lesson].steps[step];
  if (!now) return;
  const from = now.from ?? now.who;
  if (typeof now.sees === "function" ? !now.sees() : !now.sees.test(heard[from])) return;
  clearTimeout(late); busy = false; step++; heard = ["", ""];
  guide(now.note);
}

$("run").onclick = () => {
  if (busy) return;
  const now = LESSONS[lesson].steps[step];
  if (!now) { lesson = LESSONS[lesson + 1] ? lesson + 1 : 0; return boot(); }
  if (now.needs?.some(i => !at(i).some(p => /^(buy|sqlite3)$/.test(p.args[0])))) return guide(ASTRAY);
  while (terminals[now.who].line.length) terminals[now.who].input([127]); // half-typed text would end up in front of the step
  busy = true; heard = ["", ""]; quiet = performance.now();
  $("run").textContent = "実行中…";
  left = now.lines.map(line => ({ who: now.who, line, wait: line !== "" }));
  feed();
  late = setTimeout(() => { busy = false; left = []; guide(ASTRAY); }, 5000);
};
$("reset").onclick = boot;
$("lessons").replaceChildren(...LESSONS.map(({ name }, i) => {
  const button = document.createElement("button");
  Object.assign(button, { type: "button", textContent: name, disabled: true, onclick: () => { lesson = i; boot(); } });
  return button;
}));
addEventListener("resize", () => screens.forEach(screen => screen.size()));

const load = async name => { const response = await fetch(name); if (!response.ok) throw Error(`${name}: HTTP ${response.status}`); return WebAssembly.compile(await response.arrayBuffer()); };
// Without the machine there is nothing to try.
const give = why => { for (const id of ["lessons", "count", "run", "reset", "commands", "machine", "keys"]) $(id).hidden = true; $("notes").querySelectorAll(".ghost").forEach(ghost => ghost.remove()); $("note").textContent = why; };
reserve($("notes"), [ASTRAY, ...LESSONS.flatMap(l => [l.lead, ...l.steps.map(s => s.note)])]);
arrange(); $("note").textContent = "読み込み中です。";
if (!WebAssembly.Suspending) give("このブラウザには JSPI がないため、動きません。Chrome 137、Firefox 153、Safari 27 以降で開いてください。");
else try {
  const [box, sqlite] = await Promise.all([load("box.wasm"), load("sqlite3.wasm")]);
  for (const name of ["sh", "ls", "cat", "echo", "buy", "ps", "kill", "sleep", "spin"]) programs[name] = box;
  programs.sqlite3 = sqlite;
  for (const button of document.querySelectorAll("button")) button.disabled = false;
  boot(); setInterval(check, 50);
  window.os = { get kernel() { return kernel; }, screen: i => screens[i].text(), get terminals() { return terminals; } };
} catch (error) { give("読み込めませんでした。ページを開き直してください。" + error.message); }
