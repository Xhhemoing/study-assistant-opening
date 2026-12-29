import argparse
import json
import logging
import os
import sys
import threading
import time
from pathlib import Path

from .physical_pages import extract_physical_pages, texts_by_page, visual_kinds_by_page

PDF = "application/pdf"
PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
CAP = 8 * 1024 * 1024
TEXT_CAP = 200_000


def parser():
    result = argparse.ArgumentParser(description="Offline Docling parser with optional prepared local OCR.")
    result.add_argument("--check", action="store_true", help="Check parser imports without converting a document")
    result.add_argument("--input")
    result.add_argument("--mime")
    result.add_argument("--max-pages", type=int)
    result.add_argument("--timeout-seconds", type=float, default=240)
    result.add_argument("--page-start", type=int)
    result.add_argument("--page-end", type=int)
    result.add_argument("--initial-seal-mode", choices=("section_sealed", "inline_sealed", "inline_proof_sealed"))
    result.add_argument("--initial-inline-proof-boundary", action="store_true")
    result.add_argument("--initial-previous-numbered-question", action="store_true")
    result.add_argument("--initial-in-worked-example", action="store_true")
    result.add_argument("--initial-in-exercise", action="store_true")
    result.add_argument("--inspect-pdf", action="store_true")
    result.add_argument("--native-only", action="store_true")
    result.add_argument("--local-image-ocr", action="store_true")
    return result


def create_converter(allow_ocr=True, *, scan_only=False):
    root = Path(__file__).resolve().parents[3]
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ.setdefault("HF_HOME", str(root / ".local" / "hf-home"))
    # stdout is a strict JSON contract; docling's postprocessor warnings (e.g.
    # table cells) must never pollute it.
    logging.getLogger().setLevel(logging.ERROR)
    for _name in list(logging.root.manager.loggerDict):
        logging.getLogger(_name).setLevel(logging.ERROR)
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption
    options = PdfPipelineOptions(do_ocr=False)
    # Page.cells reads parsed_page. Docling otherwise releases it before this
    # process classifies native/OCR provenance, making every page appear blank.
    options.generate_parsed_pages = True
    # Without OCR, scanned body regions can be detected as text but have no
    # native cells. Retain their real layout so mixed pages still reach vision.
    options.layout_options.keep_empty_clusters = True
    ocr_dir = os.environ.get("PARSER_OCR_MODEL_DIR")
    if allow_ocr and ocr_dir:
        from docling.datamodel.pipeline_options import OcrMode, RapidOcrOptions
        from .ocr import local_models, model_params
        files = local_models(ocr_dir)
        params = model_params()
        options.do_ocr = True
        options.ocr_options = RapidOcrOptions(backend="torch", lang=["ch"],
            det_model_path=str(files["det"]), cls_model_path=str(files["cls"]), rec_model_path=str(files["rec"]),
            rec_keys_path=str(files["keys"]), rapidocr_params=params)
        if scan_only:
            # Overlapping layout crops can split a sign from its operands and read a number twice.
            options.ocr_options.mode = OcrMode.FULL_PAGE
            options.ocr_options.scale = 2.0
    manifest = json.loads((Path(__file__).parents[1] / "model-manifest.json").read_text(encoding="utf-8"))
    layout = next(model for model in manifest["models"] if model["model"] == options.layout_options.model_spec.repo_id)
    options.layout_options.model_spec.revision = layout["revision"]
    return DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)})


def convert(path: Path, timeout: float, page_range=None, *, allow_ocr=True, scan_only=False):
    converter = create_converter(allow_ocr=allow_ocr, scan_only=scan_only)
    box = {}

    def work():
        try:
            box["result"] = converter.convert(path, **({"page_range": page_range} if page_range else {}))
        except BaseException as error:
            box["error"] = error

    thread = threading.Thread(target=work, daemon=True)
    thread.start()
    thread.join(timeout)
    if thread.is_alive():
        raise TimeoutError("conversion timed out")
    if "error" in box:
        raise box["error"]
    result = box["result"]
    if getattr(getattr(result, "status", None), "value", None) != "success":
        raise RuntimeError("conversion did not complete every requested page")
    # Keep page.assembled: the final document has already merged page text and
    # cannot recover physical-page fragments reliably from provenance spans.
    return result


def pdf_page_count(path):
    import pypdfium2 as pdfium
    document = pdfium.PdfDocument(path)
    try:
        return len(document)
    finally:
        document.close()


def single_image_pages(path, page_range):
    """Keep native, mixed and multi-image pages on Docling's PDF-aware path."""
    import pypdfium2 as pdfium
    first, last = page_range
    with pdfium.PdfDocument(path) as document:
        for number in range(first, last + 1):
            page = document[number - 1]
            try:
                objects = page.get_objects()
                if not isinstance(next(objects, None), pdfium.PdfImage) or next(objects, None) is not None:
                    return False
            finally:
                page.close()
    return True


