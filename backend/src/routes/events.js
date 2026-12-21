import express from 'express';
import eventEmitter from '../services/events.js';

const router = express.Router();

/**
 * How often the server proves the stream is alive. Sent as a real event, not
 * an SSE comment, because EventSource never shows comments to the page: the
 * phone uses these pings to notice a stream that died silently (a phone that
 * was asleep, or a dropped mobile connection) and reconnect.
 */
export const PING_INTERVAL_MS = 20000;

/**
 * SSE endpoint for real-time updates
 * GET /api/events
 *
 * Establishes a Server-Sent Events connection that pushes change notifications
 * to the client when data is modified by other users.
 */
router.get('/', (req, res) => {
  // Set SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  // Handle CORS if needed
  res.setHeader('Access-Control-Allow-Origin', '*');
  // Never let a proxy or the service worker buffer this stream
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  // Find dead phones sooner than the operating system's default of hours, so
  // the server stops writing events into connections nobody is reading.
  req.socket.setKeepAlive?.(true, 30000);
  req.socket.setNoDelay?.(true);

  // Tell EventSource how long to wait before its own reconnect attempt
  res.write('retry: 3000\n\n');
  res.write(': connected\n\n');

  // Register this client
  eventEmitter.addClient(res);

  // A ping right away tells the phone the stream works end to end, then
  // one every PING_INTERVAL_MS keeps proxies from closing an idle stream.
  const ping = () => res.write(`event: ping\ndata: ${Date.now()}\n\n`);
  ping();
  const heartbeatInterval = setInterval(() => {
    try {
      ping();
    } catch (error) {
      console.error('Error sending heartbeat:', error);
      clearInterval(heartbeatInterval);
      eventEmitter.removeClient(res);
    }
  }, PING_INTERVAL_MS);

  // Clean up on client disconnect
  req.on('close', () => {
    clearInterval(heartbeatInterval);
    eventEmitter.removeClient(res);
    res.end();
  });

  // Handle errors
  res.on('error', (error) => {
    console.error('SSE connection error:', error);
    clearInterval(heartbeatInterval);
    eventEmitter.removeClient(res);
  });
});

export default router;
