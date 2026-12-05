import assert from "node:assert/strict";
import { test, describe } from "node:test";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  saveDatasetRecord,
  saveRating,
  getDatasetRecord,
  ratingLabel,
  RATING_LABELS,
} from "../src/script-dataset.js";
import {
  collectDashboardData,
  renderDashboardHtml,
  writeDashboardSnapshot,
  buildRatingStyleSection,
  type DashboardRecord,
} from "../src/rating-dashboard.js";
import {
  buildSystemPrompt,
  noveltyWarnings,
  recentNoveltySection,
  textSimilarity,
} from "../src/llm-script.js";
import { seedFromRunId } from "../src/voice.js";

function tempDataset(): string {
  return mkdtempSync(path.join(tmpdir(), "showcase-ratings-"));
}

function record(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    channel: "github" as const,
    phase: "completed" as const,
    title: `owner/${id}`,
    subject: `https://github.com/owner/${id}`,
    runId: id,
    createdAt: "2026-12-01T10:00:00.000Z",
    script: {
      segments: [
        { purpose: "identify", spokenText: `${id} does a specific thing.` },
        { purpose: "cta", spokenText: "Try it on your next deploy." },
      ],
      estimatedSeconds: 32,
      angle: "trade-off",
    },
    output: `output/${id}.mp4`,
    ...overrides,
  };
}

describe("rating labels", () => {
  test("the 1–5 scale has human-readable names", () => {
    assert.deepEqual([...RATING_LABELS], ["Poor", "Weak", "OK", "Good", "Excellent"]);
    assert.equal(ratingLabel(5), "Excellent");
    assert.equal(ratingLabel(1), "Poor");
    assert.equal(ratingLabel(9), "Excellent", "clamped");
    assert.equal(ratingLabel(0), "Poor", "clamped");
  });
});

describe("saveRating", () => {
  test("stores score, label, tags, note and posted performance", async () => {
    const dir = tempDataset();
    await saveDatasetRecord(record("repo-a1"), dir);
    const rating = await saveRating(
      "github",
      "repo-a1",
      { score: 5, tags: ["Hook", "Facts"], note: "great opener", posted: { views: 12000, likes: 340 } },
      dir
    );
    assert.equal(rating.score, 5);
    assert.equal(rating.label, "Excellent");
    assert.deepEqual(rating.tags, ["Hook", "Facts"]);
    assert.equal(rating.note, "great opener");
    assert.deepEqual(rating.posted, { views: 12000, likes: 340 });
    assert.ok(rating.ratedAt);

    const reread = await getDatasetRecord("github", "repo-a1", dir);
    assert.equal(reread?.rating?.score, 5);
  });

  test("re-rating replaces the score but keeps posted performance", async () => {
    const dir = tempDataset();
    await saveDatasetRecord(record("repo-b2"), dir);
    await saveRating("github", "repo-b2", { score: 4, posted: { views: 500 } }, dir);
    const again = await saveRating("github", "repo-b2", { score: 2, note: "generic" }, dir);
    assert.equal(again.score, 2);
    assert.equal(again.label, "Weak");
    assert.equal(again.posted?.views, 500, "posted performance survives a re-rate");
  });

  test("a rating survives later pipeline phase writes", async () => {
    const dir = tempDataset();
    await saveDatasetRecord(record("repo-c3", { phase: "pending", output: undefined }), dir);
    await saveRating("github", "repo-c3", { score: 4 }, dir);
    // The pipeline's phase-2 write re-supplies script/output but never rating.
    await saveDatasetRecord(record("repo-c3"), dir);
    const reread = await getDatasetRecord("github", "repo-c3", dir);
    assert.equal(reread?.rating?.score, 4);
    assert.equal(reread?.phase, "completed");
  });
});

describe("dashboard data", () => {
  test("collects both channels with rated/unrated state and trends", async () => {
    const dir = tempDataset();
    await saveDatasetRecord(record("repo-good"), dir);
    await saveDatasetRecord(
      record("repo-new", { createdAt: "2026-12-03T10:00:00.000Z", script: {
        segments: [{ spokenText: "fresh video" }], angle: "try-it",
      } }),
      dir
    );
    await saveDatasetRecord(
      {
        ...record("story-1", {
          title: "Big story today",
          script: { segments: [{ text: "A dry take on today." }], styleVariant: "news-dry" },
        }),
        channel: "news" as const,
      },
      dir
    );
    await saveRating("github", "repo-good", { score: 5, posted: { views: 9000 } }, dir);

    const data = collectDashboardData(dir);
    assert.equal(data.channels.github.length, 2);
    assert.equal(data.channels.news.length, 1);

    const good = data.channels.github.find(r => r.id === "repo-good")!;
    assert.equal(good.rating?.label, "Excellent");
    assert.equal(good.firstLine, "repo-good does a specific thing.");
    assert.equal(good.kind, "trade-off");

    const fresh = data.channels.github.find(r => r.id === "repo-new")!;
    assert.equal(fresh.rating, null, "unrated records stay clearly unrated");

    const trend = data.trends.github;
    const day1 = trend.timeline.find(d => d.date === "2026-12-01")!;
    assert.equal(day1.avgRating, 5);
    assert.equal(day1.views, 9000);
    const kind = trend.byKind.find(k => k.kind === "trade-off")!;
    assert.equal(kind.avgRating, 5);
    assert.equal(kind.ratedCount, 1);
  });

  test("the rendered page carries labels, checklist filters and chart mounts", async () => {
    const dir = tempDataset();
    await saveDatasetRecord(record("repo-page"), dir);
    const html = renderDashboardHtml(collectDashboardData(dir));
    for (const label of ["Poor", "Weak", "OK", "Good", "Excellent"]) {
      assert.ok(html.includes(label), `page should show the ${label} label`);
    }
    assert.ok(html.includes("Unrated"), "checklist filter for unrated videos");
    assert.ok(html.includes("Rated"), "checklist filter for rated videos");
    assert.ok(html.includes("chart-timeline"), "timeline trend graph mount");
    assert.ok(html.includes("chart-kinds"), "by-kind trend graph mount");
    assert.ok(html.includes("repo-page does a specific thing."), "embedded script text");
    assert.ok(!html.includes("</script><script>alert"), "embedded data cannot break out");
  });

  test("the snapshot is written to dataset/dashboard.html", async () => {
    const dir = tempDataset();
    await saveDatasetRecord(record("repo-snap"), dir);
    const file = writeDashboardSnapshot(dir);
    assert.ok(existsSync(file));
    assert.ok(readFileSync(file, "utf8").includes("repo-snap does a specific thing."));
  });
});

