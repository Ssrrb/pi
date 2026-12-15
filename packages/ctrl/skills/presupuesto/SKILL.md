---
name: presupuesto
description: Whether a Ctrl+ presupuesto is well made. Its findings, its APUs against reference prices, and its cost at each month's prices. Read it before judging a presupuesto. Only where `ctrl` lists revisarPresupuesto.
---

# Presupuesto

1. `ctrl revisarPresupuesto '{"presupuestoId":"..."}'` with the id from ctrl_presupuestos (look it up with sqlQuery by obra in ctrl_presupuestos and ctrl_projects). Give the findings by severity: "error" first, then "revisar", then what is "no verificable" and why, and how much of the sale is in the cronograma.
2. `ctrl compararReferencias`: whether each line's APU adds up to its cost, and each component against the reference list item (MOPC, CAPACO, Mandu'a, Costeo) in force at the presupuesto's date. If it returns siguiente, call it again with desde = siguiente until done. Say which editions were used and how many components stayed unlinked; name a component with its item's code. Low-probability links are the person's to pick among the candidates: what they confirm goes in confirmados of costoAEjecucion.
3. `ctrl costoAEjecucion` with the id: the cronograma's cost at each month's prices. Show the chosen method's result with its p10-p90 band next to the other method, the escalation in percent, how much of the cost the links cover, the margin against the sale and the verdict in the tool's own words with its reason. If TimesFM isn't chosen, say it hasn't beaten the rule at the gate yet.
4. No figure comes from you: all come from these tools or sqlQuery, with the export date. If a tool says tables are missing, call traerTablasCtrl (ctrlmas skill); if still missing, say this Ctrl+ version doesn't export them.