def native_pdf_pages(path, limit, page_start, page_end):
    import pypdfium2 as pdfium
    document = pdfium.PdfDocument(path)
    try:
        if not 1 <= len(document) <= limit or (page_end and page_end > len(document)):
            raise ValueError("PDF range or count exceeds parser bounds")
        for number in range(page_start or 1, (page_end or len(document)) + 1):
            page = document[number - 1]
            try:
                text = page.get_textpage().get_text_bounded()
            finally:
                page.close()
            if len(text) > TEXT_CAP:
                text = text[:TEXT_CAP] + "\n…[truncated]"
            yield {"page": number, "text": text, "imagePath": None, "visualKinds": []}
    finally:
        document.close()


def _extract_local_image_pages(path):
    from rapidocr import EngineType, RapidOCR
    from .ocr import local_models, model_params
    files = local_models(os.environ.get("PARSER_OCR_MODEL_DIR", ""))
    params = model_params()
    for stage, key in (("Det", "det"), ("Cls", "cls"), ("Rec", "rec")):
        params[f"{stage}.engine_type"] = EngineType.TORCH
        params[f"{stage}.model_path"] = str(files[key])
    params["Rec.rec_keys_path"] = str(files["keys"])
    result = RapidOCR(params=params)(str(path))
    return [{"page": 1, "text": "\n".join(result.txts or ())[:TEXT_CAP], "imagePath": None, "visualKinds": []}]


def local_image_pages(path, timeout):
    outcome = {}

    def work():
        try:
            outcome["pages"] = _extract_local_image_pages(path)
        except Exception as error:
            outcome["error"] = error

    thread = threading.Thread(target=work, daemon=True)
    thread.start()
    thread.join(timeout)
    if thread.is_alive():
        raise TimeoutError("local image OCR timed out")
    if "error" in outcome:
        raise RuntimeError("local image OCR failed") from outcome["error"]
    return outcome["pages"]


