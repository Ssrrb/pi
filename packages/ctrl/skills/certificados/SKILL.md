---
name: certificados
description: Find, send or prepare certificados de avance for this obra's subcontratos. Use when someone asks for a certificado, how much is certified, or to armar this month's certificado.
---

# Certificados

- Totals and history ("cuánto llevamos certificado"): in one codemode script, list the certificados with `listCtrlCertificates` (find it with `searchTools("certificados")`), sum the amounts per subcontrato, and print only the totals and the last certificado of each. Amounts are guaraníes.
- Send an existing one: Ctrl+ prints it with the company's template through `sendCtrlDocument`. The PDF is saved on this computer and its path is returned; report the path so it can be sent. Never rewrite a certificado that exists.
- Prepare a new one (armar): start it with `startCtrlCertificateDraft` from the last certificado of the same subcontrato, so it keeps Ctrl+'s sheet. Edit número, período, cantidades and montos in that HTML from the subcontrato, its earlier certificados and the obra's files (`mcp__ctrl__searchObra`). Print it with `printCtrlDraft`, save the PDF with `mcp__ctrl__saveToCarpeta`, and report its path. Say it still has to be loaded and approved in Ctrl+ by the company's admin.
- Registering, signing and approving happen in Ctrl+, not here.
