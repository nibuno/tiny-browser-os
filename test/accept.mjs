// node test/accept.mjs <chromium|webkit> [desktop|phone] [url] : walks through every lesson and checks what the kernel promises.
// Without a url it serves web/ itself. Run `npx playwright install chromium webkit` once before.
import { chromium, webkit } from "playwright"; import assert from "node:assert"; import { spawn } from "node:child_process"; import { mkdirSync } from "node:fs"; import { fileURLToPath } from "node:url";
const [kind = "chromium", size = "desktop", given] = process.argv.slice(2), port = 8200 + process.pid % 700, url = given ?? `http://localhost:${port}/`;
const server = given ? null : spawn(process.execPath, [fileURLToPath(new URL("../serve.mjs", import.meta.url)), port]); if (server) await new Promise(done => server.stdout.once("data", done));
process.on("exit", () => server?.kill());
const shots = fileURLToPath(new URL("shots/", import.meta.url)); mkdirSync(shots, { recursive: true });
const browser = await { chromium, webkit }[kind].launch(), errors = [];
const page = await (await browser.newContext(size === "phone" ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } })).newPage();
page.on("pageerror", e => errors.push(String(e))); page.on("console", m => { if (m.type() === "error" && !/Refused to apply a stylesheet/.test(m.text())) errors.push(m.text()); }); // that one is Playwright's own, from a screenshot in WebKit
const screen = i => page.evaluate(n => os.screen(n), i), text = id => page.locator(id === "processes" ? "#machine" : "#" + id).textContent();
const until = async (what, test, ms = 9000) => { const end = Date.now() + ms; while (!await test()) { if (Date.now() > end) throw Error(`${what}\n--- A\n${await screen(0)}\n--- B\n${await screen(1)}`); await page.waitForTimeout(20); } };
const type = async (i, line) => { await page.click("#t" + i); await page.keyboard.type(line); await page.keyboard.press("Enter"); };
const fresh = async i => { await page.locator("#lessons button").nth(i).click(); for (const t of [0, 1]) await until("no prompt", async () => /\$ $/.test(await screen(t))); };
const ok = (name, more = "") => console.log(`${kind} ${size} ok ${name} ${more}`);

await page.goto(url); const begun = Date.now(); await page.waitForFunction(() => window.os, null, { timeout: 8000 }).catch(async () => { throw Error(await text("note") + " " + errors); }); await until("no prompt", async () => /\$ $/.test(await screen(0)));
assert.equal(await page.evaluate(() => crossOriginIsolated), false); ok("starts, not cross-origin isolated", `${Date.now() - begun} ms`);
// Nothing the visitor presses or reads may move from step to step.
const places = () => page.evaluate(() => ["run", "reset", "t0", "kernel", "t1"].map(id => Math.round(document.getElementById(id).getBoundingClientRect().top + scrollY)).join());
const buttons = new Set();
const names = await page.locator("#lessons button").allTextContents();
for (const [i, name] of names.entries()) {
  if (i) await page.click("#run");
  await until(name, async () => (await text("count")).startsWith("0 "));
  const placed = await places(); buttons.add(placed.split(",").slice(0, 2).join());
  const total = Number((await text("count")).split("/")[1]);
  for (let n = 1; n <= total; n++) {
    await page.click("#run");
    await until(`${name} ${n}`, async () => (await text("count")).startsWith(n + " ") || /手順と違う/.test(await text("note")), 12000);
    assert(!/手順と違う/.test(await text("note")), `${name} ${n}\n${await screen(0)}\n---\n${await screen(1)}`);
    assert.equal(await places(), placed, `${name} ${n}: the page moved`);
    await page.screenshot({ path: `${shots}${kind}-${size}-${i + 1}-${n}.png` });
  }
  ok(`lesson ${name}`, total + " steps");
}
assert.equal(buttons.size, 1, "the buttons move between lessons"); ok("nothing moves");
// While the two loops still run: how long does another program take to start, read a file and exit?
const times = await page.evaluate(async () => { const times = []; for (let i = 0; i < 11; i++) { const t = performance.now(), pid = os.kernel.spawn(["cat", "seats"], os.terminals[1]); await os.kernel.processes.get(pid).exited; times.push(performance.now() - t); } return times.sort((a, b) => a - b); });
ok("a program runs beside two endless loops", `${times[5].toFixed(1)} ms (median)`);
await fresh(1); await until("loops still listed", async () => !/spin/.test(await text("processes")));
// By hand: the lesson follows, and Ctrl-C on the owner hands the lock over.
await type(0, "buy --lock"); await until("typed step 1", async () => (await text("count")).startsWith("1 "));
await type(1, "buy --lock"); await until("typed step 2", async () => (await text("count")).startsWith("2 ")); await until("list", async () => /ロック待ち/.test(await text("processes")));
await page.waitForTimeout(500); assert(!/2 left/.test(await screen(1)), "B did not wait");
await page.click("#t0"); await page.keyboard.press("Control+c"); await until("lock not handed over", async () => /2 left/.test(await screen(1))); ok("typed by hand; a killed owner releases the lock");
await fresh(0); await type(0, "echo hello > note"); await type(1, "cat note"); await until("no shared file", async () => /\nhello\n/.test(await screen(1))); ok("both terminals share files");
// Off the script: half-typed text, a program that is gone, and a lesson that must not run ahead.
const ran = n => until(`step ${n}`, async () => (await text("count")).startsWith(n + " "), 12000);
await fresh(0); await page.click("#t0"); await page.keyboard.type("ec"); await page.click("#run"); await ran(1);
await page.click("#t0"); await page.keyboard.press("Control+c"); await page.click("#run"); await ran(2); await page.click("#run"); assert.match(await text("note"), /手順と違う/);
await fresh(2); await page.click("#run"); await ran(1); await page.click("#run"); await ran(2);
await page.click("#t1"); await page.keyboard.type("sql"); await page.waitForTimeout(1200); assert((await text("count")).startsWith("2 "), "ran ahead");
await page.click("#run"); await ran(3); await page.click("#run"); await ran(4); ok("off the script");
// What the kernel panel says: an owner that is gone, a sleeper, and a way out of the terminals with the keyboard.
await fresh(2); await page.click("#run"); await ran(1); await page.click("#run"); await ran(2); await page.click("#t0"); await page.keyboard.press("Control+c");
await until("dead owner", async () => /持ち主は終了/.test(await text("lockname"))); await type(0, "sleep 5"); await until("sleep", async () => /スリープ中/.test(await text("processes")));
if (kind === "chromium") { await page.focus("#reset"); const tag = () => page.evaluate(() => document.activeElement.tagName); for (let n = 0; n < 8 && await tag() !== "A"; n++) await page.keyboard.press("Tab"); assert.equal(await tag(), "A", "Tab is stuck in a terminal"); }
ok("panel and keyboard");
await page.click("#reset"); await until("reset", async () => !/hello/.test(await screen(1)) && /\$ $/.test(await screen(1)));
assert(!await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), "sideways scroll"); assert.deepEqual(errors, []); ok("reset, no errors"); await browser.close(); process.exit(0);
