---
name: certificados
description: Find, send, prepare or check certificados de avance, the obra's own or its subcontratos'. Read it before any work with a certificado or an acta de medición, such as how much is certified, sending one, or armar or checking a certificado from an acta. It has the rules for quantities, avance and totals.
---

# Certificados

- Totals and history ("cuánto llevamos certificado"): in one script, list the certificados with `ctrl listCtrlCertificates`, sum the amounts per subcontrato, and print only the totals and the last certificado of each. Amounts are guaraníes.
- Send an existing one: Ctrl+ prints it with the company's template through `ctrl sendCtrlDocument` (`ctrl help sendCtrlDocument` for its arguments). The PDF is saved on this computer and its path is returned; report the path so it can be sent. Never rewrite a certificado that exists.
- Prepare a new one (armar): start it with `ctrl startCtrlCertificateDraft` from the last certificado of the same subcontrato, so it keeps Ctrl+'s sheet. Edit número, período, cantidades and montos in that HTML from the subcontrato, its earlier certificados and the obra's files (`ctrl searchObra`). Print it with `ctrl printCtrlDraft`, save the PDF with `ctrl saveToCarpeta`, and report its path. Say it still has to be loaded and approved in Ctrl+ by the company's admin.
- Registering, signing and approving happen in Ctrl+, not here.

## Armar or check a certificado from an acta de medición

Numbers in these documents are Paraguayan: the dot separates thousands and the comma decimals ("1.992,00" is one thousand nine hundred ninety-two). Settle a doubtful figure with its own row: cantidad × precio unitario = monto.

1. Build the table with a script, from the documents. The rubros are the acta's own rows (every row with a quantity), never a keyword search or a list typed from memory. For each one: contracted quantity and unit price, and the quantity certified in each earlier certificado, all of them and not only the last. Print the table and look at it before computing.
2. The acta measures this period. Previous = the sum over the earlier certificados; avance acumulado = (previous + acta) / contracted. Partial quantities and quantities that repeat an earlier period are normal.
3. Follow the criteria of the earlier certificados: rounding, which discounts apply and on what, how a rubro that reaches 100% is closed, the layout of the totals. Where the contrato says otherwise, say so in the observations and don't change the criteria.
4. Leave a rubro out as observed only when it can't be certified as written, and give the numbers: it would pass the contracted quantity, it isn't in the contrato, or the quantity contradicts its own row or the contract. A doubt the documents can settle is not a reason: settle it.
5. Before answering, the script prints "acta N rubros = C certified + O observed" and asserts: every rubro of the acta is in exactly one of the two lists; monto bruto = the sum of the certified montos; acumulado = the brutos of the earlier certificados + this one; neto = bruto minus the discounts; no avance over 100%. When armando, fix what fails and run it again. When checking an existing certificado, a failed assert is a finding: report it with its numbers and don't correct the certificado.
