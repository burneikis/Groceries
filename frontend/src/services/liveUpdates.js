/**
 * How long the stream may stay silent before it is presumed dead. The server
 * pings every 20 seconds, so this allows one lost ping and some slack.
 */
export const STALE_AFTER_MS = 45000;
/** Back from the background after longer than this, the stream is renewed. */
export const RESUME_RECONNECT_MS = 5000;
/** How often the stream's last sign of life is checked. */
const WATCHDOG_INTERVAL_MS = 10000;

/**
 * LiveUpdatesService manages the Server-Sent Events (SSE) connection
 * for real-time synchronization of changes across multiple clients.
 *
 * On a phone the stream can die without any error: the app is suspended in
 * the background, or the mobile connection drops and leaves a half-open
 * socket. So the service also watches the server's pings, reconnects when
 * they stop, and reconnects at once when the app returns to the foreground
 * or the phone comes back online, instead of waiting out a long backoff.
 */
class LiveUpdatesService {
  constructor() {
    this.eventSource = null;
    this.reconnectTimer = null;
    this.watchdogTimer = null;
    this.reconnectAttempts = 0;
    this.maxReconnectDelay = 30000; // 30 seconds
    this.baseReconnectDelay = 1000; // 1 second
    this.onConnectionChange = null;
    this.onEvent = null;
    this.onReconnect = null;
    this.url = null;
    this.closed = false;
    this.hasConnected = false;
    this.lastSeen = 0;
    this.removeWakeListeners = null;
  }

  /**
   * Connect to the SSE endpoint
   * @param {string} url - SSE endpoint URL
   * @param {Function} onEvent - Callback for incoming events
   * @param {Function} onConnectionChange - Callback for connection state changes
   * @param {Function} [onReconnect] - Called when the stream opens again
   *   after having been lost. Events sent in the gap were missed, so this is
   *   the moment to fetch fresh data.
   */
  connect(url, onEvent, onConnectionChange, onReconnect = this.onReconnect) {
    this.onEvent = onEvent;
    this.onConnectionChange = onConnectionChange;
    this.onReconnect = onReconnect;
    this.url = url;
    this.closed = false;

    this.teardown();
    this.listenForWake();

    try {
      this.eventSource = new EventSource(url);
      this.lastSeen = Date.now();

      this.eventSource.onopen = () => {
        this.lastSeen = Date.now();
        this.reconnectAttempts = 0;
        this.onConnectionChange?.(true);
        if (this.hasConnected) this.onReconnect?.();
        this.hasConnected = true;
      };

      this.eventSource.onmessage = (event) => {
        this.lastSeen = Date.now();
        try {
          this.onEvent?.(JSON.parse(event.data));
        } catch (error) {
          console.error('[LiveUpdates] Error parsing event data:', error);
        }
      };

      this.eventSource.addEventListener?.('ping', () => {
        this.lastSeen = Date.now();
      });

      this.eventSource.onerror = () => {
        this.onConnectionChange?.(false);
        // The browser would retry on its own, which combined with our backoff
        // produced overlapping connections. Close it and own the retry.
        this.teardown();
        this.scheduleReconnect();
      };

      this.watchdogTimer = setInterval(() => this.checkAlive(), WATCHDOG_INTERVAL_MS);
    } catch (error) {
      console.error('[LiveUpdates] Failed to create EventSource:', error);
      this.scheduleReconnect();
    }
  }

  /** Reconnect if the stream has gone quiet for too long. */
  checkAlive() {
    if (this.closed || !this.eventSource) return;
    if (Date.now() - this.lastSeen > STALE_AFTER_MS) {
      console.warn('[LiveUpdates] No ping from the server, reconnecting');
      this.onConnectionChange?.(false);
      this.reconnectNow();
    }
  }

  /**
   * Drop any backoff and connect now, unless a healthy stream is open.
   * @param {boolean} [force] - Reconnect even if the stream looks open
   */
  reconnectNow(force = true) {
    if (this.closed || !this.url) return;
    if (!force && this.isConnected() && Date.now() - this.lastSeen <= STALE_AFTER_MS) return;
    this.reconnectAttempts = 0;
    this.connect(this.url, this.onEvent, this.onConnectionChange, this.onReconnect);
  }

  /**
   * Reconnect promptly when the phone comes back online or the app returns
   * to the foreground. Timers do not run while iOS has the app suspended,
   * so the stream may have died long ago without anything noticing.
   */
  listenForWake() {
    if (this.removeWakeListeners || typeof window === 'undefined') return;

    let hiddenAt = null;
    // After time offline the old stream may look open but be dead, and
    // events sent meanwhile were lost either way: start a fresh one.
    const onOnline = () => this.reconnectNow(true);
    const onVisible = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      // iOS usually drops the stream of an app it suspends, often without
      // telling the page. After more than a few seconds away, start afresh.
      const awayFor = hiddenAt == null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      this.reconnectNow(awayFor > RESUME_RECONNECT_MS);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onVisible);
    document.addEventListener('visibilitychange', onVisible);

    this.removeWakeListeners = () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
      this.removeWakeListeners = null;
    };
  }

  /** Close the current EventSource and cancel any pending reconnect. */
  teardown() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.eventSource) {
      this.eventSource.onopen = null;
      this.eventSource.onmessage = null;
      this.eventSource.onerror = null;
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  /**
   * Schedule a reconnect with exponential backoff: 1s, 2s, 4s ... 30s max,
   * with some jitter so phones that lost the server together do not all
   * come back in the same instant.
   */
  scheduleReconnect() {
    if (this.closed || this.reconnectTimer) return;

    const delay = Math.min(
      this.baseReconnectDelay * 2 ** this.reconnectAttempts,
      this.maxReconnectDelay
    ) * (0.8 + Math.random() * 0.4);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnectAttempts++;
      this.connect(this.url, this.onEvent, this.onConnectionChange, this.onReconnect);
    }, delay);
  }

  /**
   * Disconnect from the SSE endpoint
   */
  disconnect() {
    this.closed = true;
    this.teardown();
    this.removeWakeListeners?.();
    this.onConnectionChange?.(false);
    this.reconnectAttempts = 0;
  }

  /**
   * Check if currently connected
   * @returns {boolean}
   */
  isConnected() {
    return this.eventSource !== null && this.eventSource.readyState === EventSource.OPEN;
  }
}

export default LiveUpdatesService;
