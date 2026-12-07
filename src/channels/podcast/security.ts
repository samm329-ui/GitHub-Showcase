/**
 * Podcast network security (Spec §6.2, §6.5, §6.6).
 * Class S: Requirement A (destination pinning at connection time) via a
 * local CONNECT proxy that resolves+classifies+pins before dialling;
 * Requirement B (manifest/discovered-URL validation before fetch) via
 * extraction-aware manifest fetching+validation in extract.ts.
 */
import http from "node:http";
import net from "node:net";
import tls from "node:tls";
import dns from "node:dns/promises";
import { PodcastError } from "./errors.js";
import type { Platform, SourceIdentityResult, SourceProbe, SourceRegistry } from "./types.js";

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"]);
const INSTAGRAM_HOSTS = new Set(["instagram.com", "www.instagram.com"]);

export type ValidatedUrl = { url: URL; platform: Platform };

export function platformForHost(host: string): Platform | null {
  const h = host.toLowerCase();
  if (YOUTUBE_HOSTS.has(h)) return "youtube";
  if (INSTAGRAM_HOSTS.has(h)) return "instagram";
  return null;
}

function isIpLiteral(host: string): boolean {
  const bare = host.replace(/^\[(.*)\]$/, "$1");
  return net.isIP(bare) !== 0;
}

function reject(msg: string, diag?: string): never {
  throw new PodcastError("URL_REJECTED", msg, diag ?? null);
}

export function validateSourceUrl(input: string, maxLength = 2048): ValidatedUrl {
  if (typeof input !== "string" || !input.trim()) reject("empty URL");
  if (/[\u0000-\u001f\u007f]/.test(input)) reject("URL contains control characters");
  if (input.length > maxLength) reject(`URL exceeds ${maxLength} characters`);
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    reject(`unparseable URL: ${input.slice(0, 120)}`);
  }
  if (u!.protocol !== "https:") reject(`only HTTPS accepted: ${u!.protocol}`);
  if (u!.username || u!.password) reject("embedded credentials rejected");
  if (u!.port && u!.port !== "443") reject(`nonstandard port rejected: ${u!.port}`);
  const host = u!.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) reject("localhost rejected");
  if (isIpLiteral(host)) reject(`IP-literal host rejected: ${host}`);
  const platform = platformForHost(host);
  if (!platform) reject(`host not allowlisted: ${host}`);
  return { url: u!, platform: platform! };
}

/** Validate a discovered (redirect/manifest/segment/subtitle/media) URL — any public host, HTTPS only. */
export function validateDiscoveredUrl(input: string): URL {
  if (/[\u0000-\u001f\u007f]/.test(input)) throw new PodcastError("DESTINATION_REJECTED", "discovered URL has control characters", input.slice(0, 200));
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    throw new PodcastError("DESTINATION_REJECTED", `unparseable discovered URL: ${input.slice(0, 200)}`);
  }
  if (u.protocol !== "https:") throw new PodcastError("DESTINATION_REJECTED", `discovered URL not HTTPS: ${input.slice(0, 200)}`);
  if (u.username || u.password) throw new PodcastError("DESTINATION_REJECTED", "discovered URL has embedded credentials", input.slice(0, 200));
  if (u.port && u.port !== "443") throw new PodcastError("DESTINATION_REJECTED", `discovered URL nonstandard port: ${u.port}`, input.slice(0, 200));
  const host = u.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) {
    throw new PodcastError("DESTINATION_REJECTED", `discovered URL localhost: ${host}`);
  }
  if (isIpLiteral(host)) throw new PodcastError("DESTINATION_REJECTED", `discovered URL IP-literal host: ${host}`);
  return u;
}

export type AddressClass = "public" | "loopback" | "private" | "link_local" | "multicast" | "reserved" | "unspecified" | "documentation";

function v4Class(ip: string): AddressClass {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return "reserved";
  const [a, b] = p as [number, number, number, number];
  if (a === 0) return "unspecified";
  if (a === 127) return "loopback";
  if (a === 10) return "private";
  if (a === 172 && b >= 16 && b <= 31) return "private";
  if (a === 192 && b === 168) return "private";
  if (a === 169 && b === 254) return "link_local";
  if (a >= 224 && a <= 239) return "multicast";
  if (a >= 240) return "reserved"; // includes 255.255.255.255
  if (a === 192 && b === 0) return "reserved"; // 192.0.0.0/24 (incl. 192.0.2 handled below if b2==2)
  if (a === 198 && (b === 18 || b === 19)) return "reserved"; // benchmarking
  if (a === 198 && b === 51) return "documentation";
  if (a === 203 && b === 0) return "documentation";
  if (a === 100 && b >= 64 && b <= 127) return "reserved"; // CGNAT shared space: non-public
  return "public";
}

