import { describe, expect, it } from "vitest";
import { conversationObjectHref } from "./conversation-links";
const id = "11111111-1111-4111-8111-111111111111";
describe("explicit object conversation links", () => {
  it("preserves an object's real identity, location and fragment while carrying only a conversation id", () => {
    const result = new URL(conversationObjectHref("/opening/library?tab=materials&source=source&version=2&page=3#selection", id), "https://study.invalid");
    expect(result.searchParams.get("source")).toBe("source"); expect(result.searchParams.get("version")).toBe("2");
    expect(result.searchParams.get("page")).toBe("3"); expect(result.searchParams.get("conversation")).toBe(id); expect(result.hash).toBe("#selection");
  });
  it.each(["https://example.com/opening/library", "//example.com/opening/library", "/api/opening/conversations", "/opening/settings", "/opening/assistant", "/opening/\\evil"])("does not carry identity into unsupported destinations %s", href => {
    expect(conversationObjectHref(href, id)).toBe(href);
  });
  it("preserves conversation identity on course handout routes while rejecting incomplete or extra paths", () => {
    const courseId = "22222222-2222-4222-8222-222222222222";
    const activityId = "33333333-3333-4333-8333-333333333333";
    const result = new URL(conversationObjectHref(`/opening/courses/${courseId}/handouts/${activityId}?view=read#section`, id), "https://study.invalid");
    expect(result.pathname).toBe(`/opening/courses/${courseId}/handouts/${activityId}`);
    expect(result.searchParams.get("view")).toBe("read");
    expect(result.searchParams.get("conversation")).toBe(id);
    expect(result.hash).toBe("#section");
    for (const bad of [
      `/opening/courses/${courseId}/handouts`,
      `/opening/courses/${courseId}/handouts/not-a-uuid`,
      `/opening/courses/${courseId}/handouts/${activityId}/extra`,
      `/opening/courses/${courseId}/handouts/${activityId}/../study`,
    ]) {
      expect(conversationObjectHref(bad, id)).toBe(bad);
    }
  });
  it("preserves conversation identity on teachback and specialized practice routes while rejecting extra paths", () => {
    const courseId = "22222222-2222-4222-8222-222222222222";
    const teachback = new URL(conversationObjectHref(`/opening/courses/${courseId}/teachback?step=2#prompt`, id), "https://study.invalid");
    expect(teachback.pathname).toBe(`/opening/courses/${courseId}/teachback`);
    expect(teachback.searchParams.get("step")).toBe("2");
    expect(teachback.searchParams.get("conversation")).toBe(id);
    expect(teachback.hash).toBe("#prompt");

    const cartridges = new URL(conversationObjectHref("/opening/courses/cartridges?topic=408", id), "https://study.invalid");
    expect(cartridges.pathname).toBe("/opening/courses/cartridges");
    expect(cartridges.searchParams.get("topic")).toBe("408");
    expect(cartridges.searchParams.get("conversation")).toBe(id);

    const stack408 = new URL(conversationObjectHref("/opening/courses/cartridges/stack-408#practice", id), "https://study.invalid");
    expect(stack408.pathname).toBe("/opening/courses/cartridges/stack-408");
    expect(stack408.searchParams.get("conversation")).toBe(id);
    expect(stack408.hash).toBe("#practice");

    for (const bad of [
      `/opening/courses/${courseId}/teachback/extra`,
      "/opening/courses/not-a-uuid/teachback",
      "/opening/courses/cartridges/unknown",
      `/opening/courses/${courseId}/cartridges/stack-408`,
    ]) {
      expect(conversationObjectHref(bad, id)).toBe(bad);
    }
  });
  it("does not invent an identity for a new photo task", () => {
    expect(conversationObjectHref("/opening/practice?sourceId=photo")).toBe("/opening/practice?sourceId=photo");
    expect(conversationObjectHref("/opening/practice?sourceId=photo", "invalid")).toBe("/opening/practice?sourceId=photo");
    expect(conversationObjectHref("/opening/practice?sourceId=photo", id)).toContain(`conversation=${id}`);
  });
});
