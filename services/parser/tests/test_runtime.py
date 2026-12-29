import builtins
import json
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

from opening_parser import __main__ as cli


def test_check_reports_missing_docling_import(monkeypatch, capsys):
    original = builtins.__import__

    def missing_docling(name, *args, **kwargs):
        if name.startswith("docling."):
            raise ModuleNotFoundError("No module named 'docling'")
        return original(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", missing_docling)
    assert cli.main(["--check"]) == 4
    assert "docling" in capsys.readouterr().err


def test_configured_cache_is_preserved_and_downloads_remain_offline(monkeypatch, tmp_path):
    monkeypatch.setenv("HF_HOME", str(tmp_path))
    monkeypatch.setenv("HF_HUB_OFFLINE", "0")
    converter = cli.create_converter()
    assert os.environ["HF_HOME"] == str(tmp_path)
    assert os.environ["HF_HUB_OFFLINE"] == "1"
    manifest = json.loads((Path(__file__).parents[1] / "model-manifest.json").read_text(encoding="utf-8"))
    model = next(model for model in manifest["models"] if model["model"] == "docling-project/docling-layout-heron")
    from docling.datamodel.base_models import InputFormat
    assert converter.format_to_options[InputFormat.PDF].pipeline_options.layout_options.model_spec.revision == model["revision"]


def document(text):
    return SimpleNamespace(pages=[1], texts=[SimpleNamespace(text=text, prov=[SimpleNamespace(page_no=1)])])


def test_explicit_ocr_requires_all_offline_models(monkeypatch, tmp_path):
    import pytest
    monkeypatch.setenv('PARSER_OCR_MODEL_DIR', str(tmp_path))
    with pytest.raises(FileNotFoundError, match='OCR'):
        cli.create_converter()


def test_explicit_ocr_pins_all_local_paths(monkeypatch, tmp_path):
    from docling.datamodel.base_models import InputFormat
    for name in ['ch_PP-OCRv4_det_mobile.pth', 'ch_ptocr_mobile_v2.0_cls_mobile.pth', 'ch_PP-OCRv4_rec_mobile.pth', 'ppocr_keys_v1.txt']:
        (tmp_path / name).write_bytes(b'configured-model')
    monkeypatch.setenv('PARSER_OCR_MODEL_DIR', str(tmp_path))
    options = cli.create_converter().format_to_options[InputFormat.PDF].pipeline_options
    assert options.do_ocr is True
    assert options.ocr_options.backend == 'torch'
    assert Path(options.ocr_options.rec_keys_path).parent == tmp_path
    assert Path(options.ocr_options.det_model_path).parent == tmp_path
    assert options.ocr_options.rapidocr_params['Global.log_level'] == 'critical'


def test_only_single_raster_segments_use_full_page_ocr(tmp_path):
    import pypdfium2 as pdfium
    from PIL import Image

    scan, mixed = tmp_path / "scan.pdf", tmp_path / "mixed.pdf"
    Image.new("RGB", (420, 180), "white").save(scan)
    with pdfium.PdfDocument(scan) as doc:
        doc.new_page(420, 180).close()
        doc.save(mixed)
    assert cli.single_image_pages(mixed, (1, 1))
    assert not cli.single_image_pages(mixed, (1, 2))
    assert not cli.single_image_pages(mixed, (2, 2))


def test_table_body_is_kept_on_its_physical_page():
    doc = document('caption')
    doc.tables = [SimpleNamespace(prov=[SimpleNamespace(page_no=1)], export_to_markdown=lambda **_: '| x | y |\n| 1 | 2 |')]
    assert cli.texts_by_page(doc)[1] == ['caption', '| x | y |\n| 1 | 2 |']


def test_document_only_cross_page_text_rejects_original_character_spans():
    # Even plausible orig offsets are not trustworthy after Docling 2.126 merges.
    # Ligature expansion is another reason not to slice the merged text.
    original = 'ﬁrst page\n第二页'
    doc = SimpleNamespace(pages=[1, 2], texts=[SimpleNamespace(
        orig=original, text='first page 第二页', prov=[
            SimpleNamespace(page_no=1, charspan=(0, 9)),
            SimpleNamespace(page_no=2, charspan=(10, 13)),
        ])])
    with pytest.raises(RuntimeError, match='pre-merge assembly required'):
        cli.texts_by_page(doc)


def test_multiple_fragments_on_one_page_preserve_sanitized_text_once():
    doc = SimpleNamespace(pages=[1], texts=[SimpleNamespace(
        orig='ﬁrst second', text='first second', prov=[
            SimpleNamespace(page_no=1, charspan=(0, 4)),
            SimpleNamespace(page_no=1, charspan=(5, 11)),
        ])])
    assert cli.texts_by_page(doc) == {1: ['first second']}


def test_document_only_cross_page_fragments_reject_even_with_empty_pages():
    doc = SimpleNamespace(pages=[1, 2, 3], texts=[SimpleNamespace(
        orig='one two three', text='one two three', prov=[
            SimpleNamespace(page_no=1, charspan=(0, 3)),
            SimpleNamespace(page_no=1, charspan=(4, 7)),
            SimpleNamespace(page_no=2, charspan=(8, 13)),
        ])])
    with pytest.raises(RuntimeError, match='pre-merge assembly required'):
        cli.texts_by_page(doc)


def premerge_conversion(*page_texts):
    """Real Docling page data; no converter, backend, models or network."""
    from docling.datamodel.base_models import AssembledUnit, Cluster, ConversionStatus, InputFormat, Page, TextElement
    from docling.datamodel.document import ConversionResult, InputDocument
    from docling_core.types.doc import BoundingBox, DocItemLabel, DoclingDocument, Size

    size = Size(width=612, height=792)
    pages = []
    doc = DoclingDocument(name='runtime-premerge')
    # Non-one-based physical page numbers catch accidental reindexing.
    for number, texts in enumerate(page_texts, 11):
        elements = [TextElement(
            id=index, label=DocItemLabel.TEXT, page_no=number, text=text,
            cluster=Cluster(id=index, label=DocItemLabel.TEXT,
                bbox=BoundingBox(l=72, t=72 + index * 40, r=500, b=100 + index * 40)),
        ) for index, text in enumerate(texts, 1)]
        pages.append(Page(page_no=number, size=size, assembled=AssembledUnit(elements=elements)))
        doc.add_page(page_no=number, size=size)
    source = InputDocument.model_construct(
        file=Path('runtime-premerge.pdf'), format=InputFormat.PDF, document_hash='0' * 64)
    return ConversionResult(input=source, status=ConversionStatus.SUCCESS, pages=pages,
        assembled=AssembledUnit(elements=[element for page in pages for element in page.assembled.elements]),
        document=doc)


def test_premerge_fragments_keep_physical_order_and_empty_pages():
    conversion = premerge_conversion(['one', 'two'], ['three'], [], ['four'])
    before = [page.assembled.model_dump_json() for page in conversion.pages]
    # Document mapping order is not the physical page assembly order.
    conversion.document.pages = dict(reversed(list(conversion.document.pages.items())))
    output = cli.texts_by_page(conversion)
    assert list(output.items()) == [(11, ['one', 'two']), (12, ['three']), (13, []), (14, ['four'])]
    assert [page.assembled.model_dump_json() for page in conversion.pages] == before


def test_premerge_cross_page_ligature_text_is_not_resliced():
    from docling.models.stages.page_assemble.page_assemble_model import PageAssembleModel, PageAssembleOptions
    from docling.models.stages.reading_order.readingorder_model import ReadingOrderModel, ReadingOrderOptions

    # Real pre-merge page assemblies hold sanitized, page-local text.
    normalized = PageAssembleModel(PageAssembleOptions()).sanitize_text(['ﬁrst inter-'])
    assert normalized == 'first inter-'
    conversion = premerge_conversion([normalized], ['national 第二页'], [])
    before = [page.assembled.model_dump_json() for page in conversion.pages]
    conversion.document = ReadingOrderModel(ReadingOrderOptions())(conversion)
    assert [item.text for item in conversion.document.texts] == ['first international 第二页']
    with pytest.raises(RuntimeError, match='pre-merge assembly required'):
        cli.texts_by_page(conversion.document)
    assert cli.texts_by_page(conversion) == {11: ['first inter-'], 12: ['national 第二页'], 13: []}
    assert [page.assembled.model_dump_json() for page in conversion.pages] == before


def test_text_cap_is_preserved(monkeypatch, tmp_path, capsys):
    file = tmp_path / "test.pdf"
    file.write_bytes(b"input")
    monkeypatch.setattr(cli, "convert", lambda *_: document("a" * (cli.TEXT_CAP + 1)))
    assert cli.main(["--input", str(file), "--mime", cli.PDF, "--max-pages", "1"]) == 0
    text = json.loads(capsys.readouterr().out)["pages"][0]["text"]
    assert text == "a" * cli.TEXT_CAP + "\n…[truncated]"


def test_output_cap_is_preserved(monkeypatch, tmp_path, capsys):
    file = tmp_path / "test.pdf"
    file.write_bytes(b"input")
    monkeypatch.setattr(cli, "CAP", 16)
    monkeypatch.setattr(cli, "convert", lambda *_: document("too much output"))
    assert cli.main(["--input", str(file), "--mime", cli.PDF, "--max-pages", "1"]) == 5
    assert capsys.readouterr().out == ""


def test_timeout_is_a_conversion_failure(monkeypatch, tmp_path, capsys):
    file = tmp_path / "test.pdf"
    file.write_bytes(b"input")

    def timeout(*_):
        raise TimeoutError("conversion timed out")

    monkeypatch.setattr(cli, "convert", timeout)
    assert cli.main(["--input", str(file), "--mime", cli.PDF, "--max-pages", "1"]) == 4
    assert "timed out" in capsys.readouterr().err
