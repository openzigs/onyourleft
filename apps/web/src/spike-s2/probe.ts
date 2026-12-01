// SPDX-License-Identifier: AGPL-3.0-or-later
// THROWAWAY SPIKE CODE for #1760 (spike S2). Branch spike/issue-1760-s2-probe only; never merged.
//
// Runs every row of spike S2 that needs no tap, prints each result as one
// `S2PROBE {json}` console line (Capacitor's debug build copies console lines
// to the app's stdout, which `xcrun devicectl device process launch --console`
// reads), and shows them on the page. The rows that need a person are buttons.
//
// ⚠️ Privacy: no address, coordinate or sensor value is printed. ICE
// candidates are reduced to a class; the LAN target, the instance and the
// routing leg's end points come from build-time variables that are not
// committed (VITE_SPIKE_S2_LAN, VITE_SPIKE_S2_INSTANCE, VITE_SPIKE_S2_LEG).

import { onOrigin, poseAssetUrl } from '../camera/pose-runtime';
import { POSE_MODEL_FILE } from '../camera/pose-files';
import { poseWorker } from '../camera/pose-estimator';
import { PUBLISHED_BASEMAP_URL } from '../map/basemap';
import { PUBLISHED_TERRAIN_URL } from '../terrain/config';
import { PUBLISHED_ROUTING_GRAPH_URL } from '../routing/browser-graph';
import { loadBrowserRouter } from '../routing/valhalla-browser-provider';
import { MENU_MUSIC_FILE } from '../shell/menu-music';

const env = import.meta.env as unknown as Record<string, string | undefined>;
const LAN = env.VITE_SPIKE_S2_LAN ?? '';
const INSTANCE = env.VITE_SPIKE_S2_INSTANCE ?? '';
const LEG = env.VITE_SPIKE_S2_LEG ?? '';

interface CapacitorLike {
  getPlatform?: () => string;
  isNativePlatform?: () => boolean;
  nativePromise?: (plugin: string, method: string, options: unknown) => Promise<unknown>;
}
const capacitor = (globalThis as unknown as { Capacitor?: CapacitorLike }).Capacitor;

const results: Record<string, unknown> = {};
const out = document.getElementById('out');
const statusLine = document.getElementById('status');

function emit(row: string, value: unknown): void {
  results[row] = value;
  console.log(`S2PROBE ${JSON.stringify({ row, value })}`);
  if (out !== null) out.textContent = JSON.stringify(results, null, 2);
}

async function step(row: string, run: () => unknown): Promise<void> {
  try {
    emit(row, await run());
  } catch (error) {
    const named = error as { name?: string; message?: string };
    emit(row, `ERROR ${named.name ?? ''}: ${named.message ?? String(error)}`);
  }
}

function within<T>(ms: number, promise: Promise<T>, what: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      setTimeout(() => {
        reject(new Error(`${what}: no answer in ${String(ms)} ms`));
      }, ms);
    }),
  ]);
}

function classify(address: string): string {
  if (address.endsWith('.local')) return 'mdns-.local';
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(address);
  if (v4 !== null) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
      return 'ipv4-private-literal';
    }
    if (a === 169 && b === 254) return 'ipv4-link-local-literal';
    if (a === 100 && b >= 64 && b <= 127) return 'ipv4-cgnat-literal';
    if (a === 0) return 'ipv4-zero';
    return 'ipv4-public-literal';
  }
  const low = address.toLowerCase();
  if (low.includes(':')) {
    if (low.startsWith('fe80')) return 'ipv6-link-local-literal';
    if (low.startsWith('fc') || low.startsWith('fd')) return 'ipv6-ula-literal';
    return 'ipv6-global-literal';
  }
  return 'other-name';
}

