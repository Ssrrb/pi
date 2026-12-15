---
name: pronosticar
description: A contract's monthly progress and its forecast (TimesFM with the contract's rules). Read it before any forecast of avance or facturación. Only where `ctrl` lists forecast.
---

# Pronosticar

1. `ctrl buildSeries '{"idContrato":"..."}'`: the monthly series of invoiced-to-date, in basis points of the original amount (10000 = 100 %). Find the contract id with sqlQuery on contratos if you don't have it.
2. `ctrl forecast` with that series (`ctrl help forecast`): TimesFM 2.5 plus the rules (progress never falls, never passes the original plus signed adendas, never grows faster than its best pace per working day).
3. The series ends at the last invoice: if mesesSinFacturas is over 0, the first forecast months (from primerMesPronosticado) already passed with no invoices recorded; say so. If forecast asks to run pnpm setup:pronosticar, tell the person exactly that.
4. Show it next to the naive forecast (the last value repeated) with the p10-p90 band, which rules changed it, the model and the export date. It is an estimate: on closed DNCP obras it missed by about 1200 to 1450 basis points summed over 3 months, barely better than naive. Nothing is saved; write it to a panel document if asked.
