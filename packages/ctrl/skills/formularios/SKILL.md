---
name: formularios
description: Turn a paragraph, voice-note transcript or forwarded message into a Ctrl+ form (subcontratista, material, precio, any Ctrl+ record), and say what kind of document a photo or PDF is. Read it before loading anything described in free text, before picking a tipo, unidad or categoría, and when someone sends a photo or PDF without saying what it is.
---

# Formularios y clasificación

Ctrl+ has a decision model behind two tools, called as `ctrl chooseCtrlOption` and `ctrl classifyAttachment` (`ctrl help <tool>` for their arguments). Use them instead of deciding yourself.

## Free text to a Ctrl+ form

- Get the arguments of the Ctrl+ tool that loads the record (`ctrl help <tool>`) and fill each field only from what was written. A field they didn't give stays empty: never fill it with a guess.
- Closed-choice fields (tipo, unidad, categoría): list the options from Ctrl+ and pass them, exactly as listed (id and name), to `chooseCtrlOption` with what the person or the document said about the item. A photo of the item goes as its attachment (its path on this computer). If it returns no choice, ask with its candidates.
- Show the filled form, one "campo: valor" per line in the person's words, then "Falta:" with the required empty fields, asked in one question. Several items in one text are one form each, shown together and saved together.
- Save only after the person says yes to that form. If they correct a field, show it again with the change.

## A photo or PDF without context

- Find out what it is with `classifyAttachment` (its path on this computer), except personal papers or photos (a cédula, a planilla de personal): those you just look at.
- The label picks the flow, never the fields: factura_proveedor, remision or orden_compra → cargar-factura; cotizacion → list its items and prices and propose catalog prices; presupuesto → say what it covers and offer to save it in the Carpeta; foto_obra → say in two to four lines what it shows (trabajo, materiales, equipos, visible safety risks) and offer to save it; personal → say what it is, don't offer the Carpeta; sin_clasificar → name its top candidates and ask.
- If the decision model isn't available, the tool says so: decide yourself and confirm with the person.
