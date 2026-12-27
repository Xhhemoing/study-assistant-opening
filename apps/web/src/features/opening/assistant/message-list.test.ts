import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Composer, logicalSendFingerprint, nextClientKey } from "./composer";
import { turnRecordSchema } from "@aistudy/contracts";
import { CLARIFY_FOLLOW_UP, MessageList } from "./message-list";
import { createOpeningApi } from "../client/api";
import { resolveChatMessages } from "./message-model";
import { citationChipLabel, parseSourceViewerSearchParams, sourceDownloadHref, sourceViewerHref } from "../inbox/source-viewer";
import { citationReaderTarget } from "../inbox/citation-reader-host";

describe("logical send clientKey", () => {
  let n = 0;
  const mint = () => `ck-test-${++n}`;

  it("reuses the clientKey when the same unconfirmed intent is retried", () => {
    const fingerprint = logicalSendFingerprint({ text: "解释牛顿第二定律", mode: "explain" });
    const first = nextClientKey({
      clientKey: null,
      fingerprint: null,
      nextFingerprint: fingerprint,
      mint,
    });
    const retry = nextClientKey({
      clientKey: first.clientKey,
      fingerprint: first.fingerprint,
      nextFingerprint: fingerprint,
      mint,
    });

    expect(retry.clientKey).toBe(first.clientKey);
    expect(retry.clientKey).toBe("ck-test-1");
  });

  it("mints a new clientKey when the message changes", () => {
    const first = nextClientKey({
      clientKey: "ck-held",
      fingerprint: logicalSendFingerprint({ text: "旧问题", mode: "explain" }),
      nextFingerprint: logicalSendFingerprint({ text: "新问题", mode: "explain" }),
      mint,
    });

    expect(first.clientKey).not.toBe("ck-held");
    expect(first.fingerprint).toBe(logicalSendFingerprint({ text: "新问题", mode: "explain" }));
  });

  it("mints a new clientKey after a successful send clears the held key", () => {
    const fingerprint = logicalSendFingerprint({ text: "下一问", mode: "hint" });
    const next = nextClientKey({
      clientKey: null,
      fingerprint: null,
      nextFingerprint: fingerprint,
      mint,
    });

    expect(next.clientKey).not.toBe("ck-test-1");
    expect(next.fingerprint).toBe(fingerprint);
  });

  it("treats a changed mode as a different logical send", () => {
    const held = logicalSendFingerprint({ text: "同一句", mode: "explain" });
    const changed = logicalSendFingerprint({ text: "同一句", mode: "hint" });
    const next = nextClientKey({
      clientKey: "ck-held",
      fingerprint: held,
      nextFingerprint: changed,
      mint,
    });

    expect(changed).not.toBe(held);
    expect(next.clientKey).not.toBe("ck-held");
    expect(next.fingerprint).toBe(changed);
  });

  it("binds source ids, page, and chunk so text+mode alone cannot reuse the key", () => {
    const text = "解释这一页";
    const mode = "explain" as const;
    const sourceA = "11111111-1111-4111-8111-111111111111";
    const sourceB = "22222222-2222-4222-8222-222222222222";
    const chunk = "33333333-3333-4333-8333-333333333333";
    const held = logicalSendFingerprint({
      text, mode, sourceIds: [sourceB, sourceA], currentPage: 2, chunkId: chunk,
    });
    const sameMaterials = logicalSendFingerprint({
      text, mode, sourceIds: [sourceA, sourceB], currentPage: 2, chunkId: chunk,
    });
    const otherPage = logicalSendFingerprint({
      text, mode, sourceIds: [sourceA, sourceB], currentPage: 3, chunkId: chunk,
    });
    const textOnly = logicalSendFingerprint({ text, mode });

    expect(sameMaterials).toBe(held);
    expect(otherPage).not.toBe(held);
    expect(textOnly).not.toBe(held);
    const retry = nextClientKey({
      clientKey: "ck-held",
      fingerprint: held,
      nextFingerprint: sameMaterials,
      mint,
    });
    expect(retry.clientKey).toBe("ck-held");
  });

  it("reuses the held key for an explicit outcome_unknown retry", () => {
    const fingerprint = logicalSendFingerprint({
      text: "同一问", mode: "explain", sourceIds: [], currentPage: null, chunkId: null,
    });
    const retry = nextClientKey({
      clientKey: "ck-unknown", fingerprint, nextFingerprint: fingerprint, mint,
    });
    expect(retry.clientKey).toBe("ck-unknown");
  });
});