describe("learning feedback", () => {
  test("top-rated scripts become style examples, low ones become warnings", async () => {
    const dir = tempDataset();
    await saveDatasetRecord(record("repo-great"), dir);
    await saveDatasetRecord(record("repo-dull"), dir);
    await saveRating("github", "repo-great", { score: 5, tags: ["Hook"], note: "punchy opener" }, dir);
    await saveRating("github", "repo-dull", { score: 1, note: "generic filler" }, dir);

    const data = collectDashboardData(dir);
    const section = buildRatingStyleSection(data.channels.github, "github");
    assert.ok(section.includes("USER'S OWN RATINGS"));
    assert.ok(section.includes("repo-great does a specific thing."));
    assert.ok(section.includes("punchy opener"));
    assert.ok(section.includes("Do not write like them"));
    assert.ok(section.includes("generic filler"));

    const empty = buildRatingStyleSection(
      data.channels.github.filter(r => r.id === "repo-great").map(r => ({ ...r, rating: null })) as DashboardRecord[],
      "github"
    );
    assert.equal(empty, "", "no ratings yet → no section (prompt unchanged)");
  });
});

describe("per-run voice seed", () => {
  test("is deterministic per run and varies between runs", () => {
    assert.equal(seedFromRunId("abc12345"), seedFromRunId("abc12345"));
    assert.notEqual(seedFromRunId("abc12345"), seedFromRunId("def67890"));
    const seed = seedFromRunId("abc12345");
    assert.ok(seed >= 0 && seed < 1_000_000_000);
  });
});

describe("anti-repetition novelty", () => {
  function fakeRecord(id: string, firstLine: string, callout?: string): DashboardRecord {
    return {
      id,
      channel: "github",
      title: `owner/${id}`,
      subject: "",
      phase: "completed",
      createdAt: "2026-12-01T00:00:00.000Z",
      outputExists: false,
      kind: "trade-off",
      firstLine,
      segments: [{ text: firstLine, ...(callout ? { callout } : {}) }],
      rating: null,
    };
  }

  test("similarity is high for the same template, low for a fresh shape", () => {
    const a = "Haystack orchestrates LLM pipelines for support teams";
    const b = "Haystack orchestrates LLM pipelines for customer teams";
    const c = "Your support inbox just sorted itself";
    assert.ok(textSimilarity(a, b) > 0.55, "template twin scores high");
    assert.ok(textSimilarity(a, c) < 0.3, "fresh opening scores low");
  });

  test("the prompt section lists recent openings and callouts to avoid", () => {
    const section = recentNoveltySection([
      fakeRecord("one", "Haystack orchestrates LLM pipelines", "pip install steps"),
      fakeRecord("two", "Tickets pile up every Monday morning", "modular pipelines"),
    ]);
    assert.ok(section.includes("RECENT OPENINGS"));
    assert.ok(section.includes("Haystack orchestrates LLM pipelines"));
    assert.ok(section.includes("pip install steps"));
    assert.equal(recentNoveltySection([]), "");
  });

  test("a drifting draft produces novelty warnings, a fresh one does not", () => {
    const recent = [fakeRecord("one", "Haystack orchestrates LLM pipelines for you", "pip install steps and Docker")];
    const drifting = noveltyWarnings(
      [{ spokenText: "Haystack orchestrates LLM pipelines for your team", calloutText: "pip install steps and Docker" }],
      recent
    );
    assert.ok(drifting.some(w => w.includes("novelty: opening")));
    assert.ok(drifting.some(w => w.includes("novelty: callout")));

    const fresh = noveltyWarnings(
      [{ spokenText: "Support tickets ate your Friday again", calloutText: "retrieval nodes pipeline diagram" }],
      recent
    );
    assert.deepEqual(fresh, []);
  });
});

describe("energy arc prompt", () => {
  test("the system prompt demands hook peak, build, payoff and high-note close", () => {
    const prompt = buildSystemPrompt(35);
    assert.match(prompt, /ENERGY ARC/);
    assert.match(prompt, /HOOK \(peak/);
    assert.match(prompt, /BUILD \(tension rises\)/);
    assert.match(prompt, /CLOSE \(highest note/);
    assert.match(prompt, /at most 6 words/);
    assert.match(prompt, /never end a video on them/i);
  });
});
