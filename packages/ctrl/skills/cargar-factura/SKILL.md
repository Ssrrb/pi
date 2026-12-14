---
name: cargar-factura
description: Register a supplier invoice (factura) someone sent as a photo or PDF in Ctrl+ for this obra, and file it in the Carpeta compartida. Use for "cargame esta factura" and similar.
---

# Cargar factura

1. Read the document. For a PDF, try its text first: `pdftotext -layout file.pdf -`. If that is empty (a scan), or for a photo, OCR it:
   - PDF: in a folder of your own, every page in order: `d=$(mktemp -d) && pdftoppm -r 300 -png file.pdf "$d/page" && for p in "$d"/page-*.png; do tesseract "$p" - -l spa; done; rm -rf "$d"`
   - Image: `tesseract file.jpg - -l spa`
   Look at the image yourself with `read` only when OCR leaves a field unclear.
2. Extract: proveedor (razón social), RUC, timbrado, número (format 001-002-0001234), fecha, condición (contado/crédito), each line (descripción, cantidad, precio unitario), IVA 5% and 10%, and the total in guaraníes. Never guess a number: if a field is unreadable, say so.
3. In one script: find the Ctrl+ purchase tools with `ctrl ctrlListTools` and call them with `ctrl ctrlCall` (`ctrl help ctrlCall`), list this obra's existing invoices, and check for a duplicate (same RUC and número). Pass only this obra's projectId.
4. If it is not a duplicate, register it with the tool Ctrl+ offers for facturas. If Ctrl+ needs a cost item (rubro) or orden de compra and the document does not say which, stop and report the question with the candidates.
5. File the original in the Carpeta compartida with `ctrl saveToCarpeta`.
6. Report: número, proveedor, total, and what Ctrl+ answered (registered, or saved as a proposal for an admin). Say plainly what was missing or uncertain.
