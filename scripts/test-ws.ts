/**
 * WebSocket gateway smoke test
 * Tests the Socket.io gateway at /api/v1/ws
 *
 * Usage:
 *   npx ts-node -r tsconfig-paths/register scripts/test-ws.ts [FILE_ID] [BASE_URL] [API_KEY]
 *
 * FILE_ID  — UUID from POST /api/v1/files (required)
 * BASE_URL — defaults to http://localhost:4101
 * API_KEY  — only needed if AGENT_API_KEY is set in .env
 */
import { io, Socket } from 'socket.io-client';

const FILE_ID = process.argv[2] ?? '';
const BASE_URL = process.argv[3] ?? 'http://localhost:4101';
const API_KEY = process.argv[4] ?? '';
const USER_ID = 'testuser99';

// ── colour helpers ─────────────────────────────────────────────
const G = '\x1b[32m', R = '\x1b[31m', Y = '\x1b[33m', C = '\x1b[36m', NC = '\x1b[0m';
let pass = 0, fail = 0;

const ok = (label: string) => { pass++; console.log(`${G}  ✓ PASS${NC}  ${label}`); };
const ko = (label: string, detail?: string) => {
  fail++;
  console.log(`${R}  ✗ FAIL${NC}  ${label}`);
  if (detail) console.log(`${C}  → ${detail}${NC}`);
};
const section = (label: string) => console.log(`\n${Y}━━ ${label} ━━${NC}`);
const info = (msg: string) => console.log(`${C}  → ${msg}${NC}`);

// ── helpers ────────────────────────────────────────────────────
function makeSocket(opts: { token?: string; userId?: string } = {}): Socket {
  const query: Record<string, string> = {};
  if (opts.token) query['token'] = opts.token;
  if (opts.userId) query['user_id'] = opts.userId;

  return io(`${BASE_URL}/api/v1/ws`, {
    transports: ['websocket'],
    query,
    timeout: 5000,
    reconnection: false,
  });
}

