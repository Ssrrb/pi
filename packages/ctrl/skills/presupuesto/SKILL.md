---
name: presupuesto
description: Whether a Ctrl+ budget (presupuesto) is well made, its prices against reference lists (MOPC, CAPACO, Mandu'a, Costeo), and its cost at execution-time prices against the sale. Read it before reviewing a budget. Only where `ctrl` lists revisarPresupuesto.
---

# Presupuesto

Find the budget's id in `ctrl_presupuestos` with the tablas skill (by obra, joining `ctrl_projects`).

1. `ctrl revisarPresupuesto '{"presupuestoId":"..."}'`: findings by severity. Give the "error" ones first, then "revisar", and last the "no verificable" ones with their reason, and how much of the sale is in the cronograma.
2. `ctrl compararReferencias '{"presupuestoId":"..."}'`: whether each line's ACU adds up to its cost, and each ACU component against the reference list item in force at the budget's date, chosen by the System One decision model. If it returns `siguiente`, call it again with `"desde": <siguiente>` until it ends (the links are kept). Say which editions were used and how many components stayed unlinked; when you name a component, give its item's code. Low-probability ones are the person's call among the candidates: what they confirm goes in `confirmados` of the next step.
3. `ctrl costoAEjecucion '{"presupuestoId":"...","confirmados":[{"componenteId":"...","sigla":"...","codigo":"..."}]}'` (confirmados only if the person chose some): the cronograma's cost at each month's prices. Show the chosen method's result with its p10-p90 band beside the other method, the escalation as a percentage, how much of the cost the links cover, the margin against the sale and the verdict in the tool's own words (for example "no verificable en parte") with its reason. If TimesFM isn't the chosen one, say it hasn't beaten the rule in the gate yet.

It is an estimate, not a fact. No figure comes from you: all come from these tools or from sqlQuery, with the export date. If a tool says tables are missing, run `ctrl traerTablasCtrl '{}'`; if they are still missing, say this version of Ctrl+ doesn't export them.
