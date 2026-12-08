/**
 * Why Trail: evidence gathering for the "fetch-issue-context" Rovo action.
 * Collects the issue, comments, linked issues and linked Confluence pages,
 * and returns them as JSON for the agent to explain. All calls use
 * .asUser(), so people only see what they already have permission to read.
 */
import api, { route } from "@forge/api";

const MAX_CONFLUENCE_PAGES = 5;

function adfToText(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (node.type === "text") return node.text || "";
  if (node.type === "mention") return node.attrs?.text || "";
  if (node.type === "inlineCard") return node.attrs?.url || "";
  if (node.type === "hardBreak") return "\n";
  const inner = (node.content || []).map(adfToText).join("");
  const blocks = ["paragraph", "heading", "listItem", "codeBlock", "blockquote", "tableRow"];
  return blocks.includes(node.type) ? inner + "\n" : inner;
}

const clip = (s, n = 1500) => (s && s.length > n ? s.slice(0, n) + "…" : s || "");
const toUtc = (d) => (d ? new Date(d).toISOString() : d);

function confluencePageIdFromUrl(url) {
  if (!url || !url.includes("/wiki/")) return null;
  const pathMatch = url.match(/\/pages\/(\d+)/);
  if (pathMatch) return pathMatch[1];
  const queryMatch = url.match(/[?&]pageId=(\d+)/);
  return queryMatch ? queryMatch[1] : null;
}

async function readConfluencePage(pageId, fallbackTitle, fallbackUrl) {
  try {
    const res = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`);
    if (!res.ok) {
      return {
        title: fallbackTitle,
        url: fallbackUrl,
        error: `Could not read this Confluence page (HTTP ${res.status}).`,
      };
    }
    const page = await res.json();
    let text = "";
    try {
      text = adfToText(JSON.parse(page.body?.atlas_doc_format?.value || "null"));
    } catch {
      text = "";
    }
    const links = page._links || {};
    const url = links.base && links.webui ? links.base + links.webui : fallbackUrl;
    return {
      title: (page.title || fallbackTitle || "").trim(),
      url,
      version: page.version?.number,
      lastUpdated: toUtc(page.version?.createdAt),
      text: clip(text.trim(), 3000),
    };
  } catch (err) {
    console.error(`Confluence page ${pageId} failed`, err);
    return { title: fallbackTitle, url: fallbackUrl, error: "Could not read this Confluence page." };
  }
}

/**
 * Jira responses inside Forge use an internal api.atlassian.com address, so
 * find the real site address (https://yoursite.atlassian.net) another way.
 */
async function getSiteUrl(issue) {
  const isReal = (u) => u && !u.includes("api.atlassian.com");
  try {
    const r = await api.asUser().requestJira(route`/rest/api/3/serverInfo`);
    if (r.ok) {
      const u = ((await r.json()).baseUrl || "").replace(/\/$/, "");
      if (isReal(u)) return u;
    }
  } catch (err) {
    console.error("serverInfo failed", err);
  }
  try {
    const r = await api.asUser().requestConfluence(route`/wiki/api/v2/pages?limit=1`);
    if (r.ok) {
      const u = ((await r.json())._links?.base || "").replace(/\/wiki\/?$/, "");
      if (isReal(u)) return u;
    }
  } catch (err) {
    console.error("confluence base failed", err);
  }
  return new URL(issue.self).origin;
}

export async function fetchIssueContext(payload) {
  const key = payload?.issueId ?? payload?.inputs?.issueId;
  if (!key) return { error: "No issue key was provided." };

  const issueRes = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/issue/${key}?fields=summary,description,status,created,resolutiondate,issuelinks,parent,labels`
    );
    if (!issueRes.ok) {
    const body = await issueRes.text();
    console.error("issue read failed", issueRes.status, body.slice(0, 500));
    return { error: `Could not read ${key} (HTTP ${issueRes.status}).` };
    }
  const issue = await issueRes.json();

  const base = await getSiteUrl(issue);
  console.log("siteUrl", base);
  const link = (k) => `${base}/browse/${k}`;

  const [commentsRes, remoteRes] = await Promise.all([
    api.asUser().requestJira(route`/rest/api/3/issue/${key}/comment?orderBy=created&maxResults=30`),
    api.asUser().requestJira(route`/rest/api/3/issue/${key}/remotelink`),
  ]);
  const commentsJson = commentsRes.ok ? await commentsRes.json() : { comments: [] };
  const remote = remoteRes.ok ? await remoteRes.json() : [];

  const f = issue.fields || {};
  const linkedIssues = (f.issuelinks || []).map((l) => {
    const other = l.outwardIssue || l.inwardIssue;
    return {
      relationship: l.outwardIssue ? l.type?.outward : l.type?.inward,
      key: other?.key,
      summary: other?.fields?.summary,
      status: other?.fields?.status?.name,
      url: other?.key ? link(other.key) : undefined,
    };
  });

  const remoteLinks = remote.map((r) => ({
    title: r.object?.title,
    url: r.object?.url,
    pageId: confluencePageIdFromUrl(r.object?.url),
  }));
  const confluenceLinks = remoteLinks.filter((r) => r.pageId).slice(0, MAX_CONFLUENCE_PAGES);
  const otherLinks = remoteLinks
    .filter((r) => !r.pageId)
    .map(({ title, url }) => ({ title, url }));

  const confluencePages = await Promise.all(
    confluenceLinks.map((r) => readConfluencePage(r.pageId, r.title, r.url))
  );
  console.log(
    "evidence",
    JSON.stringify({
      comments: (commentsJson.comments || []).length,
      linkedIssues: linkedIssues.length,
      confluence: confluencePages.map((p) => ({ title: p.title, error: p.error })),
    })
  );

  return {
    issue: {
      key,
      url: link(key),
      summary: f.summary,
      status: f.status?.name,
      created: toUtc(f.created),
      resolved: toUtc(f.resolutiondate),
      labels: f.labels,
      description: clip(adfToText(f.description)),
      parent: f.parent?.key
        ? { key: f.parent.key, summary: f.parent.fields?.summary, url: link(f.parent.key) }
        : null,
    },
    comments: (commentsJson.comments || []).map((c) => ({
      author: c.author?.displayName,
      created: toUtc(c.created),
      text: clip(adfToText(c.body)),
      url: `${link(key)}?focusedCommentId=${c.id}`,
    })),
    linkedIssues,
    confluencePages,
    otherLinks,
  };
}