describe("opening assistant copy", () => {
  it("describes free conversation in the composer", () => {
    const html = renderToStaticMarkup(createElement(Composer, {
      draft: "",
      onDraftChange: () => undefined,
      onSubmit: () => undefined,
    }));

    expect(html).toContain("自由交流，或基于已选材料提问…");
  });

  it("invites free conversation when no messages exist", () => {
    const html = renderToStaticMarkup(createElement(MessageList, {
      messages: [],
    }));

    expect(html).toContain("自由交流");
    expect(html).not.toContain("指定材料后即可提问");
  });
});

describe("MessageList", () => {
  it("renders model text as text instead of executable HTML", () => {
    const html = renderToStaticMarkup(createElement(MessageList, {
      messages: [{
        id: "turn-html",
        role: "assistant",
        text: "<script>alert('xss')</script>",
        citationLabels: [],
        citations: [],
        status: "complete",
      }],
    }));

    expect(html).toContain("&lt;script&gt;alert(&#x27;xss&#x27;)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert");
  });

  // LAB-U01 (ported from 05ffeec): an ordinary failure keeps the red failure line.
  it("keeps the red failure line for an ordinary failed assistant turn", () => {
    const html = renderToStaticMarkup(createElement(MessageList, {
      messages: [{ id: "turn-f", role: "assistant", text: "provider rejected the request", citationLabels: [], status: "failed" }],
    }));
    expect(html).toContain("这次没有得到回答。");
    expect(html).not.toContain(CLARIFY_FOLLOW_UP);
    expect(html).not.toContain("provider rejected the request");
  });

  it("renders a user cancellation once, with a neutral restart action", () => {
    const html = renderToStaticMarkup(createElement(MessageList, {
      messages: [{ id: "turn-stop", role: "assistant", text: "已停止这次回答。", citationLabels: [], status: "failed" }],
      retryTurnId: "turn-stop", onRetry: () => undefined,
    }));
    expect(html).toContain("已停止。");
    expect(html).toContain("重新回答");
    expect(html).not.toContain("已停止这次回答。");
    expect(html).not.toContain("这次没有得到回答。");
  });
  // LAB-U01: after a reload a `clarify` turn comes back through the real client +
  // contract parse and renders as a Clarify follow-up, without the red failure line.
  it("renders a reloaded clarify turn as a Clarify follow-up, parsed through the real turn contract", async () => {
    const conversationId = "22222222-2222-4222-8222-222222222222";
    const refusal = "这一页不在所选材料里，请重新选择材料和页码。";
    const body = [
      { id: "11111111-1111-4111-8111-111111111111", conversationId, role: "user", text: "第 3 页的公式怎么来的",
        citations: [], createdAt: "2026-10-06T00:00:00.000Z", mode: "explain", status: "complete" },
      { id: "33333333-3333-4333-8333-333333333333", conversationId, role: "assistant", text: refusal,
        citations: [], createdAt: "2026-10-06T00:00:01.000Z", mode: "explain", status: "clarify" },
    ];
    expect(turnRecordSchema.parse(body[1]).status).toBe("clarify");
    const api = createOpeningApi((async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch);
    const turns = await api.listTurns(conversationId);
    const { messages } = resolveChatMessages({ resume: null, turns });
    expect(messages[1]).toMatchObject({ role: "assistant", status: "clarify", text: refusal });

    const html = renderToStaticMarkup(createElement(MessageList, { messages }));
    expect(html).toContain(`>${refusal}<`);
    expect(html).toContain(CLARIFY_FOLLOW_UP);
    expect(html).not.toContain("这次没有得到回答");
    expect(html).not.toContain("text-red-700");
  });

  it("keeps outcome_unknown and unconfirmed charges distinct from failure", () => {
    const html = renderToStaticMarkup(createElement(MessageList, {
      messages: [{
        id: "turn-1",
        role: "assistant",
        text: "provider timeout",
        citationLabels: [],
        status: "outcome_unknown",
      }],
    }));

    expect(html).toContain("这次回答未能确认是否生成成功");
    expect(html).toContain("不会自动再问一次，这次的用量还在确认");
    expect(html).not.toContain("这次没有得到回答");
  });

  it("opens the cited source version instead of the unlabeled latest file", () => {
    const sourceId = "22222222-2222-4222-8222-222222222222";
    const html = renderToStaticMarkup(createElement(MessageList, {
      messages: [{
        id: "turn-cite",
        role: "assistant",
        text: "见材料第 2 页",
        citationLabels: ["p.2"],
        citations: [{
          chunkId: "44444444-4444-4444-8444-444444444444",
          sourceId,
          sourceVersion: 3,
          label: "p.2",
        }],
        status: "complete",
      }],
      currentVersions: { [sourceId]: 5 },
    }));

    const viewerHref = sourceViewerHref(sourceId, 3, { chunkId: "44444444-4444-4444-8444-444444444444" }).replaceAll("&", "&amp;");
    expect(html).toContain(`href="${viewerHref}"`);
    expect(html).toContain(`href="${sourceDownloadHref(sourceId, 3)}"`);
    expect(html).not.toContain(">v3<");
    expect(html).toContain("当前材料已更新");
    expect(html).toContain("p.2");
    expect(html).toContain("这份材料之后已有更新");
  });

  it("points inline [k] at the same place as the k-th 出处 chip", () => {
    const sourceId = "22222222-2222-4222-8222-222222222222";
    const citation = (chunk: string, page: number) => ({ chunkId: chunk, sourceId, sourceVersion: 3, label: `p.${page}`, page });
    const html = renderToStaticMarkup(createElement(MessageList, {
      proseEnabled: true,
      messages: [{
        id: "turn-inline",
        role: "assistant",
        text: "定义见第 2 页[2]。",
        citationLabels: [],
        citations: [1, 2].map(paragraph => ({ ...citation("44444444-4444-4444-8444-444444444442", 2), paragraph })),
        status: "complete",
      }],
    }));
    const inline = html.match(/<sup[^>]*><a href="([^"]+)"/)?.[1];
    expect(inline).toBe(sourceViewerHref(sourceId, 3, { page: 2, chunkId: "44444444-4444-4444-8444-444444444442", paragraph: 2 }).replaceAll("&", "&amp;"));
    expect(html.split(`href="${inline}"`).length - 1).toBe(2);
  });

  it("primary chip href includes page when citation.page is set and label is readable", () => {
    const sourceId = "22222222-2222-4222-8222-222222222222";
    const html = renderToStaticMarkup(createElement(MessageList, {
      messages: [{
        id: "turn-page",
        role: "assistant",
        text: "见第 3 页",
        citationLabels: ["notes.pdf · 第 3 页"],
        citations: [{
          chunkId: "44444444-4444-4444-8444-444444444444",
          sourceId,
          sourceVersion: 1,
          label: "source uuid v1 page 3",
          page: 3,
        }],
        status: "complete",
      }],
      sourceNames: { [sourceId]: "notes.pdf" },
    }));

    const viewerHref = sourceViewerHref(sourceId, 1, { page: 3, chunkId: "44444444-4444-4444-8444-444444444444" }).replaceAll("&", "&amp;");
    expect(html).toContain(`href="${viewerHref}"`);
    expect(html).toContain("page=3");
    expect(html).toContain(citationChipLabel({
      label: "source uuid v1 page 3",
      page: 3,
      sourceName: "notes.pdf",
    }));
    expect(html).toContain("notes.pdf · 第 3 页");
    expect(html).toContain(`href="${sourceDownloadHref(sourceId, 1, 3)}"`);
  });

  it("opens the same bounded media range from tutor inline and chip links", () => {
    const sourceId = "22222222-2222-4222-8222-222222222222";
    const media = { startMs: 0, endMs: 9_500, keyframeChunkId: "frame-1" };
    const html = renderToStaticMarkup(createElement(MessageList, {
      proseEnabled: true,
      messages: [{
        id: "turn-media",
        role: "assistant",
        text: "听这一段[1]。",
        citationLabels: [],
        citations: [{ chunkId: "44444444-4444-4444-8444-444444444444", sourceId, sourceVersion: 3, label: "lecture", ...media }],
        status: "complete",
      }],
    }));
    const escapedHref = html.match(/<sup[^>]*><a href="([^"]+)"/)?.[1];
    expect(escapedHref).toBe(sourceViewerHref(sourceId, 3, media).replaceAll("&", "&amp;"));
    expect(html.split(`href="${escapedHref}"`).length - 1).toBe(2);
    const href = escapedHref!.replaceAll("&amp;", "&");
    const origin = "https://study.example";
    expect(citationReaderTarget({
      href,
      origin,
      button: 0,
    })).toEqual({
      sourceId, version: 3, ...media,
    });
    expect(parseSourceViewerSearchParams(Object.fromEntries(new URL(href, origin).searchParams)))
      .toEqual({ sourceId, version: 3, ...media });
  });

  it("shows a general badge when materials were selected but citations are empty", () => {
    const html = renderToStaticMarkup(createElement(MessageList, {
      messages: [{
        id: "turn-general",
        role: "assistant",
        text: "这是一般说明",
        citationLabels: [],
        citations: [],
        status: "complete",
        hadMaterialContext: true,
      }],
    }));
    expect(html).toContain("一般说明（未引用材料）");
    expect(html).not.toContain("出处：");
  });

  it("keeps 出处 chips when citations are present and does not show the general badge", () => {
    const html = renderToStaticMarkup(createElement(MessageList, {
      messages: [{
        id: "turn-cited",
        role: "assistant",
        text: "见材料",
        citationLabels: ["p.1"],
        citations: [{
          chunkId: "44444444-4444-4444-8444-444444444444",
          sourceId: "22222222-2222-4222-8222-222222222222",
          sourceVersion: 1,
          label: "p.1",
        }],
        status: "complete",
        hadMaterialContext: true,
      }],
    }));
    expect(html).toContain("出处：");
    expect(html).toContain("p.1");
    expect(html).not.toContain("一般说明（未引用材料）");
  });

  it("does not show a general badge for free-chat answers with no material context", () => {
    const html = renderToStaticMarkup(createElement(MessageList, {
      messages: [{
        id: "turn-free",
        role: "assistant",
        text: "自由交流回答",
        citationLabels: [],
        citations: [],
        status: "complete",
        hadMaterialContext: false,
      }],
    }));
    expect(html).not.toContain("一般说明（未引用材料）");
    expect(html).not.toContain("出处：");
  });

  it("renders study-desk capsules, touch peek/autoplay controls, and collapses multiple same-source citations", () => {
    const sourceA = "22222222-2222-4222-8222-222222222222";
    const sourceB = "33333333-3333-4333-8333-333333333333";
    const html = renderToStaticMarkup(createElement(MessageList, {
      proseEnabled: true,
      sourceNames: { [sourceA]: "讲义.pdf", [sourceB]: "课堂.mp3" },
      messages: [{
        id: "turn-collapse",
        role: "assistant",
        text: "推导见讲义[1][2]，口述见课堂[3]。",
        citationLabels: [],
        citations: [
          { chunkId: "44444444-4444-4444-8444-444444444441", sourceId: sourceA, sourceVersion: 1, label: "p.11", page: 11 },
          { chunkId: "44444444-4444-4444-8444-444444444442", sourceId: sourceA, sourceVersion: 1, label: "p.12", page: 12 },
          { chunkId: "44444444-4444-4444-8444-444444444443", sourceId: sourceB, sourceVersion: 2, label: "38:20", startMs: 2_300_000, endMs: 2_315_000 },
        ],
        status: "complete",
      }],
    }));
    expect(html).toContain("讲义 p.11");
    expect(html).toContain("课堂 38:20–38:35");
    expect(html).toContain(`data-citation-source-toggle="${sourceA}"`);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("+1");
    expect(html).toContain('data-citation-peek-trigger="true"');
    expect(html).toContain('data-citation-autoplay="true"');
    expect(html).toContain('data-citation-kind="document"');
    expect(html).toContain('data-citation-kind="media"');
    expect(html).not.toContain("讲义 p.12");
  });
});