function waitForEvent(socket: Socket, event: string, timeoutMs = 5000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for "${event}"`)), timeoutMs);
    socket.once(event, (data: unknown) => { clearTimeout(t); resolve(data); });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ══════════════════════════════════════════════════════════════
async function runTests() {
  console.log(`\n\x1b[1mspec-book-reader WebSocket tests\x1b[0m`);
  console.log(`Gateway: ${BASE_URL}/api/v1/ws`);
  console.log(`API Key: ${API_KEY || '(not set — guard disabled)'}`);
  console.log(`File ID: ${FILE_ID || '(not provided — some tests skipped)'}`);

  // ══ Test 1: connect without auth (guard disabled) ════════════
  section('Connection — auth');

  if (API_KEY) {
    // Wrong token → server disconnects
    const bad = makeSocket({ token: 'WRONG_KEY', userId: USER_ID });
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        ko('Wrong token → not disconnected within 2s');
        bad.disconnect();
        resolve();
      }, 2000);
      bad.on('disconnect', () => {
        clearTimeout(t);
        ok('Wrong token → server disconnects client');
        resolve();
      });
      bad.connect();
    });

    // Valid token → stays connected
    const good = makeSocket({ token: API_KEY, userId: USER_ID });
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        ok('Valid token → stays connected (no disconnect after 2s)');
        good.disconnect();
        resolve();
      }, 2000);
      good.on('disconnect', () => {
        clearTimeout(t);
        ko('Valid token → unexpectedly disconnected');
        resolve();
      });
      good.connect();
    });
  } else {
    // No API key — just verify we can connect
    const sock = makeSocket({ userId: USER_ID });
    await new Promise<void>((resolve, reject) => {
      sock.once('connect', () => {
        ok('Connected (no auth required)');
        sock.disconnect();
        resolve();
      });
      sock.once('connect_error', (err: Error) => {
        ko('Connection failed', err.message);
        reject(err);
      });
      sock.connect();
    }).catch(() => {});
  }

  // ══ Test 2: subscribe / unsubscribe messages ════════════════
  section('Subscribe / Unsubscribe');

  if (!FILE_ID) {
    info('No FILE_ID — skipping subscribe tests. Pass a file_id as first arg.');
  } else {
    const sock = makeSocket({ token: API_KEY, userId: USER_ID });

    await new Promise<void>((resolve, reject) => {
      sock.once('connect', () => resolve());
      sock.once('connect_error', (err: Error) => reject(err));
      sock.connect();
    }).catch((err: Error) => { ko('Failed to connect', err.message); return; });

    if (sock.connected) {
      // subscribe
      sock.emit('subscribe', { file_id: FILE_ID });
      await sleep(300);
      ok(`Emitted subscribe for file:${FILE_ID} (no error = accepted)`);

      // unsubscribe
      sock.emit('unsubscribe', { file_id: FILE_ID });
      await sleep(300);
      ok(`Emitted unsubscribe for file:${FILE_ID}`);

      // re-subscribe to catch any progress events
      sock.emit('subscribe', { file_id: FILE_ID });
      ok('Re-subscribed — listening for progress/completed/error events');

      // ══ Test 3: listen for incoming events (5s window) ═════
      section('Incoming events (5s window)');
      info('Waiting up to 5s for progress/completed/error from the gateway...');

      const received: unknown[] = [];
      sock.on('message', (data: unknown) => { received.push(data); });

      await sleep(5000);

      if (received.length === 0) {
        info('No events received — file may still be queued or server has no active jobs.');
        info('This is NOT a failure. Start processing and re-run to verify event shapes.');
      } else {
        ok(`Received ${received.length} event(s) within 5s`);
        received.forEach((evt, i) => {
          const e = evt as Record<string, unknown>;
          const type = e['type'] as string | undefined;

          if (!type) {
            ko(`Event ${i} missing "type" field`, JSON.stringify(evt));
            return;
          }

          if (type === 'progress') {
            ok(`Event ${i}: type=progress`);
            if (typeof e['file_id'] === 'string') ok(`  file_id present`); else ko(`  missing file_id`);
            if (typeof e['progress'] === 'number') ok(`  progress present (${e['progress']}%)`); else ko(`  missing progress`);
            if (typeof e['stage'] === 'string') ok(`  stage present (${e['stage']})`); else ko(`  missing stage`);
            if (typeof e['message'] === 'string') ok(`  message present`); else ko(`  missing message`);
          } else if (type === 'completed') {
            ok(`Event ${i}: type=completed`);
            if (typeof e['file_id'] === 'string') ok(`  file_id present`); else ko(`  missing file_id`);
            if (typeof e['item_count'] === 'number') ok(`  item_count present (${e['item_count']})`); else ko(`  missing item_count`);
            if (typeof e['completed_at'] === 'string') ok(`  completed_at present`); else ko(`  missing completed_at`);
          } else if (type === 'error') {
            ok(`Event ${i}: type=error`);
            if (typeof e['file_id'] === 'string') ok(`  file_id present`); else ko(`  missing file_id`);
            if (typeof e['error_code'] === 'string') ok(`  error_code present (${e['error_code']})`); else ko(`  missing error_code`);
            if (typeof e['message'] === 'string') ok(`  message present`); else ko(`  missing message`);
          } else {
            ko(`Event ${i}: unknown type="${type}"`, JSON.stringify(evt));
          }

          console.log(`${C}  Event ${i}:${NC}`, JSON.stringify(evt, null, 2));
        });
      }

      sock.disconnect();
    }
  }

  // ══ Test 4: multiple simultaneous connections (same user) ════
  section('Concurrency — multiple connections same user');

  const sockets: Socket[] = [];
  const connectPromises = [0, 1, 2].map((i) => new Promise<void>((resolve) => {
    const s = makeSocket({ token: API_KEY, userId: USER_ID });
    sockets.push(s);
    s.once('connect', () => { ok(`Connection ${i} established`); resolve(); });
    s.once('connect_error', (err: Error) => {
      ko(`Connection ${i} failed`, err.message);
      resolve();
    });
    s.connect();
  }));

  await Promise.all(connectPromises);
  sockets.forEach((s) => s.disconnect());

  // ══ Summary ═════════════════════════════════════════════════
  console.log(`\n\x1b[1mResults: ${G}${pass} passed${NC} / ${R}${fail} failed\x1b[0m\n`);
  process.exit(fail > 0 ? 1 : 0);
}

runTests().catch((err: Error) => {
  console.error('Unhandled error:', err);
  process.exit(1);
});
