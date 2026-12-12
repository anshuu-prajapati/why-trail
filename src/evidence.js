/**
 * Evidence gathering: every Jira and Confluence API call Why Trail makes.
 *
 * Used by the Rovo actions (why.js) and by the issue panel (resolver.js), so
 * the chat agent, MCP clients and the panel always see the same evidence.
 *
 * Security: every request uses .asUser(), so Jira and Confluence apply the
 * calling person's own permissions. Nobody can see an issue or page through
 * Why Trail that they could not already open themselves.
 */
import api, { route } from "@forge/api";
import { adfToText, collectAdfUrls, clip as clipText, toUtc, confluencePageIdFromUrl } from "./text";

// ---------------------------------------------------------------------------
// Limits. Rovo and MCP clients pass our result to a language model, which has
// a limited context window, so we cap how much text we send back.
// ---------------------------------------------------------------------------
export const LIMITS = {
  comments: 50, // newest N comments of an issue
  confluencePages: 5, // linked Confluence pages read per issue
  relatedIssues: 5, // parent + linked issues whose descriptions we read
  searchIssues: 3, // issues fully explored by search-decisions
  searchPages: 3, // Confluence pages read by search-decisions
  textChars: 1500, // max characters of one description or comment
  pageChars: 3000, // max characters of one Confluence page body
  relatedChars: 600, // max characters of a related issue's description
};

/** Shorten text using the default limit for descriptions and comments. */
const clip = (s, n = LIMITS.textChars) => clipText(s, n);

// ---------------------------------------------------------------------------
// Site address
// ---------------------------------------------------------------------------

/**
 * Inside Forge, Jira responses point at an internal api.atlassian.com
 * address, which is useless as a clickable link. Find the real site address
 * (https://yoursite.atlassian.net) so every link we return opens for people.
 * `fallbackSelf` is any "self" URL from a Jira response, used as last resort.
 */
export async function getSiteUrl(fallbackSelf) {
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
  return fallbackSelf ? new URL(fallbackSelf).origin : "";
}

// ---------------------------------------------------------------------------
// Confluence
// ---------------------------------------------------------------------------

/**
 * Read one Confluence page (title, version, last-updated date, body text).
 * Never throws: on failure it returns an object with an `error` field, so the
 * agent can list the page under "Gaps" instead of the whole action failing.
 */
export async function readConfluencePage(pageId, fallbackTitle, fallbackUrl) {
  try {
    const res = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`);
    if (!res.ok) {
      // 404 also happens when Confluence is not installed on the site or the
      // person has no access to the page; both mean "could not read".
      return {
        title: fallbackTitle,
        url: fallbackUrl,
        error: `Could not read this Confluence page (HTTP ${res.status}). It may be deleted, restricted, or Confluence may not be installed.`,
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
      text: clip(text.trim(), LIMITS.pageChars),
    };
  } catch (err) {
    console.error(`Confluence page ${pageId} failed`, err);
    return { title: fallbackTitle, url: fallbackUrl, error: "Could not read this Confluence page." };
  }
}

// ---------------------------------------------------------------------------
// Jira
// ---------------------------------------------------------------------------

/**
 * Read a parent or linked issue's description, because the real "why" often
 * lives one level up (in the epic) or in a related ticket.
 */
async function readRelatedIssue(key, relationship, link) {
  try {
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${key}?fields=summary,status,description,updated`);
    if (!res.ok) {
      return { relationship, key, url: link(key), error: `Could not read ${key} (HTTP ${res.status}).` };
    }
    const f = (await res.json()).fields || {};
    return {
      relationship,
      key,
      url: link(key),
      summary: f.summary,
      status: f.status?.name,
      updated: toUtc(f.updated),
      description: clip(adfToText(f.description).trim(), LIMITS.relatedChars),
    };
  } catch (err) {
    console.error(`related issue ${key} failed`, err);
    return { relationship, key, url: link(key), error: `Could not read ${key}.` };
  }
}

/**
 * Collect all evidence for one issue. Shared by both actions.
 *
 * @param {string} key    Jira issue key, e.g. "OD-2"
 * @param {string} [base] Site URL if the caller already looked it up
 * @returns evidence object, or { error } if the issue itself cannot be read
 */
