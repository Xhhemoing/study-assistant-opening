// @vitest-environment jsdom
import { act } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formatHandoutPdfPage } from "./handout-pdf";
import { HandoutPractice } from "./handout-practice";
import { getMath1Curriculum } from "./math1-curriculum-loader";

const mockReadPdf = vi.fn();
vi.mock("./handout-pdf", async importOriginal => ({
  ...(await importOriginal<typeof import("./handout-pdf")>()),
  readHandoutPdf: (...args: unknown[]) => mockReadPdf(...args),
}));
vi.mock("./math1-compiled-pack-panel", () => ({ Math1ImportedRetests: () => null }));
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const input = () => host.querySelector("textarea")!;
const picker = () => host.querySelector<HTMLInputElement>('input[type="file"]')!;
const original = "Problem 8. What is 21 times 4?";
const sendFiles = async (action: "drop" | "paste" | "change", ...files: File[]) => {
  const event = new Event(action, { bubbles: true, cancelable: true });
  if (action === "change") Object.defineProperty(picker(), "files", { value: files, configurable: true });
  else Object.assign(event, action === "drop" ? { dataTransfer: { files } } : { clipboardData: { files } });
  await act(async () => { (action === "change" ? picker() : input()).dispatchEvent(event); });
  return event;
};
const remove = () => act(async () => {
  [...host.querySelectorAll("button")].find(b => b.textContent === "移除文件")!.click();
});
const render = async (guest = true) => {
  await act(async () => root.render(<HandoutPractice guest={guest} curriculum={getMath1Curriculum()} />));
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), original);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:question");
    static revokeObjectURL = vi.fn();
  });
  vi.stubGlobal("Image", class { decode = async () => {}; });
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  mockReadPdf.mockReset();
  sessionStorage.clear();
});

it("keeps the pasted draft across invalid files, drop, edits, removal and ordinary paste", async () => {
  await render();
  expect((await sendFiles("paste")).defaultPrevented).toBe(false);
  const file = Object.assign(new File(["input"], "test.txt"), { text: async () => "Problem 7. Compute 31 - 8." });
  await sendFiles("change", new File(["x"], "bad.exe"));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("支持");
  expect(input().value).toBe(original);
  await sendFiles("drop", file, file);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("一次");
  expect((await sendFiles("drop", file)).defaultPrevented).toBe(true);
  expect(input().value).toBe(await file.text());
  await sendFiles("paste", file);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("移除");
  await remove();
  expect(input().value).toBe(original);
  expect(fetch).not.toHaveBeenCalled();
});

it.each([true, false])("opens the desk with a working editor instead of the retired lobby (guest=%s)", async guest => {
  await render(guest);
  expect(host.querySelector("h1")?.textContent).toBe("我的书桌");
  expect(host.textContent).not.toContain("今天想练什么");
  expect(input().value).toBe(original);
  expect(host.querySelector('a[href*="cs408"]')).not.toBeNull();
  expect(host.querySelector('a[href="/opening/agent"]')).not.toBeNull();
});

