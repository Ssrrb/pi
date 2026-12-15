---
name: pronosticar
description: A contract's monthly progress (avance facturado) and its forecast for the coming months, with TimesFM and the contract's rules. Read it before forecasting a contract. Only where `ctrl` lists forecast.
---

# Pronosticar

1. Find the contract's id with the tablas skill (`contratos` table) if you don't have it.
2. `ctrl buildSeries '{"idContrato":"..."}'`: the monthly accumulated invoiced progress in basis points of the original amount (10000 = 100 %), its adendas, the cap (original plus signed adendas) and the export date. Pass `ocid` only if several contracts share that id.
3. `ctrl forecast '{"idContrato":"...","horizonte":3}'` (1 to 12 months): TimesFM 2.5 plus the contract's rules (progress never drops, never passes the cap, never grows faster than its best pace per working day).

Show the forecast next to the naive one (repeat the last value) and the p10-p90 band, say which rules changed it, the model and the export date.

The series ends at the last invoice: if mesesSinFacturas is above 0, the first forecast months (from primerMesPronosticado) already passed at the export date with no invoices recorded; say so. If forecast asks to run `pnpm setup:pronosticar`, tell the person exactly that.

It is an estimate, not a fact: on closed DNCP obras, with rules, it missed by about 1200 to 1450 basis points summed over 3 months on average, barely less than the naive one. Nothing is saved.
