---
name: contratos
description: Find and send this obra's contracts (contratos de subcontrato) and their adendas, or answer questions about their terms. Use when someone asks for a contrato, an adenda, a plazo, or a monto contratado.
---

# Contratos

1. Find the contract with `ctrl listCtrlContracts`, and its adendas with `ctrl listCtrlAdendas '{"contratoId":"..."}'` (check the argument names with `ctrl help listCtrlAdendas`). Match by subcontratista name or object; if several match, report the candidates instead of picking one.
2. To answer a question about terms (monto, plazo, anticipo, retención), read the contract's text from the obra's files (`ctrl searchObra`, then open the file under ~/ctrl) and quote the clause you used.
3. To send it, use `ctrl sendCtrlDocument` (`ctrl help sendCtrlDocument` for its arguments): Ctrl+ prints it with the company's template. The PDF lands on this computer; report its path.
4. New contracts and adendas are registered in Ctrl+ by the company's admin, not here.
