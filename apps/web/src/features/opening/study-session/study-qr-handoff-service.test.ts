import { describe, expect, it } from "vitest";
import { buildQrSvgDataUri } from "@aistudy/ui";
import { commitQrUploadImage, inspectQrUploadTicket, issueQrUploadTicket } from "../practice/qr-upload-service";
import { issueStudyQrHandoff, pollStudyQrHandoff } from "./study-qr-handoff-service";

const scopeA = {
  workspaceId: "11111111-1111-4111-8111-111111111111",
  ownerUserId: "22222222-2222-4222-8222-222222222222",
};
const scopeB = {
  workspaceId: "33333333-3333-4333-8333-333333333333",
  ownerUserId: "44444444-4444-4444-8444-444444444444",
};
const SAMPLE_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

describe("study-qr-handoff-service (owner-scoped blackbox QR)", () => {
  it("isolates write-only mobile upload from desktop pickup across users and public routes", () => {
    const ticket = issueStudyQrHandoff(scopeA, { attemptId: "att-study-1", revision: 1, nowMs: 10_000 });
    expect(ticket.mobilePath).toBe(`/try?qr=${encodeURIComponent(ticket.token)}`);

    const committed = commitQrUploadImage({
      token: ticket.token,
      uploadRequestId: "req-1",
      imageDataUrl: SAMPLE_PNG,
      imageWidth: 800,
      imageHeight: 600,
      nowMs: 12_000,
    });
    expect(committed.status).toBe("ready");
    // Mobile write-only uploader never receives the image back.
    if (committed.status === "ready") expect(committed.imageDataUrl).toBe("");

    // Public workbench endpoint without ownerScopeKey cannot even observe metadata of an authenticated study ticket.
    const publicRead = inspectQrUploadTicket({ token: ticket.token, readToken: ticket.readToken, nowMs: 13_000 });
    expect(publicRead).toEqual({ status: "expired" });

    // Another authenticated owner cannot observe or read scopeA's draft even with readToken.
    const otherOwnerRead = pollStudyQrHandoff(scopeB, { token: ticket.token, readToken: ticket.readToken, nowMs: 13_000 });
    expect(otherOwnerRead).toEqual({ status: "expired" });

    // Matching owner without readToken sees ready metadata but never image bytes.
    const noReadToken = pollStudyQrHandoff(scopeA, { token: ticket.token, nowMs: 13_000 });
    expect(noReadToken.status).toBe("ready");
    if (noReadToken.status === "ready") expect(noReadToken.imageDataUrl).toBe("");

    // Only matching owner + matching readToken receives the image.
    const ownerRead = pollStudyQrHandoff(scopeA, { token: ticket.token, readToken: ticket.readToken, nowMs: 13_000 });
    expect(ownerRead.status).toBe("ready");
    if (ownerRead.status === "ready") expect(ownerRead.imageDataUrl).toBe(SAMPLE_PNG);
  });

  it("rejects non-raster SVG uploads for owner-scoped study tickets and malformed tokens", () => {
    const ticket = issueStudyQrHandoff(scopeA, { nowMs: 20_000 });
    const svgAttempt = commitQrUploadImage({
      token: ticket.token,
      uploadRequestId: "req-svg",
      imageDataUrl: "data:image/svg+xml;base64,PHN2Zy8+",
      imageWidth: 400,
      imageHeight: 400,
      nowMs: 21_000,
    });
    expect(svgAttempt).toEqual({ status: "stale" });
    expect(pollStudyQrHandoff(scopeA, { token: "<script>" })).toEqual({ status: "expired" });
  });

  it("isolates public workbench pool from authenticated study tickets under eviction pressure", () => {
    const studyTicket = issueStudyQrHandoff(scopeA, { nowMs: 30_000 });
    let lastPublicToken = "";
    for (let i = 0; i < 60; i += 1) {
      lastPublicToken = issueQrUploadTicket({ attemptId: `pub-${i}`, revision: 0, nowMs: 30_000 + i }).token;
    }
    // Public flood cannot evict authenticated study ticket, and authenticated poll cannot observe public tickets.
    expect(pollStudyQrHandoff(scopeA, { token: studyTicket.token, nowMs: 31_000 }).status).toBe("pending");
    expect(pollStudyQrHandoff(scopeA, { token: lastPublicToken, nowMs: 31_000 })).toEqual({ status: "expired" });
  });

  it("encodes distinct ISO/IEC 18004 QR SVG matrices for distinct ticket URLs", () => {
    const t1 = issueStudyQrHandoff(scopeA, { nowMs: 40_000 });
    const t2 = issueStudyQrHandoff(scopeA, { nowMs: 40_100 });
    const uri1 = buildQrSvgDataUri(`https://23.251.32.22:18443${t1.mobilePath}`);
    const uri2 = buildQrSvgDataUri(`https://23.251.32.22:18443${t2.mobilePath}`);
    expect(uri1.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(uri1).not.toBe(uri2);
  });
});