/** Gathers host candidates with no ICE server, as the side link does, and counts them by class. */
async function gather(): Promise<Record<string, number>> {
  const peer = new RTCPeerConnection({ iceServers: [] });
  peer.createDataChannel('probe');
  const counts: Record<string, number> = {};
  const done = new Promise<void>((resolve) => {
    peer.onicecandidate = (event) => {
      if (event.candidate === null) {
        resolve();
        return;
      }
      const fields = event.candidate.candidate.split(' ');
      const protocol = (fields[2] ?? '?').toLowerCase();
      const address = fields[4] ?? '';
      const typeAt = fields.indexOf('typ');
      const type = typeAt >= 0 ? (fields[typeAt + 1] ?? '?') : '?';
      const key = `${protocol}/${type}/${classify(address)}`;
      counts[key] = (counts[key] ?? 0) + 1;
    };
  });
  await peer.setLocalDescription(await peer.createOffer());
  await within(8000, done, 'ICE gathering').catch(() => {
    counts['gathering-incomplete-after-8s'] = 1;
  });
  peer.close();
  return counts;
}

async function rangeRead(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { Range: 'bytes=0-126' } });
  const bytes = (await response.arrayBuffer()).byteLength;
  return {
    status: response.status,
    bytes,
    contentRangeReadable: response.headers.get('content-range') !== null,
  };
}

async function jpegOfGrey(): Promise<ArrayBuffer> {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no 2d context');
  context.fillStyle = '#808080';
  context.fillRect(0, 0, 256, 256);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', 0.8);
  });
  if (blob === null) throw new Error('toBlob gave nothing');
  return blob.arrayBuffer();
}

