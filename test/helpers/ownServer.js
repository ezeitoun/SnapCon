// test/helpers/ownServer.js — starts `node server.js` for a test on a free
// port and returns only once THAT process is listening.
//
// Why: the route tests picked a free port, started the server and then asked
// the port until something answered. A "free" port can be taken by another
// test's server in the moment between the pick and the start (the test files
// run side by side). The server then fails to start, and the test talks to
// the other test's server: on 2026-11-27 "normal start-up loads the queue
// store" failed once, in 250 ms, reading recovery-required from a server that
// was not its own.
//
// start(port) writes whatever names the port (config.json) and returns the
// spawned child with its stdout piped. The server prints its address when it
// listens; a child that ends first lost the port, and another port is tried.
const net = require("net");

const freePort = () => new Promise(r => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });

async function startOwnServer(start, { tries = 4, timeoutMs = 20000, pickPort = freePort } = {}) {
  const lost = [];
  for (let i = 0; i < tries; i++) {
    const port = await pickPort();
    const child = start(port);
    const up = await new Promise(resolve => {
      let out = "";
      const timer = setTimeout(() => resolve(false), timeoutMs);
      // The listener stays on afterwards, so the pipe never fills.
      child.stdout.on("data", d => { if (out.length < 65536) out += d; if (out.includes("http://localhost:" + port)) { clearTimeout(timer); resolve(true); } });
      child.once("exit", () => { clearTimeout(timer); resolve(false); });
    });
    if (up) return { port, child, lost };
    lost.push(port);
    try { child.kill("SIGKILL"); } catch {}
  }
  throw new Error("the server did not start on a free port (tried " + lost.join(", ") + ")");
}

module.exports = { startOwnServer, freePort };