it("offers hint starters for an empty contextual conversation", () => {
  const html = renderToStaticMarkup(createElement(MessageList, { messages: [], compact: true, studyMode: true, onPrompt: () => {} }));
  expect(html).toContain("当前这一步");
  expect(html).toContain("给我一个提示");
  expect(html).not.toContain("今天，想弄懂什么");
  expect(html).not.toContain("检验自己的理解");
});

it("renders the explicit synthesis badge for every agent assistant reply", () => {
  const html = renderToStaticMarkup(createElement(MessageList, {
    agent: true,
    proseEnabled: false,
    messages: [{ id: "agent-answer", role: "assistant", text: "这是探索回答", citationLabels: [], citations: [], status: "complete" }],
  }));
  expect(html).toContain('data-ai-content-label="assistant"');
  expect(html).toContain('data-ai-synthesis-badge="explicit"');
  expect(html).toContain("AI 辅助生成 · AIstudy");
});

it("does not badge failed or outcome-unknown assistant states as generated replies", () => {
  for (const status of ["failed", "outcome_unknown"] as const) {
    const html = renderToStaticMarkup(createElement(MessageList, {
      agent: true,
      proseEnabled: false,
      messages: [{ id: `agent-${status}`, role: "assistant", text: "状态", citationLabels: [], citations: [], status }],
    }));
    expect(html).not.toContain('data-ai-synthesis-badge="explicit"');
  }
});
