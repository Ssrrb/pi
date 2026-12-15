---
name: tablas
description: The company's tables (obras, contratos, certificados, pagos, presupuestos, facturas, taller), queried read-only with SQL. Read it before any figure from them (a balance, an avance, a ranking, a monthly series, a deviation). Only where `ctrl` lists sqlQuery.
---

# Tablas

1. `ctrl describeTables` first: the tables, their columns and the export date. Never guess a table or a column name; if the table a question needs isn't there, say so.
2. `ctrl sqlQuery '{"sql":"select ..."}'`: DuckDB SQL, read-only. If it says there are more rows than it returned, aggregate in SQL (SUM, COUNT, GROUP BY) instead of adding by hand.
3. For a total, also run the query that breaks it down and check that the parts add up to it. Say so if they don't.

How the usual questions are computed:
- Saldo por certificar: contract plus its adendas minus what is certified or invoiced so far.
- Avance: accumulated over the original amount, as a percentage.
- Desvío of a rubro: executed minus budgeted, in guaraníes and as a percentage.
- Ranking of suppliers or contractors: SUM with GROUP BY. Monthly series: date_trunc by month.
- Taller: cost per unit, open work orders, overdue preventives.

Tables named ctrl_… are a copy of what the company has in Ctrl+ (obras, presupuestos and their items, contratos, certificados and their lines, facturas de proveedores, equipos, órdenes de trabajo, cronogramas, partidas and reference prices). They join by their ids. If they are missing or the person wants today's data, `ctrl traerTablasCtrl '{}'` copies them again from Ctrl+ (it needs Ctrl+ open on this computer with an administrator's session, and takes a while for a big company). If it fails, tell the person the reason as it comes (Ctrl+ closed, no session, not an administrator). The copy is read-only.

Quote the export date ("datos exportados el …"): the tables are not live. Amounts in guaraníes are whole numbers.
