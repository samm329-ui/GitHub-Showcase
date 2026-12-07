/**
 * Visible waiting.
 *
 * Long waits (a Groq 429 Retry-After, a TTS model load) used to be a single
 * log line followed by silence, which makes a healthy pipeline look hung. On
 * a real terminal the wait now draws an in-place countdown; when the output is
 * piped (run.log, CI) it emits one line every half minute instead of a line
 * per tick.
 */

export type WaitStream = {
  write(chunk: string): unknown;
  isTTY?: boolean;
};

export type WaitOptions = {
  /** Human label, e.g. `groq rate limited (429), attempt 1/3`. */
  label: string;
  /** One-shot logger for the start line and piped updates. */
  log: (line: string) => void;
  /** Injectable sleep for tests; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
  /** Where the in-place countdown is drawn. Defaults to process.stderr. */
  stream?: WaitStream;
  /** Countdown refresh on a TTY. Defaults to 1000ms. */
  tickMs?: number;
  /** Line interval when not a TTY. Defaults to 30000ms. */
  silentTickMs?: number;
};

const defaultSleep = (ms: number) =>
  new Promise<void>(resolve => setTimeout(resolve, ms));

/** `75s`, `5m 12s` - for one-shot log lines. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, "0")}s` : `${seconds}s`;
}

/** `5:12` - for the ticking countdown. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * Sleep `ms` while showing how much is left. One start line is always logged;
 * a TTY then gets an in-place countdown, anything else gets a line every
 * `silentTickMs`.
 */
export async function waitWithCountdown(ms: number, options: WaitOptions): Promise<void> {
  if (!(ms > 0)) return;
  const sleep = options.sleep ?? defaultSleep;
  const stream = options.stream ?? process.stderr;
  const tickMs = Math.max(50, options.tickMs ?? 1000);
  const silentTickMs = Math.max(tickMs, options.silentTickMs ?? 30_000);
  const tty = Boolean(stream.isTTY);

  const retryAt = new Date(Date.now() + ms);
  const retryClock = retryAt.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  options.log(
    `  ${options.label}; waiting ${formatDuration(ms)} (retry at ${retryClock})...`
  );

  let remaining = ms;
  let drawn = 0;
  try {
    while (remaining > 0) {
      const step = Math.min(tty ? tickMs : silentTickMs, remaining);
      await sleep(step);
      remaining -= step;
      if (tty) {
        const line =
          `  ${options.label} - ${formatCountdown(ms - remaining)} elapsed, ` +
          `${formatCountdown(remaining)} left`;
        stream.write(`\r${line}${" ".repeat(Math.max(0, drawn - line.length))}`);
        drawn = line.length;
      } else if (remaining > 0) {
        options.log(
          `  ... ${formatCountdown(ms - remaining)} elapsed, ${formatCountdown(remaining)} left`
        );
      }
    }
  } finally {
    if (tty && drawn > 0) stream.write(`\r${" ".repeat(drawn)}\r`);
  }
}

export type HeartbeatOptions = {
  /** Called on every tick; keep it cheap. */
  label: () => string;
  /** Logger used when the output is not a TTY. Defaults to console.error. */
  log?: (line: string) => void;
  stream?: WaitStream;
  /** Refresh interval on a TTY. Defaults to 1000ms. */
  tickMs?: number;
  /** Line interval when not a TTY. Defaults to 30000ms. */
  silentTickMs?: number;
};

/**
 * A live status line for work that has no progress output of its own (the
 * TTS process loading the model, for example). Returns a stop function that
 * clears the line; the timer is unref'd so it never keeps the process alive.
 */
export function startHeartbeat(options: HeartbeatOptions): () => void {
  const stream = options.stream ?? process.stderr;
  const tty = Boolean(stream.isTTY);
  const tickMs = Math.max(50, options.tickMs ?? 1000);
  const silentTickMs = Math.max(tickMs, options.silentTickMs ?? 30_000);
  const log = options.log ?? ((line: string) => console.error(line));
  let drawn = 0;

  const draw = () => {
    if (tty) {
      const line = `  ${options.label()}`;
      stream.write(`\r${line}${" ".repeat(Math.max(0, drawn - line.length))}`);
      drawn = line.length;
    } else {
      log(`  ${options.label()}`);
    }
  };

  const timer = setInterval(draw, tty ? tickMs : silentTickMs);
  timer.unref?.();

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    if (tty && drawn > 0) stream.write(`\r${" ".repeat(drawn)}\r`);
  };
}