function expandV6(ip: string): number[] | null {
  const s = ip.toLowerCase();
  if (s.includes(".")) {
    const lastColon = s.lastIndexOf(":");
    if (lastColon < 0) return null;
    const v4 = s.slice(lastColon + 1).split(".").map(Number);
    if (v4.length !== 4) return null;
    const hi = ((v4[0]! << 8) | v4[1]!).toString(16);
    const lo = ((v4[2]! << 8) | v4[3]!).toString(16);
    return expandV6(`${s.slice(0, lastColon)}:${hi}:${lo}`);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0]!.split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1]!.split(":").filter(Boolean) : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const parts = [...left, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...right];
  if (parts.length !== 8) return null;
  const nums = parts.map(x => parseInt(x, 16));
  return nums.some(n => Number.isNaN(n) || n < 0 || n > 0xffff) ? null : nums;
}

export function classifyAddress(ip: string): AddressClass {
  const family = net.isIP(ip);
  if (family === 4) return v4Class(ip);
  if (family !== 6) return "reserved";
  const g = expandV6(ip);
  if (!g) return "reserved";
  // IPv4-mapped ::ffff:a.b.c.d → classify the embedded v4
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
    return v4Class(`${g[6]! >> 8}.${g[6]! & 0xff}.${g[7]! >> 8}.${g[7]! & 0xff}`);
  }
  if (g.every(n => n === 0)) return "unspecified";
  if (g.slice(0, 7).every(n => n === 0) && g[7] === 1) return "loopback";
  const firstByte = (g[0]! >> 8) & 0xff;
  if ((g[0]! & 0xfe00) === 0xfc00) return "private"; // fc00::/7 (unique local)
  if ((g[0]! & 0xffc0) === 0xfe80) return "link_local"; // fe80::/10
  if ((g[0]! & 0xff00) === 0xff00) return "multicast"; // ff00::/8
  if (g[0] === 0x2001 && g[1] === 0xdb8) return "documentation";
  if (firstByte < 0x20 || (g[0]! & 0xff00) === 0x0100) return "reserved"; // ::/… and 100::/64-ish guard
  return "public";
}

export function isPublicAddress(ip: string): boolean {
  return classifyAddress(ip) === "public";
}

export type LookupFn = (host: string) => Promise<Array<{ address: string; family: number }>>;

export const systemLookup: LookupFn = async host => dns.lookup(host, { all: true, verbatim: true });

/**
 * Resolve a host and require EVERY returned address to be public
 * (fail closed on any non-public answer — rebinding defence at
 * validation time; the proxy re-validates+pins at connect time).
 */
export async function resolvePublicAddresses(host: string, lookup: LookupFn = systemLookup): Promise<string[]> {
  let addrs: Array<{ address: string; family: number }>;
  try {
    addrs = await lookup(host);
  } catch (e) {
    throw new PodcastError("DESTINATION_REJECTED", `DNS resolution failed for ${host}: ${e instanceof Error ? e.message : String(e)}`, host);
  }
  if (!addrs.length) throw new PodcastError("DESTINATION_REJECTED", `no addresses for ${host}`, host);
  for (const a of addrs) {
    const cls = classifyAddress(a.address);
    if (cls !== "public") {
      throw new PodcastError("DESTINATION_REJECTED", `host ${host} resolves to non-public ${a.address} (${cls})`, `${host}=${a.address}`);
    }
  }
  return addrs.map(a => a.address);
}

/** Class A policy (Spec §6.6): exact configured origin, HTTPS, non-public only via recorded local exception. */
export function validateClassAEndpoint(baseUrl: string, opts: { allowLocalException?: boolean } = {}): URL {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    throw new PodcastError("CONFIG_INVALID", `Class A endpoint unparseable: ${baseUrl.slice(0, 120)}`);
  }
  if (u.protocol !== "https:" && !(opts.allowLocalException && u.protocol === "http:")) {
    throw new PodcastError("CONFIG_INVALID", `Class A endpoint must be HTTPS: ${baseUrl.slice(0, 120)}`);
  }
  if (u.username || u.password) throw new PodcastError("CONFIG_INVALID", "Class A endpoint must not embed credentials");
  if (u.port && u.port !== "443" && u.protocol === "https:") {
    throw new PodcastError("CONFIG_INVALID", `Class A endpoint nonstandard port: ${u.port}`);
  }
  return u;
}

export async function assertClassAHostPublic(host: string, lookup: LookupFn = systemLookup, opts: { allowLocalException?: boolean } = {}): Promise<void> {
  const lower = host.toLowerCase();
  if (lower === "localhost" || lower.endsWith(".localhost") || isIpLiteral(lower)) {
    const cls = isIpLiteral(lower) ? classifyAddress(lower) : "loopback";
    if (opts.allowLocalException) return;
    throw new PodcastError("CONFIG_INVALID", `Class A host is ${cls}: ${host} (record a local-endpoint exception to allow)`);
  }
  await resolvePublicAddresses(host, lookup);
}

