// Unit tests for the pure text helpers. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adfToText,
  collectAdfUrls,
  confluencePageIdFromUrl,
  toKeywords,
  normaliseIssueKey,
  clip,
  toUtc,
  searchTerms,
  matchScore,
} from "../src/text.js";

const doc = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "See " },
        { type: "inlineCard", attrs: { url: "https://s.atlassian.net/wiki/spaces/OD/pages/111/Retry" } },
        { type: "text", text: " and ", marks: [] },
        { type: "text", text: "runbook", marks: [{ type: "link", attrs: { href: "https://s.atlassian.net/wiki/pages/viewpage.action?pageId=222" } }] },
      ],
    },
    { type: "heading", content: [{ type: "text", text: "Notes" }] },
  ],
};

test("adfToText flattens ADF, keeping card URLs and block breaks", () => {
  assert.equal(
    adfToText(doc),
    "See https://s.atlassian.net/wiki/spaces/OD/pages/111/Retry and runbook\nNotes\n"
  );
  assert.equal(adfToText(null), "");
});

test("collectAdfUrls finds smart links and hyperlinks", () => {
  assert.deepEqual(collectAdfUrls(doc), [
    "https://s.atlassian.net/wiki/spaces/OD/pages/111/Retry",
    "https://s.atlassian.net/wiki/pages/viewpage.action?pageId=222",
  ]);
});

test("confluencePageIdFromUrl handles both URL styles and rejects others", () => {
  assert.equal(confluencePageIdFromUrl("https://s.atlassian.net/wiki/spaces/OD/pages/111/Retry"), "111");
  assert.equal(confluencePageIdFromUrl("https://s.atlassian.net/wiki/pages/viewpage.action?pageId=222"), "222");
  assert.equal(confluencePageIdFromUrl("https://github.com/x/pages/1"), null);
  assert.equal(confluencePageIdFromUrl(undefined), null);
});

test("toKeywords strips JQL/CQL syntax characters", () => {
  assert.equal(toKeywords('retry "count" (payments)!'), "retry count payments");
  assert.equal(toKeywords("  "), "");
  assert.equal(toKeywords("Zahlung wiederholen 5"), "Zahlung wiederholen 5");
});

test("normaliseIssueKey accepts keys and ids, rejects sentences", () => {
  assert.equal(normaliseIssueKey(" od-2 "), "OD-2");
  assert.equal(normaliseIssueKey("10002"), "10002");
  assert.equal(normaliseIssueKey("why retry 5"), null);
  assert.equal(normaliseIssueKey(""), null);
});

test("clip and toUtc", () => {
  assert.equal(clip("abcdef", 3), "abc…");
  assert.equal(clip(undefined), "");
  assert.equal(toUtc("2026-12-01T10:00:00.000+0530"), "2026-12-01T04:30:00.000Z");
});

test("searchTerms drops question words", () => {
  assert.deepEqual(searchTerms("Why do we retry payment webhooks?"), ["retry", "payment", "webhooks"]);
  assert.deepEqual(searchTerms("why was it built this way"), []);
});

test("matchScore matches word stems by prefix", () => {
  const terms = ["retry", "payment", "webhooks"];
  assert.equal(matchScore("Add retry queue for payments", terms), 2);
  assert.equal(matchScore("Use batch size of 50 for exports", terms), 0);
});
