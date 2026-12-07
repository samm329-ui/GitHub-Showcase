import assert from "node:assert/strict";
import { describe, test } from "node:test";
import net from "node:net";
import {
  classifyAddress,
  resolvePublicAddresses,
  startEgressProxy,
  validateDiscoveredUrl,
  validateSourceUrl,
} from "../src/channels/podcast/security.js";
import { validateManifests, parseProbeInfo, hlsSegmentUrls } from "../src/channels/podcast/extract.js";
import { computeRetryWaitMs } from "../src/channels/podcast/errors.js";
import type { SourceProbe } from "../src/channels/podcast/types.js";

describe("podcast URL validation", () => {
  test("accepts youtube + instagram https", () => {
    assert.equal(validateSourceUrl("https://www.youtube.com/watch?v=abc").platform, "youtube");
    assert.equal(validateSourceUrl("https://youtu.be/abc").platform, "youtube");
    assert.equal(validateSourceUrl("https://www.instagram.com/reel/XYZ/").platform, "instagram");
  });
  test("rejects http, credentials, ports, IP literals, localhost, unlisted hosts", () => {
    for (const u of [
      "http://www.youtube.com/watch?v=x",
      "https://user:pass@www.youtube.com/watch?v=x",
      "https://www.youtube.com:8443/watch?v=x",
      "https://127.0.0.1/watch?v=x",
      "https://localhost/watch?v=x",
      "https://evil.example.com/watch?v=x",
      "https://[::1]/watch?v=x",
    ]) {
      assert.throws(() => validateSourceUrl(u), (e: any) => e.code === "URL_REJECTED", u);
    }
  });
  test("discovered URLs: any public host ok, private-ish forms rejected", () => {
    assert.ok(validateDiscoveredUrl("https://rr1---sn.googlevideo.com/videoplayback?x=1"));
    for (const u of ["https://10.0.0.5/seg.ts", "https://192.168.1.1/seg.ts", "http://cdn.example.com/s.ts", "https://user@cdn.example.com/s.ts", "https://[fe80::1]/s.ts"]) {
      assert.throws(() => validateDiscoveredUrl(u), (e: any) => e.code === "DESTINATION_REJECTED", u);
    }
  });
});

describe("address classification", () => {
  test("ipv4 ranges", () => {
    assert.equal(classifyAddress("8.8.8.8"), "public");
    assert.equal(classifyAddress("10.0.0.1"), "private");
    assert.equal(classifyAddress("172.16.0.1"), "private");
    assert.equal(classifyAddress("172.32.0.1"), "public");
    assert.equal(classifyAddress("192.168.0.1"), "private");
    assert.equal(classifyAddress("127.0.0.1"), "loopback");
    assert.equal(classifyAddress("169.254.1.1"), "link_local");
    assert.equal(classifyAddress("224.0.0.1"), "multicast");
    assert.equal(classifyAddress("0.0.0.0"), "unspecified");
    assert.equal(classifyAddress("240.0.0.1"), "reserved");
    assert.equal(classifyAddress("100.64.0.1"), "reserved");
  });
  test("ipv6 ranges incl mapped v4", () => {
    assert.equal(classifyAddress("2606:4700:4700::1111"), "public");
    assert.equal(classifyAddress("::1"), "loopback");
    assert.equal(classifyAddress("::"), "unspecified");
    assert.equal(classifyAddress("fe80::1"), "link_local");
    assert.equal(classifyAddress("fd00::1"), "private");
    assert.equal(classifyAddress("ff02::1"), "multicast");
    assert.equal(classifyAddress("2001:db8::1"), "documentation");
    assert.equal(classifyAddress("::ffff:10.0.0.1"), "private");
    assert.equal(classifyAddress("::ffff:8.8.8.8"), "public");
    assert.equal(classifyAddress("not-an-ip"), "reserved");
  });
  test("resolve rejects rebinding (any non-public answer)", async () => {
    await assert.rejects(
      () => resolvePublicAddresses("rebind.example", async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "192.168.1.1", family: 4 },
      ]),
      (e: any) => e.code === "DESTINATION_REJECTED"
    );
  });
});

