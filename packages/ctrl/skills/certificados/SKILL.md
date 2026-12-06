---
name: certificados
description: Find, send or prepare certificados de avance, for this obra's subcontratos or for the obra itself. Read it before any work with a certificado or an acta de medición, such as how much is certified, sending one, or armar or checking a certificado from an acta. It has the rules for quantities, avance and totals.
---

# Certificados

- Totals and history ("cuánto llevamos certificado"): in one codemode script, list the certificados with `listCtrlCertificates` (find it with `searchTools("certificados")`), sum the amounts per subcontrato, and print only the totals and the last certificado of each. Amounts are guaraníes.
- Send an existing one: Ctrl+ prints it with the company's template through `sendCtrlDocument`. The PDF is saved on this computer and its path is returned; report the path so it can be sent. Never rewrite a certificado that exists.
- Prepare a new one (armar): start it with `startCtrlCertificateDraft` from the last certificado of the same subcontrato, so it keeps Ctrl+'s sheet. Edit número, período, cantidades and montos in that HTML from the subcontrato, its earlier certificados and the obra's files (`mcp__ctrl__searchObra`). Print it with `printCtrlDraft`, save the PDF with `mcp__ctrl__saveToCarpeta`, and report its path. Say it still has to be loaded and approved in Ctrl+ by the company's admin.
- Registering, signing and approving happen in Ctrl+, not here.

## Armar or check a certificado from an acta de medición

Numbers in these documents are Paraguayan: the dot separates thousands and the comma decimals ("1.992,00" is one thousand nine hundred ninety-two, "0,50" is a half). Check a quantity you doubt against its row: cantidad × precio unitario = monto.

Steps 1 and 6 are not optional: a rubro typed by hand or found by keyword is how rubros get lost.

1. Parse, don't retype. Take the list of rubros from the acta's own rows (every row with a quantity), never from a keyword search or from memory. One script reads the acta, the contrato's planilla and every earlier certificado (all of them, not only the last) into a table per rubro: contracted quantity, unit price, quantity certified in each earlier certificado, the acta's quantity. Print the table and look at it before computing. Keep the script: the numbers of the answer come from it.
2. The acta's quantities are this period's, not accumulated. A quantity equal to one certified before is normal (the same slice built again) and is not a repeat.
3. For each rubro of the acta: previous = the sum of its quantities in all earlier certificados; avance acumulado = (previous + acta) / contracted. Take the criteria (rounding, which percentage is discounted for anticipo and fondo de reparo, how the totals are laid out) from the earlier certificados, and say in the observations where the contrato says otherwise instead of changing it.
4. Leave a rubro out as observed only for a concrete reason you can show with numbers: previous + acta goes over the contracted quantity, the quantity can't be right for its unit price or the contract (a shifted comma), or the rubro isn't in the contrato. These are not reasons: a fraction of a unit (0,50 of a "un" or "gl" is half done and is certified), a quantity equal to an earlier one, a doubt you could settle by reading the earlier certificados.
5. Monto = cantidad × precio unitario, rounded as the earlier certificados do. When a rubro reaches 100%, certify its remaining balance (contracted amount minus what was certified) so the rubro closes exact.
6. Before answering, the script prints "acta N rubros = C certified + O observed" and asserts: every rubro of the acta is either certified or observed with its reason, none in both and none missing; monto bruto = the sum of the certified montos; acumulado = the brutos of all earlier certificados + this one; neto = bruto minus the discounts; no avance over 100%. Fix what fails and run it again.
