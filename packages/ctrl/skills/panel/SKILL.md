---
name: panel
description: Documents in the app's side panel (an informe de avance, a note to the fiscal, an acta, a comparison sheet), for writing, editing and suggestions. Read it when the result is something to keep or share. Only where `ctrl` lists createDocument.
---

# Panel

1. `ctrl createDocument '{"title":"...","kind":"text"}'` opens a new document in the side panel; `ctrl help createDocument` lists the kinds (text, sheet, code…). The panel writes it from the title and this chat, so say in the chat what it must contain before you call it.
2. To change one: `ctrl editDocument` for a precise edit, `ctrl updateDocument` to rewrite it with a description of the change, `ctrl requestSuggestions` for suggestions the person accepts one by one. `ctrl help <tool>` gives the arguments.
3. Every figure in the document comes from the tables or documents you checked, with its source.