def main(argv=None):
    # Mathematical PDFs extract to non-ASCII text (˙, ∞, →). On Windows a
    # redirected stdout defaults to the ANSI codepage and would crash on print.
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    args = parser().parse_args(argv)
    if args.check:
        try:
            create_converter()
            print("parser ready")
            return 0
        except Exception as error:
            print(f"parser check failed: {error}; install services/parser/requirements-lock.txt", file=sys.stderr)
            return 4
    if args.input is None or args.mime is None or args.max_pages is None:
        parser().error("--input, --mime and --max-pages are required for conversion")
    if args.max_pages <= 0 or args.timeout_seconds <= 0:
        parser().error("max-pages and timeout-seconds must be positive")
    if (args.page_start is None) != (args.page_end is None):
        parser().error("page-start and page-end must be supplied together")
    if args.page_start is not None and (args.mime != PDF or args.page_start < 1 or args.page_end < args.page_start):
        parser().error("invalid PDF physical page range")
    if args.initial_seal_mode is not None and (args.page_start is None or args.page_start == 1 or args.inspect_pdf):
        parser().error("initial seal mode requires a non-first PDF page range")
    if args.initial_in_worked_example and (args.page_start is None or args.page_start == 1 or args.inspect_pdf):
        parser().error("initial worked example requires a non-first PDF page range")
    if args.initial_in_exercise and (args.page_start is None or args.page_start == 1 or args.inspect_pdf):
        parser().error("initial exercise requires a non-first PDF page range")
    if args.initial_previous_numbered_question and (args.page_start is None or args.page_start == 1 or args.inspect_pdf):
        parser().error("initial numbered question requires a non-first PDF page range")
    if args.mime not in (PDF, PPTX) and not (args.local_image_ocr and args.mime in ("image/jpeg", "image/png", "image/webp")):
        print("unsupported mime", file=sys.stderr)
        return 3
    path = Path(args.input)
    if not path.is_file():
        print("conversion failed: input file does not exist", file=sys.stderr)
        return 4
    started = time.monotonic()
    try:
        if args.native_only and args.local_image_ocr:
            raise ValueError("native-only parsing cannot use local OCR")
        pdf_ocr = args.mime == PDF and not args.native_only and bool(os.environ.get("PARSER_OCR_MODEL_DIR"))
        if args.inspect_pdf or args.page_start is not None or pdf_ocr:
            if args.mime != PDF:
                raise ValueError("page inspection requires PDF")
            total = pdf_page_count(path)
            if total < 1 or total > args.max_pages:
                raise ValueError("max-pages would truncate pages")
            if args.inspect_pdf:
                print(json.dumps({"pageCount": total}))
                return 0
            if args.page_end is not None and args.page_end > total:
                raise ValueError("page range exceeds PDF")
        if (args.native_only and args.mime == PDF) or args.local_image_ocr:
            pages = local_image_pages(path, args.timeout_seconds) if args.local_image_ocr else list(
                native_pdf_pages(path, args.max_pages, args.page_start, args.page_end))
            output = json.dumps({"pages": pages}, ensure_ascii=False, separators=(",", ":"))
            if len(output.encode("utf-8")) > CAP:
                raise OverflowError("output size cap exceeded")
            print(output)
            return 0
        page_range = (args.page_start, args.page_end) if args.page_start is not None else None
        if args.native_only:
            conversion = convert(path, args.timeout_seconds, page_range, allow_ocr=False)
        elif pdf_ocr and single_image_pages(path, page_range or (1, total)):
            conversion = convert(path, args.timeout_seconds, page_range, scan_only=True)
        else:
            conversion = convert(path, args.timeout_seconds, page_range) if page_range else convert(path, args.timeout_seconds)
        pages = []
        extraction = extract_physical_pages(conversion, initial_seal_mode=args.initial_seal_mode,
                                            initial_in_worked_example=args.initial_in_worked_example,
                                            initial_in_exercise=args.initial_in_exercise,
                                            initial_inline_proof_boundary=args.initial_inline_proof_boundary,
                                            initial_previous_numbered_question=args.initial_previous_numbered_question)
        by_page = extraction.texts_by_page
        visual_kinds = extraction.visual_kinds_by_page if args.mime == PDF else {}
        sealed_by_page = extraction.section_sealed_by_page
        inline_sealed_by_page = extraction.inline_sealed_by_page
        had_sealed_by_page = extraction.had_sealed_by_page
        if page_range:
            expected = set(range(args.page_start, args.page_end + 1))
            if set(by_page) != expected:
                raise ValueError("parser did not preserve the requested physical page range")
        for page_number, texts in sorted(by_page.items()):
            text = "\n".join(texts)
            if len(text) > TEXT_CAP:
                text = text[:TEXT_CAP] + "\n…[truncated]"
            entry = {"page": page_number, "text": text, "imagePath": None, "visualKinds": visual_kinds.get(page_number, [])}
            if sealed_by_page.get(page_number):
                entry["sectionSealedAtEnd"] = True
            if inline_sealed_by_page.get(page_number) or had_sealed_by_page.get(page_number):
                entry["inlineSealedAtEnd"] = inline_sealed_by_page[page_number]
            if (inline_sealed_by_page.get(page_number)
                    and not extraction.inline_proof_sealed_by_page.get(page_number)
                    and not extraction.inline_answer_has_body_by_page.get(page_number)):
                entry["inlineEmptyAtEnd"] = True
            if extraction.inline_proof_sealed_by_page.get(page_number):
                entry["inlineProofSealedAtEnd"] = True
            if extraction.inline_proof_boundary_by_page.get(page_number):
                entry["inlineProofBoundaryPendingAtEnd"] = True
                completed_answer_digest = extraction.completed_inline_answer_digest_by_page.get(page_number)
                if completed_answer_digest is not None:
                    entry["completedInlineAnswerDigest"] = completed_answer_digest
            if had_sealed_by_page.get(page_number):
                entry["hadSealedContent"] = True
            if args.mime == PDF and extraction.in_worked_example_by_page.get(page_number):
                entry["inWorkedExampleAtEnd"] = True
            if args.mime == PDF and extraction.in_exercise_by_page[page_number]:
                entry["inExerciseAtEnd"] = True
            numbered_question = extraction.previous_numbered_question_by_page.get(page_number, False)
            if args.mime == PDF and (numbered_question or had_sealed_by_page.get(page_number)):
                entry["previousNumberedQuestionAtEnd"] = numbered_question
            pages.append(entry)
        if len(pages) > args.max_pages:
            raise ValueError("max-pages would truncate pages")
        payload = {"pages": pages, "tracksExerciseContext": True} if args.mime == PDF else {"pages": pages}
        output = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        if len(output.encode("utf-8")) > CAP:
            raise OverflowError("output size cap exceeded")
        print(output)
        print("conversion completed in {:.2f}s".format(time.monotonic() - started), file=sys.stderr)
        return 0
    except (OverflowError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 5
    except TimeoutError as error:
        print(str(error), file=sys.stderr)
        return 4
    except BaseException as error:
        print("conversion failed: {}".format(error), file=sys.stderr)
        return 4


if __name__ == "__main__":
    sys.exit(main())