async function automatic(): Promise<void> {
  await step('meta.when', () => new Date().toISOString());
  await step('meta.capacitor', () =>
    capacitor === undefined
      ? 'no Capacitor global'
      : `platform=${capacitor.getPlatform?.() ?? '?'} native=${String(capacitor.isNativePlatform?.())}`,
  );

  // Row 1 and row 2, the page.
  await step('r1.page', () => ({
    'location.origin': location.origin,
    'location.href': location.href,
    'location.protocol': location.protocol,
    isSecureContext: window.isSecureContext,
    'document.domain': document.domain,
  }));
  await step('r2.page-url-parser', () => {
    const model = poseAssetUrl(POSE_MODEL_FILE, import.meta.env.BASE_URL, location.origin);
    return {
      poseAssetUrl: model,
      'new URL(capacitor://localhost/pose/a.wasm).origin': new URL(
        'capacitor://localhost/pose/a.wasm',
      ).origin,
      'new URL(poseAssetUrl).origin': new URL(model).origin,
      'onOrigin(poseAssetUrl, location.origin)': onOrigin(model, location.origin),
      'onOrigin(other-scheme://h/x)': onOrigin('other-scheme://h/x', location.origin),
      'onOrigin(capacitor://elsewhere/x)': onOrigin('capacitor://elsewhere/x', location.origin),
      'onOrigin(https://cdn.jsdelivr.net/x)': onOrigin('https://cdn.jsdelivr.net/x', location.origin),
    };
  });
  await step('r2.module-worker', () =>
    within(
      10000,
      new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./origin-worker.ts', import.meta.url), {
          type: 'module',
        });
        worker.onmessage = (event) => {
          resolve(event.data);
          worker.terminate();
        };
        worker.onerror = (event) => {
          reject(new Error(event.message || 'worker error'));
        };
      }),
      'module worker',
    ),
  );
  await step('r2.blob-worker', () =>
    within(
      5000,
      new Promise((resolve, reject) => {
        const source = 'postMessage([self.location.origin, self.location.href.slice(0, 25)])';
        const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
        worker.onmessage = (event) => {
          resolve(event.data);
          worker.terminate();
        };
        worker.onerror = (event) => {
          reject(new Error(event.message || 'worker error'));
        };
      }),
      'blob worker',
    ),
  );

  // Row 3.
  await step('r3.x25519', async () => {
    const a = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
    const b = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
    const bits = await crypto.subtle.deriveBits({ name: 'X25519', public: b.publicKey }, a.privateKey, 256);
    const raw = await crypto.subtle.exportKey('raw', a.publicKey);
    return `ok: derived ${String(bits.byteLength)} bytes, raw public key ${String(raw.byteLength)} bytes`;
  });
  await step('r3.ed25519', async () => {
    const key = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const data = new TextEncoder().encode('S2 probe');
    const one = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key.privateKey, data));
    const two = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key.privateKey, data));
    const same = one.length === two.length && one.every((byte, at) => byte === two[at]);
    const verified = await crypto.subtle.verify({ name: 'Ed25519' }, key.publicKey, one, data);
    return { verify: verified, signatureBytes: one.length, twoSignaturesOfOneMessageIdentical: same };
  });
  await step('r3.aes-gcm+hkdf', async () => {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: crypto.getRandomValues(new Uint8Array(12)) },
      key,
      new Uint8Array(16),
    );
    const ikm = await crypto.subtle.importKey('raw', new Uint8Array(32), 'HKDF', false, ['deriveBits']);
    const okm = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new Uint8Array(0) },
      ikm,
      256,
    );
    return `ok: AES-GCM ${String(sealed.byteLength)} bytes, HKDF ${String(okm.byteLength)} bytes`;
  });

  // Row 4.
  await step('r4.storage', async () => {
    if (navigator.storage === undefined) return 'navigator.storage missing';
    const persisted = await navigator.storage.persist();
    const after = await navigator.storage.persisted();
    const estimate = await navigator.storage.estimate();
    return {
      'persist()': persisted,
      'persisted()': after,
      quotaMB: Math.round((estimate.quota ?? 0) / 1e6),
      usageMB: Math.round((estimate.usage ?? 0) / 1e6),
    };
  });
  await step('r4.indexeddb', () =>
    new Promise((resolve, reject) => {
      const open = indexedDB.open('spike-s2-probe', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('s');
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('s', 'readwrite');
        tx.objectStore('s').put('v', 'k');
        tx.oncomplete = () => {
          const read = db.transaction('s').objectStore('s').get('k');
          read.onsuccess = () => {
            db.close();
            resolve(`write committed, read back ${String(read.result)}`);
          };
        };
        tx.onerror = () => {
          reject(tx.error ?? new Error('tx error'));
        };
      };
      open.onerror = () => {
        reject(open.error ?? new Error('open error'));
      };
    }),
  );

  // Row 5.
  await step('r5.service-worker', async () => {
    const container = (navigator as { serviceWorker?: ServiceWorkerContainer }).serviceWorker;
    if (container === undefined) return { 'serviceWorker in navigator': 'serviceWorker' in navigator, container: 'undefined' };
    try {
      const registration = await within(8000, container.register('sw.js', { scope: './' }), 'register');
      const scope = registration.scope;
      await registration.unregister();
      return { container: 'present', register: `registered, scope ${scope}, then unregistered` };
    } catch (error) {
      const named = error as { name?: string; message?: string };
      return { container: 'present', register: `refused: ${named.name ?? ''}: ${named.message ?? ''}` };
    }
  });

  // Row 6, the part that needs no account.
  await step('r6.instance-cors-fetch', async () => {
    if (INSTANCE === '') return 'not configured';
    const response = await within(10000, fetch(`${INSTANCE}/v1/instance/keys`), 'instance fetch');
    const body: unknown = await response.json();
    return {
      status: response.status,
      json: typeof body === 'object' && body !== null ? 'parsed an object' : typeof body,
    };
  });
  await step('r6.instance-wss-nonexistent-room', () => {
    if (INSTANCE === '') return 'not configured';
    const url = `${INSTANCE.replace(/^https:/, 'wss:')}/v1/rooms/spike-s2-no-such-room/socket`;
    return within(
      10000,
      new Promise((resolve) => {
        const socket = new WebSocket(url);
        let opened = false;
        socket.onopen = () => {
          opened = true;
        };
        socket.onclose = (event) => {
          resolve({ opened, closeCode: event.code });
        };
      }),
      'wss',
    );
  });

  // Row 7, the part that needs no prompt.
  await step('r7.media-devices', async () => {
    const devices = navigator.mediaDevices;
    if (devices === undefined) return 'navigator.mediaDevices missing';
    const listed = await devices.enumerateDevices();
    const kinds: Record<string, number> = {};
    for (const device of listed) kinds[device.kind] = (kinds[device.kind] ?? 0) + 1;
    return { getUserMedia: typeof devices.getUserMedia, enumerateDevicesBeforePermission: kinds };
  });

  // Row 8, camera closed.
  await step('r8.ice-camera-closed', gather);

  // Row 9: the real pose worker, on one grey JPEG.
  await step('r9.pose-worker', async () => {
    const started = performance.now();
    const worker = poseWorker() as unknown as Worker;
    const picture = await jpegOfGrey();
    const reply = await within(
      60000,
      new Promise<unknown>((resolve, reject) => {
        worker.onmessage = (event: MessageEvent) => {
          resolve(event.data);
        };
        worker.onerror = (event) => {
          reject(new Error(event.message || 'worker error'));
        };
        worker.postMessage({ id: 1, picture }, [picture]);
      }),
      'pose worker',
    );
    worker.terminate();
    const data = reply as { kind?: string; values?: readonly number[] };
    return {
      kind: data.kind,
      landmarkValues: data.values?.length,
      ms: Math.round(performance.now() - started),
    };
  });

  // Extras from the revision block.
  await step('x.basemap-range', () => rangeRead(PUBLISHED_BASEMAP_URL));
  await step('x.terrain-range', () => rangeRead(PUBLISHED_TERRAIN_URL));
  await step('x.routing-manifest', async () => {
    const response = await fetch(PUBLISHED_ROUTING_GRAPH_URL);
    return { status: response.status, bytes: (await response.arrayBuffer()).byteLength };
  });
  await step('x.audio-codecs', () => {
    const probe = document.createElement('audio');
    return {
      'audio/ogg; codecs="vorbis"': probe.canPlayType('audio/ogg; codecs="vorbis"'),
      'audio/ogg; codecs="opus"': probe.canPlayType('audio/ogg; codecs="opus"'),
      'audio/ogg': probe.canPlayType('audio/ogg'),
      'audio/mpeg': probe.canPlayType('audio/mpeg'),
      'audio/mp4; codecs="mp4a.40.2"': probe.canPlayType('audio/mp4; codecs="mp4a.40.2"'),
    };
  });
  await step('x.menu-music-element', () =>
    within(
      10000,
      new Promise((resolve) => {
        const element = new Audio();
        element.preload = 'auto';
        element.onloadedmetadata = () => {
          resolve(`metadata loaded, duration ${element.duration.toFixed(1)} s`);
        };
        element.onerror = () => {
          resolve(`error code ${String(element.error?.code)}: ${element.error?.message ?? ''}`);
        };
        element.src = MENU_MUSIC_FILE;
        element.load();
      }),
      'menu music metadata',
    ),
  );
  await step('x.autoplay-without-gesture', async () => {
    const element = new Audio(MENU_MUSIC_FILE);
    element.volume = 0;
    try {
      await within(5000, element.play(), 'play');
      element.pause();
      return 'play() resolved with no gesture';
    } catch (error) {
      const named = error as { name?: string; message?: string };
      return `play() rejected: ${named.name ?? ''}: ${named.message ?? ''}`;
    }
  });
  await step('x.audiocontext-at-load', () => {
    const context = new AudioContext();
    const state = context.state;
    void context.close();
    return state;
  });
  await step('x.decode-menu-music', async () => {
    const context = new AudioContext();
    try {
      const buffer = await context.decodeAudioData(await (await fetch(MENU_MUSIC_FILE)).arrayBuffer());
      return `decoded ${buffer.duration.toFixed(1)} s`;
    } finally {
      void context.close();
    }
  });
  await step('x.gamepad-api', () => ({
    getGamepads: typeof navigator.getGamepads,
    padsNow: navigator.getGamepads().filter((pad) => pad !== null).length,
  }));
  await step('x.webgl2', () => {
    const gl = document.createElement('canvas').getContext('webgl2');
    return gl === null ? 'no webgl2' : { maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number };
  });
  await step('x.valhalla-one-leg', async () => {
    const points = LEG.split(',').map(Number);
    if (points.length !== 4 || points.some((n) => !Number.isFinite(n))) return 'not configured';
    const [lat1, lon1, lat2, lon2] = points as [number, number, number, number];
    const started = performance.now();
    const router = await loadBrowserRouter({ manifestUrl: PUBLISHED_ROUTING_GRAPH_URL } as never);
    const loaded = performance.now();
    const result = await within(
      120000,
      router.route(
        {
          costing: 'bicycle',
          costing_options: { bicycle: { bicycle_type: 'road' } },
          locations: [
            { lat: lat1, lon: lon1 },
            { lat: lat2, lon: lon2 },
          ],
        },
        { signal: new AbortController().signal },
      ),
      'valhalla leg',
    );
    const done = performance.now();
    router.cancel();
    return {
      routed: true,
      lengthKm: Math.round(result.native.trip.summary.length * 10) / 10,
      startMs: Math.round(loaded - started),
      legMs: Math.round(done - loaded),
    };
  });

  // §8 item 11: an `http:` fetch from the `capacitor:` page to a public host
  // (ours), so the local-network gate plays no part in the answer.
  await step('r11.page-fetch-public-http', async () => {
    const started = performance.now();
    try {
      const response = await within(
        20000,
        fetch(PUBLISHED_ROUTING_GRAPH_URL.replace(/^https:/, 'http:')),
        'http fetch',
      );
      return { status: response.status, redirected: response.redirected, url: response.url.slice(0, 8) };
    } catch (error) {
      const named = error as { name?: string; message?: string };
      return `${named.name ?? ''}: ${named.message ?? ''} after ${String(Math.round(performance.now() - started))} ms`;
    }
  });

  // Row 10 last: the first local-network request is what shows the prompt.
  await step('r10.capacitorhttp-lan', async () => {
    if (LAN === '') return 'not configured';
    if (capacitor?.nativePromise === undefined) return 'no Capacitor.nativePromise';
    const reply = (await within(
      20000,
      capacitor.nativePromise('CapacitorHttp', 'request', {
        url: `${LAN}/ping?via=capacitorhttp`,
        method: 'GET',
      }),
      'CapacitorHttp',
    )) as { status?: number; data?: unknown };
    return { status: reply.status, data: reply.data };
  });
  await step('r10.page-fetch-lan', async () => {
    if (LAN === '') return 'not configured';
    const response = await within(20000, fetch(`${LAN}/ping?via=fetch`), 'page fetch');
    return { status: response.status, body: await response.text() };
  });
}

