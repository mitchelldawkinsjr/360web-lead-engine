#!/usr/bin/env node
// The disposable sandbox browser host (SITE-QA-AND-ZIP-SAFETY.md §5–§6).
//
// One JSON request on stdin ({ chromium, files }), one JSON answer on stdout.
// The export is served from memory by a loopback server that is also
// Chromium's only proxy, so every request the delivered pages make lands here
// and anything but the export itself is refused: no egress. Chromium is driven
// over --remote-debugging-pipe (no debugging port, no dependency) and keeps its
// own sandbox. capture.mjs owns the time and memory limits.

import { spawn } from 'node:child_process';
import http from 'node:http';
import { inflateSync } from 'node:zlib';

import { contentType, QA_BUDGET, QA_VIEWPORTS } from '../../qa-rules.mjs';

const ORIGIN_HOST = 'qa.invalid';
const COMMAND_TIMEOUT_MS = 10000;
const SETTLE_MS = 250; // lets progressive enhancement run after load

// Pixel check for a blank capture: false when every pixel equals the first.
// Chromium writes 8-bit, non-interlaced RGB or RGBA.
function isNonBlank(png) {
  const width = png.readUInt32BE(16);
  const bpp = png[25] === 6 ? 4 : 3;
  const idat = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  let previous = Buffer.alloc(stride);
  let first;
  for (let at = 0; at < raw.length; at += stride + 1) {
    const filter = raw[at];
    const line = Buffer.from(raw.subarray(at + 1, at + 1 + stride));
    for (let i = 0; i < stride; i += 1) {
      const a = i < bpp ? 0 : line[i - bpp];
      const b = previous[i];
      const c = i < bpp ? 0 : previous[i - bpp];
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c)
        ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      line[i] += [0, a, b, (a + b) >> 1, paeth][filter];
    }
    first ??= line.subarray(0, bpp);
    for (let i = 0; i < stride; i += bpp) if (!line.subarray(i, i + bpp).equals(first)) return true;
    previous = line;
  }
  return false;
}

function serveExport(files) {
  const server = http.createServer((request, response) => {
    // Proxy requests carry absolute URLs.
    const url = URL.parse(request.url);
    let name = null;
    try {
      if (url?.hostname === ORIGIN_HOST) name = decodeURIComponent(url.pathname.slice(1));
    } catch { /* malformed escape: not a file of the export */ }
    const bytes = request.method === 'GET' && name !== null ? files.get(name) : undefined;
    if (!bytes) {
      response.writeHead(url?.hostname === ORIGIN_HOST ? 404 : 403).end();
      return;
    }
    response.writeHead(200, { 'content-type': contentType(name) ?? 'application/octet-stream' }).end(bytes);
  });
  server.on('connect', (request, socket) => socket.destroy());
  server.on('upgrade', (request, socket) => socket.destroy());
  server.on('clientError', (error, socket) => socket.destroy());
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// Minimal DevTools protocol client over the pipe (NUL-separated JSON).
function connect(chrome) {
  const pending = new Map();
  const listeners = new Set();
  let nextId = 0;
  let buffered = [];

  const failAll = (error) => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  chrome.on('error', failAll);
  chrome.on('exit', (code, signal) => failAll(new Error('Chromium exited (' + (signal ?? code) + ')')));
  chrome.stdio[3].on('error', () => {});
  chrome.stdio[4].on('data', (chunk) => {
    let rest = chunk;
    for (let end = rest.indexOf(0); end >= 0; end = rest.indexOf(0)) {
      const message = JSON.parse(Buffer.concat([...buffered, rest.subarray(0, end)]).toString('utf8'));
      buffered = [];
      rest = rest.subarray(end + 1);
      if (message.id === undefined) {
        for (const listener of listeners) listener(message);
        continue;
      }
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) waiter?.reject(new Error(message.error.message));
      else waiter?.resolve(message.result);
    }
    if (rest.length) buffered.push(rest);
  });

  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(method + ' timed out'));
    }, COMMAND_TIMEOUT_MS);
    pending.set(id, {
      resolve: (value) => { clearTimeout(timer); resolve(value); },
      reject: (error) => { clearTimeout(timer); reject(error); }
    });
    chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
  return { send, listeners };
}

async function captureOne({ send, listeners }, page, viewportName) {
  const viewport = QA_VIEWPORTS[viewportName];
  const { browserContextId } = await send('Target.createBrowserContext');
  let listener;
  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    let jsError = false;
    let loaded;
    const load = new Promise((resolve) => { loaded = resolve; });
    listener = (message) => {
      if (message.sessionId !== sessionId) return;
      if (message.method === 'Runtime.exceptionThrown') jsError = true;
      if (message.method === 'Page.loadEventFired') loaded(true);
    };
    listeners.add(listener);
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', {
      ...viewport, deviceScaleFactor: 1, mobile: viewportName === 'mobile'
    }, sessionId);

    let timer;
    const budget = new Promise((resolve) => { timer = setTimeout(resolve, QA_BUDGET.pageLoadMaxMs, false); });
    send('Page.navigate', { url: 'http://' + ORIGIN_HOST + '/' + page.split('/').map(encodeURIComponent).join('/') }, sessionId)
      .catch(() => {});
    const inTime = await Promise.race([load, budget]);
    clearTimeout(timer);
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));

    const { cssContentSize } = await send('Page.getLayoutMetrics', {}, sessionId);
    const { data } = await send('Page.captureScreenshot', {
      format: 'png', clip: { x: 0, y: 0, ...viewport, scale: 1 }
    }, sessionId);
    return {
      page,
      viewport: viewportName,
      bytes_base64: data,
      non_blank: isNonBlank(Buffer.from(data, 'base64')),
      horizontal_overflow: cssContentSize.width > viewport.width,
      page_timeout: !inTime,
      js_error: jsError
    };
  } finally {
    listeners.delete(listener);
    await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  }
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const files = new Map(request.files.map((file) => [file.path, Buffer.from(file.bytes_base64, 'base64')]));
  const server = await serveExport(files);
  const chrome = spawn(request.chromium, [
    '--headless=new',
    '--remote-debugging-pipe',
    '--proxy-server=http://127.0.0.1:' + server.address().port,
    '--proxy-bypass-list=<-loopback>', // loopback goes through the proxy too
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--user-data-dir=' + process.env.HOME + '/profile',
    '--js-flags=--max-old-space-size=256',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-sync',
    '--disable-breakpad',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--password-store=basic',
    '--use-mock-keychain'
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  let stderr = ''; // the tail explains a launch failure (e.g. a sandbox refusal)
  chrome.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-500); });

  try {
    const client = connect(chrome);
    const { product } = await client.send('Browser.getVersion');
    const screenshots = [];
    for (const page of request.files.map((file) => file.path).filter((name) => /\.html?$/i.test(name)).sort()) {
      for (const viewport of Object.keys(QA_VIEWPORTS)) {
        // A page that cannot be captured is left out; the job reports it as
        // screenshot_missing, which fails the pass.
        const shot = await captureOne(client, page, viewport).catch(() => null);
        if (shot) screenshots.push(shot);
      }
    }
    return { ok: true, evidence: { browser: product, screenshots } };
  } catch (error) {
    throw new Error(error.message + (stderr ? ': ' + stderr.trim() : ''));
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    server.closeAllConnections();
  }
}

main()
  .catch((error) => ({ ok: false, detail: error?.message ?? 'capture failed' }))
  .then((answer) => process.stdout.write(JSON.stringify(answer), () => process.exit(0)));