// ---------------------------------------------------------------- identity

function handleOf(probe: SourceProbe): string | null {
  const raw = probe.raw as Record<string, unknown>;
  const h = (raw.uploader ?? raw.channel ?? null) as string | null;
  if (typeof h === "string" && h.startsWith("@")) return h.replace(/^@/, "").toLowerCase();
  if (typeof probe.uploaderId === "string" && probe.uploaderId.startsWith("@")) return probe.uploaderId.slice(1).toLowerCase();
  return null;
}

/**
 * Registry match (Spec §6.5): platform ID is primary. Handle-only or
 * name-only matches are recorded as diagnostics but NEVER verify.
 */
export function verifyCreatorIdentity(probe: SourceProbe, registry: SourceRegistry): SourceIdentityResult {
  const probedIds = [probe.channelId, probe.uploaderId].filter((x): x is string => Boolean(x));
  const handle = handleOf(probe);
  const base: Omit<SourceIdentityResult, "verified" | "matchedEntryId" | "matchedFields" | "reason"> = {
    platform: probe.platform,
    probedChannelId: probe.channelId,
    probedUploaderId: probe.uploaderId,
    probedHandle: handle,
    registryVersion: registry.version,
    registrySha256: registry.sha256,
  };
  for (const entry of registry.entries) {
    if (entry.platform !== probe.platform) continue;
    const entryIds = [entry.channelId, entry.accountId].filter(Boolean) as string[];
    const hit = entryIds.find(id => probedIds.includes(id));
    if (hit) {
      return { ...base, verified: true, matchedEntryId: entry.entryId, matchedFields: ["channel_id"], reason: `platform ID ${hit} matched registry entry ${entry.entryId}` };
    }
  }
  const handleHit = handle ? registry.entries.find(e => e.platform === probe.platform && e.handle?.replace(/^@/, "").toLowerCase() === handle) : undefined;
  return {
    ...base,
    verified: false,
    matchedEntryId: null,
    matchedFields: handleHit ? ["handle_only_not_sufficient"] : [],
    reason: handleHit
      ? `handle matched registry entry ${handleHit.entryId} but no platform account ID was probed — unverified (fail closed)`
      : probe.channelId || probe.uploaderId
        ? "probed platform IDs do not match any registry entry for this platform"
        : "no stable platform account ID in probe metadata — unverified (fail closed)",
  };
}

export function assertIdentityVerified(result: SourceIdentityResult): void {
  if (!result.verified) {
    throw new PodcastError("SOURCE_IDENTITY_UNVERIFIED", `source creator identity unverified: ${result.reason}`, JSON.stringify({ probedChannelId: result.probedChannelId, probedUploaderId: result.probedUploaderId, matchedFields: result.matchedFields }));
  }
}

// ------------------------------------------------------- Requirement A proxy

export type EgressProxy = {
  url: string;
  port: number;
  close: () => Promise<void>;
  stats: () => { connections: number; rejected: number };
};

type DialFn = (pinnedIp: string, port: number, host: string) => Promise<net.Socket>;

/**
 * Local HTTPS CONNECT proxy enforcing Requirement A: for each CONNECT it
 * validates the authority, resolves the host, requires every address
 * public, then dials the PINNED first address (client TLS still
 * terminates end-to-end with SNI=hostname through the tunnel).
 */