export async function gatherIssueEvidence(key, base) {
  // 1. The issue itself. Without it there is nothing to explain.
  const issueRes = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/issue/${key}?fields=summary,description,status,created,updated,resolutiondate,issuelinks,parent,labels`
    );
  if (!issueRes.ok) {
    const body = await issueRes.text();
    console.error("issue read failed", issueRes.status, body.slice(0, 500));
    const hint =
      issueRes.status === 404
        ? " It does not exist or you do not have permission to view it."
        : "";
    return { error: `Could not read ${key} (HTTP ${issueRes.status}).${hint}` };
  }
  const issue = await issueRes.json();
  const f = issue.fields || {};

  const siteUrl = base || (await getSiteUrl(issue.self));
  const link = (k) => `${siteUrl}/browse/${k}`;

  // 2. Comments and remote links, fetched in parallel.
  //    "-created" = newest first: on long-running issues the latest comments
  //    are the most likely to contain a changed decision, so those are the
  //    ones we must not drop when we hit the limit.
  const [commentsRes, remoteRes] = await Promise.all([
    api
      .asUser()
      .requestJira(
        route`/rest/api/3/issue/${key}/comment?orderBy=-created&maxResults=${LIMITS.comments}`
      ),
    api.asUser().requestJira(route`/rest/api/3/issue/${key}/remotelink`),
  ]);
  const commentsJson = commentsRes.ok ? await commentsRes.json() : { comments: [], total: 0 };
  const remote = remoteRes.ok ? await remoteRes.json() : [];

  // Put comments back in reading order (oldest first) for the model.
  const rawComments = (commentsJson.comments || []).slice().reverse();
  const commentsTotal = commentsJson.total ?? rawComments.length;

  // 3. Linked issues and the parent: read their descriptions too.
  const relatedRefs = [];
  if (f.parent?.key) relatedRefs.push({ key: f.parent.key, relationship: "parent" });
  for (const l of f.issuelinks || []) {
    const other = l.outwardIssue || l.inwardIssue;
    if (!other?.key) continue;
    relatedRefs.push({
      key: other.key,
      relationship: l.outwardIssue ? l.type?.outward : l.type?.inward,
    });
  }
  const relatedToRead = relatedRefs.slice(0, LIMITS.relatedIssues);

  // 4. Find Confluence pages from three places, removing duplicates by id:
  //    formal remote links, smart links in the description, and smart links
  //    in comments.
  const candidates = [];
  for (const r of remote) {
    candidates.push({ title: r.object?.title, url: r.object?.url, foundIn: "remote link" });
  }
  for (const url of collectAdfUrls(f.description)) {
    candidates.push({ title: undefined, url, foundIn: "issue description" });
  }
  for (const c of rawComments) {
    for (const url of collectAdfUrls(c.body)) {
      candidates.push({ title: undefined, url, foundIn: `comment by ${c.author?.displayName}` });
    }
  }
  const seenPageIds = new Set();
  const confluenceRefs = [];
  const otherLinks = [];
  const seenOtherUrls = new Set();
  for (const c of candidates) {
    const pageId = confluencePageIdFromUrl(c.url);
    if (pageId) {
      if (!seenPageIds.has(pageId)) {
        seenPageIds.add(pageId);
        confluenceRefs.push({ ...c, pageId });
      }
    } else if (c.url && c.foundIn === "remote link" && !seenOtherUrls.has(c.url)) {
      // Only formal remote links count as "other links"; ordinary URLs in
      // text are already visible to the model inside the text itself.
      seenOtherUrls.add(c.url);
      otherLinks.push({ title: c.title, url: c.url });
    }
  }

  // 5. Read the related issues and Confluence pages in parallel.
  const [relatedIssues, confluencePages] = await Promise.all([
    Promise.all(relatedToRead.map((r) => readRelatedIssue(r.key, r.relationship, link))),
    Promise.all(
      confluenceRefs.slice(0, LIMITS.confluencePages).map(async (r) => ({
        ...(await readConfluencePage(r.pageId, r.title, r.url)),
        foundIn: r.foundIn,
      }))
    ),
  ]);

  // Tell the model when we hit a limit, so it can mention it under "Gaps"
  // instead of assuming it saw everything.
  const truncated = [];
  if (commentsTotal > rawComments.length) {
    truncated.push(`Only the newest ${rawComments.length} of ${commentsTotal} comments were read.`);
  }
  if (relatedRefs.length > relatedToRead.length) {
    truncated.push(`Only ${relatedToRead.length} of ${relatedRefs.length} linked issues were read.`);
  }
  if (confluenceRefs.length > LIMITS.confluencePages) {
    truncated.push(
      `Only ${LIMITS.confluencePages} of ${confluenceRefs.length} linked Confluence pages were read.`
    );
  }

  console.log(
    "evidence",
    JSON.stringify({
      key,
      comments: rawComments.length,
      relatedIssues: relatedIssues.length,
      confluence: confluencePages.map((p) => ({ title: p.title, error: p.error })),
    })
  );

  return {
    issue: {
      key: issue.key || key,
      url: link(issue.key || key),
      summary: f.summary,
      status: f.status?.name,
      created: toUtc(f.created),
      updated: toUtc(f.updated),
      resolved: toUtc(f.resolutiondate),
      labels: f.labels,
      description: clip(adfToText(f.description).trim()),
    },
    comments: rawComments.map((c) => ({
      author: c.author?.displayName,
      created: toUtc(c.created),
      updated: toUtc(c.updated),
      text: clip(adfToText(c.body).trim()),
      url: `${link(issue.key || key)}?focusedCommentId=${c.id}`,
    })),
    relatedIssues,
    confluencePages,
    otherLinks,
    truncated,
  };
}