function connectOnce(port: number, authority: string): Promise<string> {
  return new Promise((resolveP, rejectP) => {
    const s = net.connect({ host: "127.0.0.1", port }, () => {
      s.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    let buf = "";
    s.on("data", c => {
      buf += c.toString();
      if (buf.includes("\r\n\r\n")) { s.destroy(); resolveP(buf.split("\r\n")[0]!); }
    });
    s.on("error", rejectP);
    setTimeout(() => { s.destroy(); resolveP(buf.split("\r\n")[0] ?? "timeout"); }, 4000);
  });
}

describe("Requirement A CONNECT proxy (pinned dial)", () => {
  test("dials the pinned public IP; rejects private/port/literal", async () => {
    const dialed: Array<[string, number]> = [];
    // local echo upstream standing in for the pinned public IP
    const upstream = net.createServer(sock => { sock.on("data", d => sock.write(d)); });
    await new Promise<void>(r => upstream.listen(0, "127.0.0.1", r));
    const upPort = (upstream.address() as net.AddressInfo).port;
    const proxy = await startEgressProxy({
      lookup: async host => host === "example.com"
        ? [{ address: "93.184.216.34", family: 4 }]
        : [{ address: "10.0.0.1", family: 4 }],
      dial: async (ip, port) => { dialed.push([ip, port]); return net.connect({ host: "127.0.0.1", port: upPort }); },
    });
    try {
      const okLine = await connectOnce(proxy.port, "example.com:443");
      assert.match(okLine, /200/);
      assert.deepEqual(dialed[0], ["93.184.216.34", 443]);
      assert.match(await connectOnce(proxy.port, "private.example:443"), /403/);
      assert.match(await connectOnce(proxy.port, "example.com:8443"), /403/);
      assert.match(await connectOnce(proxy.port, "127.0.0.1:443"), /403/);
      assert.equal(proxy.stats().rejected >= 3, true);
    } finally {
      await proxy.close();
      upstream.close();
    }
  });
});

describe("Requirement B manifest validation", () => {
  const probe = parseProbeInfo(
    {
      id: "x1", title: "t", webpage_url: "https://www.youtube.com/watch?v=x1", duration: 60,
      channel_id: "UC123", uploader_id: "UC123", uploader: "@AcharyaPrashant",
      formats: [{ url: "https://cdn.example.com/videoplayback?x=1", manifest_url: "https://cdn.example.com/manifest.m3u8" }],
      subtitles: {},
      automatic_captions: {},
    },
    "youtube",
    "https://www.youtube.com/watch?v=x1"
  ) as SourceProbe;

  test("hls segment extraction", () => {
    const urls = hlsSegmentUrls("#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:0\nseg1.ts\nhttps://cdn.example.com/seg2.ts\n", "https://cdn.example.com/manifest.m3u8");
    assert.deepEqual(urls, ["https://cdn.example.com/seg1.ts", "https://cdn.example.com/seg2.ts"]);
  });
  test("private segment in manifest rejected before fetch", async () => {
    const proxy = await startEgressProxy({ lookup: async () => [{ address: "93.184.216.34", family: 4 }] });
    try {
      await assert.rejects(
        () => validateManifests(probe, proxy, async () => ({ status: 200, body: "#EXTM3U\nhttp://169.254.169.254/latest/meta\n" }), async () => [{ address: "93.184.216.34", family: 4 }]),
        (e: any) => e.code === "DESTINATION_REJECTED"
      );
    } finally { await proxy.close(); }
  });
  test("public manifest segments pass with pinned resolution", async () => {
    const proxy = await startEgressProxy({ lookup: async () => [{ address: "93.184.216.34", family: 4 }] });
    try {
      const r = await validateManifests(
        probe, proxy,
        async () => ({ status: 200, body: "#EXTM3U\nseg-a.ts\nseg-b.ts\n" }),
        async () => [{ address: "93.184.216.34", family: 4 }]
      );
      assert.equal(r.validatedSegmentUrls, 2);
    } finally { await proxy.close(); }
  });
});

describe("Retry-After cap (§9.1)", () => {
  test("within cap honoured, above cap exceeded, garbage ignored", () => {
    assert.deepEqual(computeRetryWaitMs("5", 1000, 30), { waitMs: 5000, exceeded: false });
    assert.equal(computeRetryWaitMs("120", 1000, 30).exceeded, true);
    assert.deepEqual(computeRetryWaitMs("garbage", 1000, 30), { waitMs: 1000, exceeded: false });
    assert.deepEqual(computeRetryWaitMs(null, 2000, 30), { waitMs: 2000, exceeded: false });
  });
});
