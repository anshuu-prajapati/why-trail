# Why Trail

**Know why before you change it.** Why Trail finds the reason behind a Jira
issue (in its description, comments, related issues and linked Confluence pages),
cites every source, and warns you when a Confluence page has been overtaken by a
newer decision in Jira. It does this for people in Jira, for Rovo chat, and for
AI coding agents through MCP.

> Codegeist 2026 · Category: **Apps for Software Teams** · Bonus: **Best app with Atlassian MCP**, **Best Rovo agent**
>
> **[Install Why Trail (Jira + Confluence)](https://developer.atlassian.com/console/install/b7841e7c-d24c-4d70-820d-94609296b3c4?signature=AYABeF5lzlI77AcVik%2FNp1qMv2MAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB2Mfyx1IA25ORSevkDjMJLQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDHYmdpPJ8nvcB80csgIBEIA7oXkVh0HwnoOQUwzseeToTnvF8EQ074IOSBbtK4WtD1kqQu9TAlScUxybk8zEEvhaQHgFVwihiisqXqMAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgG6zc9g6WhVD8puLjgHP5WqAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMh7rL2YvOs09lAfpdAgEQgDvBix8PSDQnjbFwCQX2414oxDXwpynkLaZRWiXdq3tjDf2NVfBnmD3QcqvsPPQfhU4j2o2sJ98imwYv8QAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAQTPTp7dVkmcUl9lJQqFR6EAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxeGZJgsn%2BjB%2FmvwKYCARCAO%2FwFdWwwyvwPo9xfGq8ElH4c4u7J4EogceV8vojH9bMAFwX9GsC0RPIPi%2FMLD5YKx4DlqqpQZ1GFVaxCAgAAAAAMAAAQAAAAAAAAAAAAAAAAAIHfASwOUWxBpdi6dEtq2qD%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLTu6Dttxre7m3T0dviMVuz3ZyAKTT7Fef0QYxBf5HaFYrRrMYP4pgwfQKeIXAsB5zbiikf9z7DsXfL3B0MZu1dzXo%3D&product=confluence&product=jira)** · **[Demo video (YouTube)](https://youtu.be/W5CVWurUDcc)**

---

## The problem

Every team has code and configuration that look wrong but are deliberate: a
retry limit of 5, a disabled test, a strange timeout. The reason is buried in a
Jira comment from months ago, or in a Confluence page that nobody updated after
the decision changed.

- **People** waste time rediscovering history, or undo decisions by accident.
- **AI coding agents** make it worse. They "clean up" deliberate code within
  seconds, because they only see the code, never the history behind it.
- **Documentation drifts.** The Confluence page says 3, a later Jira comment says
  5, and nobody notices until something breaks.

## What Why Trail does

| Where | What you get |
|-------|--------------|
| **Jira issue view** (sidebar panel) | Shows whether a reason is recorded. Warns when a linked Confluence page is contradicted by a newer comment. Lists the recorded reasons with links, and a decision trail in date order. Includes **Ask Why Trail** and **Record decision** buttons. |
| **Rovo chat** (`Why Trail` agent) | Answers "why was this built this way?" with Answer, Evidence, Confidence, Conflict and Gaps. It only uses evidence it retrieved; when nothing is recorded it says "No recorded reason found". Works with an issue key or plain keywords. |
| **Any MCP client** (Claude Code, Cursor, …) | Two tools, `fetch-issue-context` and `search-decisions`, plus an open-source [`skill.md`](skills/why-trail/SKILL.md) that teaches coding agents to check the reason before changing code. |

### What sets it apart

1. **It detects stale documentation with plain code, not AI.** If a Jira comment
   written *after* a linked Confluence page's last edit gives a different value
   for the same thing ("retries to 5" vs "Max retries: 3"), Why Trail flags it.
   The same check feeds the panel, Rovo and MCP, so every surface agrees
   ([src/analysis.js](src/analysis.js)).
2. **It is honest.** If no reason is recorded it says so, instead of inventing
   one.
3. **It closes the loop.** **Record decision** writes a structured "Decision
   record" comment, which Why Trail then treats as the strongest evidence. The
   next person, or the next agent, finds the reason straight away.
4. **It is built for AI coding agents.** An agent that is about to change
   `MAX_RETRIES` finds `OD-2` in `git log`, calls Why Trail, and stops to ask
   before undoing a deliberate decision.

---

## Install (for judges)

**Requirements:** an Atlassian Cloud site with **Jira** and **Confluence**.
**Rovo** must be enabled for the chat agent; the Jira panel and MCP work
without the chat.

1. Open the **Install Why Trail** link at the top of this page, choose your
   site, and approve. The link installs the app for both **Jira** and
   **Confluence**.
2. Approve the permissions. Why Trail asks for:

   | Scope | Why |
   |-------|-----|
   | `read:jira-work` | Read issues, comments and links |
   | `write:jira-work` | Only used by **Record decision**, to add a comment as you |
   | `read:page:confluence` | Read linked Confluence pages |
   | `search:confluence` | Find pages by keyword (`search-decisions`) |

   Every request runs **as the signed-in user** (`asUser()`), so people only see
   issues and pages they already have access to. Why Trail stores no data.

## Create the demo data (about 5 minutes)

The order matters: create the Confluence page **before** the comment that
contradicts it.

1. **Confluence:** in any space, create a page titled **Payment retry design**
   with this text, and publish it:
   > Decision: use a retry queue with 3 attempts (see OD-2).
   > Why 3 attempts: in testing, the payment provider recovered within two
   > retries in most cases, and a fourth added unnecessary load.
   > Direct calls with a longer timeout were rejected because they only hid the problem.
2. **Jira:** create a project **Orders Demo** (key `OD`, any template), then:
   - **OD-1** (Bug): *Duplicate orders when payment times out*. Description:
     `Customers were charged twice when the payment provider timed out.`
   - **OD-2** (Task): *Add retry queue for payments*
     - Link it to OD-1 ("relates to").
     - Link the **Payment retry design** page: use **Confluence content → +**
       on the issue, or paste the page URL into the description.
     - Comment 1: `We chose a retry queue with 3 attempts instead of direct calls, because timeouts caused duplicate orders.`
     - Comment 2: `Update: after the provider outage we raised retries from 3 to 5. Production runs 5 retries; the design page has not been updated yet.`
   - **OD-3** (Task): *Use batch size of 50 for exports*. No description or comments.

## Try it

**1. Jira panel.** Open **OD-2** and expand **Why Trail** in the right-hand
sidebar. You should see:

- **Reason recorded**, with both reasons and links;
- the warning **"Linked page may be out of date"**: Payment retry design says
  `retry = 3` (it says "3 attempts"), Comment 2 says `5`;
- the trail: issue created → page updated → comments.

Open **OD-3**: **No recorded reason**. Click **Record decision**, fill it in,
and see the panel update.

**2. Rovo chat.** Open Rovo, choose the **Why Trail** agent, and ask:

| Ask | Expected |
|-----|----------|
| `Why was OD-2 built this way?` | Reason with sources, a **Conflict** line naming 3 vs 5, Confidence at most Medium |
| `Why do we retry payment webhooks?` | No key needed: it searches Jira and Confluence and finds OD-2 |
| `Why was OD-3 done?` | "No recorded reason found." |

The panel's **Ask Why Trail** button opens this chat for you.

**3. MCP (Claude Code or any MCP client).**

```bash
claude mcp add --transport http why-trail https://mcp.atlassian.com/forge/b7841e7c-d24c-4d70-820d-94609296b3c4
```

Sign in with Atlassian on first use. Then ask: *"Use Why Trail: what is the
history behind OD-2?"*. To give your agent the habit of checking first, copy
[`skills/why-trail/`](skills/why-trail/SKILL.md) into `.claude/skills/` in your
repository.

---

## How it works

```
 Jira issue panel ─┐                       ┌─ Jira REST (issue, comments,
 (UI Kit)          │  resolver.js          │  remote links, search)
                   ├──────────┐            │
 Rovo agent ───────┤  why.js  ├─ evidence.js ─┤
 (rovo:agent)      │ (actions)│  (asUser)  │
                   │          │            └─ Confluence REST (pages, CQL search)
 MCP clients ──────┘──────────┘
 (rovo:mcp)                  └─ analysis.js: reasons, conflicts, timeline
                                (pure code, unit tested)
```

| Forge module | Key | Purpose |
|--------------|-----|---------|
| `action` | `fetch-issue-context` | Evidence for one issue key |
| `action` | `search-decisions` | Keyword search across Jira and Confluence, then evidence for the top matches |
| `rovo:agent` | `why-trail-agent` | The chat agent and its evidence-only prompt |
| `rovo:mcp` | `why-trail-mcp` | Exposes both actions as MCP tools |
| `jira:issueContext` | `why-trail-panel` | Sidebar panel (UI Kit) |

**What it reads for each issue:** the description, up to 50 newest comments,
the parent and up to 5 linked issues (with descriptions), and up to 5
Confluence pages found in remote links, description smart links and comment
smart links. When it hits a limit, it says so in its answer instead of
silently ignoring the rest.

### Limitations

- Conflict detection compares **numbers attached to the same word** ("retries
  3" vs "retries to 5"). Disagreements in wording ("use Redis" vs "use
  Postgres") are left to the Rovo agent, which compares the text itself.
- It reads pages linked from the issue (or found by search), not every page in
  the site.

## Development

```bash
npm install
npm test            # unit tests for analysis and text helpers (Node's built-in runner)
forge lint
forge deploy -e development
forge install --site <your-site>.atlassian.net --product jira -e development
```

Source layout:

| Path | What |
|------|------|
| [src/why.js](src/why.js) | Rovo action and MCP tool handlers |
| [src/resolver.js](src/resolver.js) | Backend for the Jira panel (`getTrail`, `recordDecision`) |
| [src/evidence.js](src/evidence.js) | All Jira and Confluence API calls |
| [src/analysis.js](src/analysis.js) | Reason, conflict and timeline detection (no API calls) |
| [src/text.js](src/text.js) | ADF to text, URL parsing, keyword cleaning |
| [src/frontend/index.jsx](src/frontend/index.jsx) | The UI Kit panel |
| [skills/why-trail/SKILL.md](skills/why-trail/SKILL.md) | Open-source skill for third-party coding agents |
| [test/](test/) | Unit tests |

## License

[MIT](LICENSE)