it("shows an image locally without transmitting guest work and releases the preview on removal", async () => {
  await render();
  expect((await sendFiles("paste", new File(["x"], "photo.png", { type: "image/png" }))).defaultPrevented).toBe(true);
  expect(host.querySelector('img[alt="题目原图"]')).not.toBeNull();
  expect(input().value).toBe(original);
  await remove();
  expect(host.querySelector('img[alt="题目原图"]')).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:question");
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["拍题", "选择文件"])("opens %s before hydration and keeps the selected photo", async label => {
  await act(async () => root.unmount());
  const page = <HandoutPractice guest curriculum={getMath1Curriculum()} />;
  host.innerHTML = renderToString(page);
  const file = host.querySelector<HTMLInputElement>(label === "拍题" ? "input[capture]" : "input[type=file]:not([capture])")!;
  const choose = vi.fn();
  file.addEventListener("click", choose);
  [...host.querySelectorAll<HTMLElement>("button,label")].find(el => el.textContent === label)!.click();
  Object.defineProperty(file, "files", { value: [new File(["a"], "early.jpg", { type: "image/jpeg" })] });
  await act(async () => { root = hydrateRoot(host, page); });
  expect(choose).toHaveBeenCalledOnce();
  expect(host.querySelector('img[alt="题目原图"]')).not.toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("offers the rear camera without losing a draft or sending the photo", async () => {
  await render();
  const camera = host.querySelector<HTMLInputElement>('input[capture="environment"]')!;
  const choose = vi.fn();
  camera.addEventListener("click", choose);
  [...host.querySelectorAll<HTMLElement>("button,label")].find(b => b.textContent === "拍题")!.click();
  expect(choose).toHaveBeenCalledOnce();
  Object.defineProperty(camera, "files", { value: [new File(["a"], "exam.jpg", { type: "image/jpeg" })] });
  await act(async () => { camera.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(host.querySelector('img[alt="题目原图"]')).not.toBeNull();
  expect(input().value).toBe(original);
  expect(fetch).not.toHaveBeenCalled();
});

it("offers manual input when recognition is unavailable without submitting a photo or a model job", async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ items: [
    { key: "vision_model", ok: false, severity: "soft", detail: "", fixHint: "" },
  ] }));
  await render(false);
  await sendFiles("paste", new File(["x"], "photo.png", { type: "image/png" }));
  expect(host.textContent).toContain("当前无法自动识别");
  expect(input().matches(":disabled")).toBe(false);
  expect(input().value).toBe(original);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith("/api/opening/ai-readiness", expect.objectContaining({ cache: "no-store" }));
});

it("preserves variable superscripts only and strips standalone headings and page numbers", () => {
  const tok = (str: string, x: number, y: number, h: number, width: number, hasEOL = false) =>
    ({ str, transform: [h, 0, 0, h, x, y], height: h, width, hasEOL });
  expect(formatHandoutPdfPage([
    tok("12", 10, 760, 10, 12, true), tok("Review Exercises", 10, 730, 14, 90, true), tok("Exercise", 10, 710, 12, 45, true),
    tok("3t", 10, 680, 12, 12), tok("2", 22, 683.6, 8.04, 5), tok(" for t > 0, t2 ", 28, 680, 12, 60),
    tok("2", 88, 680, 12, 5), tok(", x", 93, 680, 12, 12), tok("2", 105, 676.4, 8.04, 5),
    tok(", theorem", 110, 680, 12, 45), tok("1", 155, 683.6, 8.04, 5, true), tok("42", 10, 40, 10, 12),
  ])).toBe("3t^2 for t > 0, t2 2, x2, theorem1");
});

it("selects and changes a page on >50-page PDFs, cancels cleanly, and reads short PDFs directly", async () => {
  await render();
  const pdf = new File(["%PDF"], "book.pdf", { type: "application/pdf" });
  const btn = (t: string) => [...host.querySelectorAll("button")].find(b => b.textContent === t)!;
  const pageInput = () => host.querySelector<HTMLInputElement>('input[aria-label="PDF 页码"]')!;
  const setPage = (v: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(pageInput(), v);
    pageInput().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const need = { error: "请分段导入，每次最多 50 页；也可先选定 1–80 中的一页。", pageCount: 80, needsPage: true };
  mockReadPdf.mockResolvedValueOnce(need);
  await sendFiles("change", pdf);
  expect(input().value).toBe(original);
  expect(host.textContent).toContain("共 80 页");
  await act(async () => btn("取消").click());
  expect(host.querySelector('input[aria-label="PDF 页码"]')).toBeNull();
  expect(input().value).toBe(original);

  mockReadPdf.mockResolvedValueOnce(need)
    .mockResolvedValueOnce({ text: "Problem 1. Evaluate 3t^2 for t > 0.", pageCount: 80, page: 12 })
    .mockResolvedValueOnce({ text: "Problem 2. Compute x^2 for x >= 0.", pageCount: 80, page: 15 });
  await sendFiles("change", pdf);
  await setPage("12"); await act(async () => btn("读取此页").click());
  expect(mockReadPdf).toHaveBeenLastCalledWith(pdf, false, 12);
  expect(host.textContent).toContain("第 12 / 80 页");
  expect(input().value).toBe("Problem 1. Evaluate 3t^2 for t > 0.");
  await act(async () => btn("改页码").click());
  await setPage("15"); await act(async () => btn("读取此页").click());
  expect(mockReadPdf).toHaveBeenLastCalledWith(pdf, false, 15);
  expect(host.textContent).toContain("第 15 / 80 页");
  await remove();

  mockReadPdf.mockResolvedValueOnce({ text: "Short handout", pageCount: 3 });
  await sendFiles("change", new File(["%PDF"], "short.pdf", { type: "application/pdf" }));
  expect(mockReadPdf).toHaveBeenLastCalledWith(expect.objectContaining({ name: "short.pdf" }), false, undefined);
  expect(input().value).toBe("Short handout");
});

it("keeps constants and fractions next to the equation and only drops the matching page number", () => {
  const row = (str: string, y: number) => ({ str, hasEOL: true, transform: [12,0,0,12,0,y] });
  expect(formatHandoutPdfPage([row("8", 720), row("Evaluate", 640), row("1/2", 624), row("7", 608)], 8, 84))
    .toBe("Evaluate\n1/2\n7");
  expect(formatHandoutPdfPage([row("Find the term with index", 72), row("17", 20)], 8, 84)).toContain("17");
});

it("does not put a TSV answer key in the editor until the student asks to edit it", async () => {
  await render();
  const contents = "Question\tAnswer\nSolve 3x + 5 = 17.\t4";
  await sendFiles("change", Object.assign(new File(["tsv"], "my.tsv"), { text: async () => contents }));
  expect(input()).toBeNull();
  expect(host.textContent).not.toContain(contents);
  await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent?.includes("编辑原表"))!.click());
  expect(input().value).toBe(contents);
  await remove();
  expect(input().value).toBe(original);
});

it("remembers manual transcriptions by PDF page and never submits the previous draft while selecting a page", async () => {
  await render();
  const click = (t: string) => act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === t)!.click());
  const img = new File(["scan"], "scan.jpg");
  mockReadPdf.mockResolvedValueOnce({ pageCount: 93, needsPage: true, error: "" })
    .mockImplementation(async (_, __, page) => ({ pageCount: 93, page, image: img, text: "" }));
  await sendFiles("change", new File(["pdf"], "lectures.pdf"));
  expect([...host.querySelectorAll("button")].find(b => b.textContent === "预览题目")!.disabled).toBe(true);
  const readPage = async (number: string) => {
    const page = host.querySelector<HTMLInputElement>('input[aria-label="PDF 页码"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(page, number);
      page.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("读取此页");
  };
  await readPage("77");
  expect(host.querySelector('img[alt="题目原图"]')).not.toBeNull();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), "Find the angle.");
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("改页码"); await readPage("78");
  expect(input().value).toBe("");
  await click("改页码"); await readPage("77");
  expect(input().value).toBe("Find the angle.");
  await remove();
  expect(input().value).toBe(original);
  expect(fetch).not.toHaveBeenCalled();
});
