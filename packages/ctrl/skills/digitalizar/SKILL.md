---
name: digitalizar
description: Scanned PDFs the person attaches, turned into documents by OCR on this computer, in the background. Read it before digitizing a PDF or reporting on a batch. Only where `ctrl` lists digitalizar.
---

# Digitalizar

1. `ctrl digitalizar '{"archivo":"<file name>"}'` with the name (the last part of the path) of a PDF attached in this chat. It returns a loteId. It runs in the background: tell the person so.
2. Follow it with `ctrl estadoLote '{"loteId":"..."}'`: pages done of the total and seconds per page. If the batch failed, show the end of its log (for example, the OCR server not answering on port 8080).
3. When it ends, its documents are drafts waiting for review: use the revisar skill.
