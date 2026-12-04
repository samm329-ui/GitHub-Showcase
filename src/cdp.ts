import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import CDP from "chrome-remote-interface";
import { CHROME_DEBUG_URL } from "./config.js";
import { findChromeExecutable } from "./chrome-paths.js";

/**
 * Thin CDP helpers shared by the mobile capture and the composition renderer.
 * Every target is a top-level tab: nothing relies on iframes or on GitHub
 * allowing itself to be framed.
 */

export type CdpClient = {
  Page: any;
  Runtime: any;
  Emulation: any;
  close(): Promise<void>;
};

export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Reject if `promise` has not settled within `ms`.
 *
 * chrome-remote-interface has no request timeout of its own: when the browser
 * process dies mid-request the promise simply never settles, which once parked
 * a capture stage for over an hour. Every call that touches the browser goes
 * through this bound.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
function endpoint(): { host: string; port: number } {
  const url = new URL(CHROME_DEBUG_URL);
  return { host: url.hostname, port: Number(url.port || 9222) };
}

export async function isCdpAvailable(host: string, port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://${host}:${port}/json/version`, {
      signal: AbortSignal.timeout(600),
    });
    return res.ok;
  } catch {
    return false;
  }
}



export async function ensureBrowser(): Promise<void> {
  const { host, port } = endpoint();
  if (await isCdpAvailable(host, port)) return;

  const exe = findChromeExecutable(process.env.CHROME_BIN);
  if (!exe) {
    throw new Error(
      `Chromium browser with remote debugging is not reachable at http://${host}:${port}, ` +
      `and no installed Chrome/Chromium/Edge executable was found.`
    );
  }

  console.warn(
    `[showcase] WARNING: no debuggable Chrome on http://${host}:${port} — ` +
      `launching headless Chromium instead (slower software rendering). ` +
      `Use run.bat (Windows) or run.sh (Linux/macOS), or pass --remote-debugging-port=${port} to a visible Chrome for speed and to see the window.`
  );
  const userDataDir = path.join(os.tmpdir(), "github-showcase-chrome");
  const child = spawn(
    exe,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      "--headless=new",
      "--hide-scrollbars",
      "--mute-audio",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
    ],
    {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    }
  );
  child.on("error", () => {});
  child.unref();

  const start = Date.now();
  while (Date.now() - start < 8000) {
    if (await isCdpAvailable(host, port)) return;
    await sleep(200);
  }

  throw new Error(`Started ${exe} but remote debugging port ${port} did not respond within 8 seconds.`);
}

export async function openTarget(): Promise<{
  client: CdpClient;
  targetId: string;
}> {
  const { host, port } = endpoint();
  let lastError: unknown = null;
  // A browser that died between the availability probe and the request used
  // to surface as an unretried `socket hang up`. Retry: `ensureBrowser`
  // relaunches Chromium when the port is gone, so the second pass can work.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await ensureBrowser();
      const target = await withTimeout<{ id: string }>(
        CDP.New({ host, port }) as Promise<{ id: string }>,
        10_000,
        `CDP.New timed out after 10s on http://${host}:${port}`
      );
      const client = (await withTimeout(
        CDP({ target: target.id, host, port }),
        10_000,
        `CDP connect timed out after 10s on target ${target.id}`
      )) as CdpClient;
      return { client, targetId: target.id };
    } catch (error) {
      lastError = error;
      await sleep(500);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`Could not open a browser target on http://${host}:${port}`);
}

export async function closeTarget(targetId: string): Promise<void> {
  const { host, port } = endpoint();
  try {
    await CDP.Close({ id: targetId, host, port });
  } catch {
    /* the target may already be gone */
  }
}

export async function evaluate(client: CdpClient, expression: string): Promise<any> {
  // Race the CDP round trip against a hard timeout. chrome-remote-interface
  // has no default request timeout, so a crashed/disconnected renderer would
  // otherwise hang the pipeline forever with zero output.
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      client.Runtime.evaluate({
        expression,
        returnByValue: true,
        awaitPromise: true,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("CDP Runtime.evaluate timed out after 30s — the browser likely crashed or the profile is locked.")), 30_000);
      }),
    ]);
    if (result?.exceptionDetails) {
      throw new Error(
        `Browser evaluation failed: ${
          result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text ??
          "unknown error"
        }`
      );
    }
    return result?.result?.value;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function setViewport(
  client: CdpClient,
  viewport: {
    width: number;
    height: number;
    deviceScaleFactor: number;
    mobile: boolean;
  }
): Promise<void> {
  await client.Emulation.setDeviceMetricsOverride(viewport);
}

/**
 * Pin the CSS media feature `prefers-color-scheme` for this target.
 *
 * GitHub (like most of the modern web) renders `light dark` from this media
 * query, so without pinning, captures follow the *automation OS theme*: dark
 * on a dark-mode Windows box, light on a light-mode Linux box. Pinning it
 * makes the captured repository page identical on every machine.
 *
 * The GitHub capture is private to its own top-level target, so this does not
 * affect any other page. Best effort: an older headless build that rejects the
 * command keeps the OS default instead of failing the capture.
 */
export async function setEmulatedColorScheme(
  client: CdpClient,
  scheme: "light" | "dark"
): Promise<void> {
  try {
    await client.Emulation.setEmulatedMedia({
      media: "screen",
      features: [{ name: "prefers-color-scheme", value: scheme }],
    });
  } catch {
    /* Emulation is best-effort; never fail a capture over the color scheme */
  }
}

/** Poll a boolean expression until it is true or the timeout expires. */
export async function waitFor(
  client: CdpClient,
  expression: string,
  timeoutMs: number,
  intervalMs = 100
): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      if (await evaluate(client, expression)) return true;
    } catch {
      /* navigation may be replacing the execution context */
    }
    await sleep(intervalMs);
  }
  return false;
}

/**
 * Navigate and wait for `load`, then for `document.readyState === "complete"`.
 * Analytics and long-poll requests are deliberately not awaited.
 */
export async function navigate(
  client: CdpClient,
  url: string,
  timeoutMs: number
): Promise<boolean> {
  const loaded = client.Page.loadEventFired().then(
    () => true,
    () => false
  );
  // The load-event race below bounds the wait for content, but the request
  // that starts the navigation had no bound at all: a dead socket hung here
  // forever. Start the navigation under the same timeout budget.
  await withTimeout(
    client.Page.navigate({ url }),
    timeoutMs,
    `Page.navigate to ${url} did not start within ${Math.round(timeoutMs / 1000)}s`
  );
  const result = await Promise.race([
    loaded,
    sleep(timeoutMs).then(() => false),
  ]);
  await waitFor(
    client,
    "document.readyState === 'complete' || document.readyState === 'interactive'",
    Math.min(10_000, timeoutMs)
  );
  return Boolean(result);
}

export async function frameId(client: CdpClient): Promise<string> {
  const tree = await client.Page.getFrameTree();
  return tree.frameTree.frame.id;
}
