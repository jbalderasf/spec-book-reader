"""
markitdown-worker — convierte PDFs a Markdown emitiendo JSON-lines por stdout.

Uso:
    python main.py convert-pdf-job "docs/file.pdf"
    python main.py convert-pdf-job "docs/file.pdf" --single-file
    python main.py convert-pdf-job "docs/file.pdf" --extract-images
    python main.py info

Variables de entorno:
    OUT_PATH   directorio base de salida (default: ./out)

Salida (una línea JSON por evento):
    {"type": "progress", "percentage": N,   "step": "..."}
    {"type": "completed", "outputFile": "...", "outputDir": "...", "jobId": "...", "totalPages": N}
    {"type": "completed", "outputDir": "...", "jobId": "...", "totalPages": N}   # per-page mode
    {"type": "error",     "message": "descripción del error"}
"""

import json
import os
import sys
import tempfile
import uuid

import typer
from markitdown import MarkItDown

app = typer.Typer()


@app.command()
def info():
    """Muestra versión e información del entorno."""
    from markitdown import __version__ as v
    print(f"markitdown-worker — MarkItDown {v}")


def emit(event: dict):
    print(json.dumps(event), flush=True)


@app.command(name="convert-pdf-job")
def convert_pdf_job(
    pdf_path: str,
    id: str = typer.Option(None, "--id", help="Job ID; generates UUID if omitted"),
    output_dir: str = typer.Option(None, "--output-dir", help="Override output base directory"),
    single_file: bool = typer.Option(False, "--single-file", help="Combine all pages into output.md instead of per-page files"),
    extract_images: bool = typer.Option(False, "--extract-images", help="Extract embedded images to images/ directory"),
):
    """Worker-mode converter: emits JSON-line progress events to stdout."""

    if not os.path.exists(pdf_path):
        emit({"type": "error", "message": f"File '{pdf_path}' not found"})
        raise typer.Exit(1)

    out_base = output_dir or os.environ.get("OUT_PATH", "out")
    job_id = id or str(uuid.uuid4())
    out_dir = os.path.join(out_base, job_id)
    os.makedirs(out_dir, exist_ok=True)

    img_dir = None
    if extract_images:
        img_dir = os.path.join(out_dir, "images")
        os.makedirs(img_dir, exist_ok=True)

    if not single_file:
        pages_dir = os.path.join(out_dir, "pages")
        os.makedirs(pages_dir, exist_ok=True)

    try:
        total_pages = _count_pages(pdf_path)
        page_info = f" ({total_pages} páginas)" if total_pages else ""
        emit({"type": "progress", "percentage": 0, "step": f"Iniciando conversión{page_info}"})

        md = MarkItDown(enable_plugins=False)

        if single_file:
            emit({"type": "progress", "percentage": 30, "step": "Procesando PDF con MarkItDown…"})
            result = md.convert_local(pdf_path)

            emit({"type": "progress", "percentage": 85, "step": "Escribiendo archivo de salida…"})
            output_file = os.path.join(out_dir, "output.md")
            with open(output_file, "w", encoding="utf-8") as f:
                f.write(result.text_content)

            if extract_images and img_dir:
                emit({"type": "progress", "percentage": 90, "step": "Extrayendo imágenes…"})
                _extract_all_images(pdf_path, img_dir)

            emit({"type": "progress", "percentage": 100, "step": "Completado"})
            completed: dict = {
                "type": "completed",
                "outputFile": output_file,
                "outputDir": out_dir,
                "jobId": job_id,
                **({"totalPages": total_pages} if total_pages else {}),
            }
            if img_dir:
                completed["imagesDir"] = img_dir
            emit(completed)

        else:
            import pypdfium2 as pdfium

            src_pdf = pdfium.PdfDocument(pdf_path)
            total_pages = len(src_pdf)
            img_count = 0

            for page_num in range(total_pages):
                if extract_images and img_dir:
                    page_obj = src_pdf[page_num]
                    for obj in page_obj.get_objects():
                        if obj.type == pdfium.raw.FPDF_PAGEOBJ_IMAGE:
                            try:
                                bitmap = obj.as_image().get_bitmap()
                                pil_img = bitmap.to_pil()
                                img_path = os.path.join(img_dir, f"page_{page_num + 1}_img_{img_count + 1}.png")
                                pil_img.save(img_path)
                                img_count += 1
                            except Exception:
                                pass

                dst_pdf = pdfium.PdfDocument.new()
                dst_pdf.import_pages(src_pdf, [page_num])
                temp_path = os.path.join(tempfile.gettempdir(), f"mkd_{job_id}_{page_num}.pdf")
                dst_pdf.save(temp_path)
                dst_pdf.close()

                try:
                    page_result = md.convert_local(temp_path)
                    page_file = os.path.join(out_dir, "pages", f"page_{page_num + 1}.md")
                    with open(page_file, "w", encoding="utf-8") as f:
                        f.write(page_result.text_content)
                finally:
                    try:
                        os.unlink(temp_path)
                    except Exception:
                        pass

                percentage = int((page_num + 1) / total_pages * 100)
                emit({"type": "progress", "percentage": percentage, "step": f"Página {page_num + 1} de {total_pages}"})

            src_pdf.close()

            completed = {
                "type": "completed",
                "outputDir": out_dir,
                "jobId": job_id,
                "totalPages": total_pages,
            }
            if img_dir:
                completed["imagesDir"] = img_dir
            emit(completed)

    except Exception as e:
        emit({"type": "error", "message": str(e)})
        raise typer.Exit(1)


def _count_pages(pdf_path: str) -> int | None:
    try:
        import pdfplumber
        with pdfplumber.open(pdf_path) as pdf:
            return len(pdf.pages)
    except Exception:
        return None


def _extract_all_images(pdf_path: str, img_dir: str) -> int:
    """Extract all embedded images from PDF using pypdfium2. Returns image count."""
    try:
        import pypdfium2 as pdfium
        pdf = pdfium.PdfDocument(pdf_path)
        count = 0
        for page_idx in range(len(pdf)):
            page = pdf[page_idx]
            for obj in page.get_objects():
                if obj.type == pdfium.raw.FPDF_PAGEOBJ_IMAGE:
                    try:
                        bitmap = obj.as_image().get_bitmap()
                        pil_img = bitmap.to_pil()
                        pil_img.save(os.path.join(img_dir, f"page_{page_idx + 1}_img_{count + 1}.png"))
                        count += 1
                    except Exception:
                        pass
        pdf.close()
        return count
    except Exception:
        return 0


if __name__ == "__main__":
    app()