function owner(): void {
  document.getElementById('camera')?.addEventListener('click', () => {
    void step('owner.r7-r8.camera', async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      const settings = stream.getVideoTracks()[0]?.getSettings();
      const candidates = await gather();
      for (const track of stream.getTracks()) track.stop();
      return {
        opened: true,
        width: settings?.width,
        height: settings?.height,
        iceWithCameraOpen: candidates,
      };
    });
  });
  document.getElementById('music')?.addEventListener('click', () => {
    void step('owner.music-with-gesture', async () => {
      const element = new Audio(MENU_MUSIC_FILE);
      await element.play();
      setTimeout(() => {
        element.pause();
      }, 8000);
      return 'play() resolved after a tap: listen for 8 s, and whether the rider’s own music kept playing';
    });
  });
  document.getElementById('pads')?.addEventListener('click', () => {
    void step('owner.gamepads', () =>
      navigator
        .getGamepads()
        .filter((pad) => pad !== null)
        .map((pad) => ({ mapping: pad.mapping, buttons: pad.buttons.length, axes: pad.axes.length })),
    );
  });
}

owner();
void automatic().then(() => {
  console.log('S2PROBE-DONE');
  if (statusLine !== null) statusLine.textContent = 'Automatic rows done. The owner rows are the buttons.';
});
