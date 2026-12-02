// A guest-side weak link in user space, the same on every machine (no tc).
// The guest is forced through a local TURN server (coturn). A UDP proxy sits
// between the guest and that server and shapes only the guest's side:
// download rate (token bucket with a bounded queue), one-way delay plus
// jitter, random loss, and optional timed drops or rate swings.
import dgram from 'node:dgram';
import {spawn, execFileSync} from 'node:child_process';

export function ensureCoturn() {
  try { execFileSync('which', ['turnserver'], {stdio: 'ignore'}); return; } catch {}
  execFileSync('sudo', ['-n', 'apt-get', 'install', '-y', '-qq', 'coturn'], {stdio: 'inherit', timeout: 300000});
}

export async function startTurn({port = 3478, user = 'marmalade', pass = 'weaklink'} = {}) {
  ensureCoturn();
  const child = spawn('turnserver', ['-n', '--listening-ip=127.0.0.1', '--relay-ip=127.0.0.1',
    '--listening-port=' + port, '--min-port=49160', '--max-port=49460', '--lt-cred-mech', '--realm=marmalade',
    '--user=' + user + ':' + pass, '--no-tls', '--no-dtls', '--no-cli', '--allow-loopback-peers',
    '--no-multicast-peers', '--log-file=stdout', '--simple-log', '--total-quota=0', '--user-quota=0',
    '--max-bps=0', '--bps-capacity=0'], {stdio: ['ignore', 'pipe', 'pipe']});
  let log = '';
  child.stdout.on('data', d => { log += d; if (log.length > 20000) log = log.slice(-10000); });
  child.stderr.on('data', d => { log += d; });
  await new Promise(r => setTimeout(r, 800));
  if (child.exitCode != null) throw new Error('turnserver exited: ' + log.slice(-800));
  return {port, user, pass, stop: () => { try { child.kill('SIGKILL'); } catch {} }, log: () => log};
}

// profile: {downKbps, upKbps, rttMs, jitterMs, loss, queueMs, schedule: [{at, downKbps?, loss?, drop?}]}
export function startShaper(turnPort, profile, listenPort = 3479) {
  const sock = dgram.createSocket('udp4');
  let closed = false;
  const safe = fn => { if (!closed) try { fn(); } catch {} };
  const clients = new Map();
  const stats = {downBytes: 0, downDropped: 0, upBytes: 0, startedAt: Date.now()};
  let p = {...profile};
  const base = {...profile};
  const timers = [];
  const t0 = Date.now();
  for (const step of profile.schedule || []) {
    timers.push(setTimeout(() => { p = {...base, ...step}; }, step.at));
  }
  const oneWay = () => Math.max(0, p.rttMs / 2 + (Math.random() * 2 - 1) * (p.jitterMs || 0));
  // Download direction: token bucket. Packets wait for tokens; a queue past
  // queueMs at the current rate is dropped (tail drop), like a real modem.
  const down = {q: [], bytes: 0, tokens: 0, last: Date.now(), timer: null};
  function pump() {
    down.timer = null;
    const now = Date.now();
    const rate = (p.drop ? 0 : p.downKbps) / 8; // bytes per ms
    down.tokens = Math.min(down.tokens + (now - down.last) * rate, 16 * 1500 + rate * 20);
    down.last = now;
    while (down.q.length && down.tokens >= down.q[0].msg.length) {
      const {msg, to} = down.q.shift();
      down.bytes -= msg.length; down.tokens -= msg.length;
      stats.downBytes += msg.length;
      // Delay preserves order approximately; jitter can reorder, as on air.
      setTimeout(() => safe(() => sock.send(msg, to.port, to.address)), oneWay());
    }
    if (down.q.length) down.timer = setTimeout(pump, 2);
  }
  function downlink(msg, to) {
    if (p.drop || Math.random() < (p.loss || 0)) { stats.downDropped++; return; }
    const rate = Math.max(1, p.downKbps / 8);
    if (down.bytes + msg.length > rate * (p.queueMs || 200)) { stats.downDropped++; return; }
    down.q.push({msg, to}); down.bytes += msg.length;
    if (!down.timer) pump();
  }
  sock.on('message', (msg, rinfo) => {
    const key = rinfo.address + ':' + rinfo.port;
    let c = clients.get(key);
    if (!c) {
      const up = dgram.createSocket('udp4');
      c = {up};
      up.on('message', m => downlink(m, rinfo));
      up.bind(0, '127.0.0.1');
      clients.set(key, c);
    }
    if (p.drop || Math.random() < (p.loss || 0)) return;
    stats.upBytes += msg.length;
    setTimeout(() => safe(() => c.up.send(msg, turnPort, '127.0.0.1')), oneWay());
  });
  return new Promise(resolve => sock.bind(listenPort, '127.0.0.1', () => resolve({
    port: listenPort, stats, profile: () => p,
    stop: () => { closed = true; for (const t of timers) clearTimeout(t); for (const c of clients.values()) try { c.up.close(); } catch {} try { sock.close(); } catch {} }
  })));
}

// sessionStorage values that make a page use only this relay.
export function relayInit({port, user, pass}) {
  return {url: 'turn:127.0.0.1:' + port + '?transport=udp', user, pass};
}