export async function startEgressProxy(opts: {
  lookup?: LookupFn;
  dial?: DialFn;
  allowedPorts?: number[];
} = {}): Promise<EgressProxy> {
  const lookup = opts.lookup ?? systemLookup;
  const allowedPorts = opts.allowedPorts ?? [443];
  const dial: DialFn = opts.dial ?? ((ip, port) => new Promise<net.Socket>((resolveDial, rejectDial) => {
    const s = net.connect({ host: ip, port });
    s.once("connect", () => resolveDial(s));
    s.once("error", rejectDial);
  }));
  let connections = 0;
  let rejected = 0;
  const server = http.createServer();
  server.on("connect", (req, socket, head) => {
    void (async () => {
      const rejectConnect = (msg: string) => {
        rejected += 1;
        try { socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n"); } catch { /* closed */ }
        void msg;
      };
      try {
        const authority = req.url ?? "";
        const colon = authority.lastIndexOf(":");
        if (colon <= 0) return rejectConnect("bad authority");
        const host = authority.slice(0, colon).toLowerCase();
        const port = Number(authority.slice(colon + 1));
        if (!allowedPorts.includes(port)) return rejectConnect("port not allowed");
        if (host === "localhost" || host.endsWith(".localhost") || isIpLiteral(host)) return rejectConnect("literal/localhost host");
        let pinned: string;
        try {
          const addrs = await resolvePublicAddresses(host, lookup);
          pinned = addrs[0]!;
        } catch {
          return rejectConnect("destination rejected");
        }
        let upstream: net.Socket;
        try {
          upstream = await dial(pinned, port, host);
        } catch {
          return rejectConnect("dial failed");
        }
        connections += 1;
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head?.length) upstream.write(head);
        upstream.pipe(socket);
        socket.pipe(upstream);
        const kill = () => { try { upstream.destroy(); } catch { /* noop */ } try { socket.destroy(); } catch { /* noop */ } };
        socket.on("error", kill);
        upstream.on("error", kill);
      } catch {
        rejectConnect("proxy error");
      }
    })();
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = server.address() as net.AddressInfo;
  return {
    url: `http://127.0.0.1:${addr.port}`,
    port: addr.port,
    close: () => new Promise<void>(r => server.close(() => r())),
    stats: () => ({ connections, rejected }),
  };
}

/** Fetch an https URL through the CONNECT proxy with pinned-IP dialling (Requirement A fetcher). */
export async function fetchViaProxy(
  proxyUrl: string,
  target: URL,
  opts: { timeoutMs?: number; headers?: Record<string, string> } = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  const proxy = new URL(proxyUrl);
  const proxyPort = Number(proxy.port || 8080);
  const host = target.hostname;
  const port = target.port ? Number(target.port) : 443;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  return await new Promise((resolveFetch, rejectFetch) => {
    const tcp = net.connect({ host: proxy.hostname, port: proxyPort });
    const timer = setTimeout(() => {
      tcp.destroy();
      rejectFetch(new PodcastError("DESTINATION_REJECTED", `pinned fetch timed out: ${target.href}`));
    }, timeoutMs);
    tcp.once("error", e => { clearTimeout(timer); rejectFetch(e); });
    tcp.once("connect", () => {
      tcp.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n\r\n`);
    });
    let buf = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const idx = buf.indexOf("\r\n\r\n");
      if (idx < 0) return;
      tcp.removeListener("data", onData);
      const head = buf.subarray(0, idx).toString("utf8");
      const rest = buf.subarray(idx + 4);
      if (!/^HTTP\/1\.[01] 200/.test(head.split("\r\n")[0] ?? "")) {
        clearTimeout(timer);
        tcp.destroy();
        rejectFetch(new PodcastError("DESTINATION_REJECTED", `proxy CONNECT refused ${host}: ${head.split("\r\n")[0]}`));
        return;
      }
      const tlsSock = tls.connect({ socket: tcp, servername: host }, () => {
        const headers = { ...(opts.headers ?? {}), Host: host, Connection: "close" };
        const pathWithQuery = `${target.pathname}${target.search}`;
        const lines = Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
        tlsSock.write(`GET ${pathWithQuery} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
        if (rest.length) tlsSock.write(rest);
      });
      const chunks: Buffer[] = [];
      tlsSock.on("data", c => chunks.push(c as Buffer));
      tlsSock.on("end", () => {
        clearTimeout(timer);
        const raw = Buffer.concat(chunks).toString("utf8");
        const splitAt = raw.indexOf("\r\n\r\n");
        const respHead = splitAt >= 0 ? raw.slice(0, splitAt) : raw;
        const respBody = splitAt >= 0 ? raw.slice(splitAt + 4) : "";
        const statusLine = respHead.split("\r\n")[0] ?? "";
        const status = Number(statusLine.split(" ")[1] ?? 0);
        const headers: http.IncomingHttpHeaders = {};
        for (const line of respHead.split("\r\n").slice(1)) {
          const c = line.indexOf(":");
          if (c > 0) headers[line.slice(0, c).toLowerCase().trim()] = line.slice(c + 1).trim();
        }
        // chunked transfer: decode crudely (manifests are small; handle chunk sizes)
        let body = respBody;
        if (String(headers["transfer-encoding"] ?? "").includes("chunked")) body = decodeChunked(respBody);
        resolveFetch({ status, headers, body });
      });
      tlsSock.on("error", e => { clearTimeout(timer); rejectFetch(e); });
    };
    tcp.on("data", onData);
  });
}

function decodeChunked(s: string): string {
  let out = "";
  let rest = s;
  for (;;) {
    const nl = rest.indexOf("\r\n");
    if (nl < 0) break;
    const size = parseInt(rest.slice(0, nl), 16);
    if (!Number.isFinite(size) || size <= 0) break;
    out += rest.slice(nl + 2, nl + 2 + size);
    rest = rest.slice(nl + 2 + size + 2);
  }
  return out;
}
