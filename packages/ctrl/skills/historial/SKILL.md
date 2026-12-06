---
name: historial
description: Look up past messages, files people sent and thread reports for this obra in ~/.ctrl/obra.db. Use for "qué hablamos ayer", "qué facturas cargamos la semana pasada", or who asked for something.
---

# Historial

Query ~/.ctrl/obra.db read-only with one shell call that returns only the rows you need:

```bash
sqlite3 -readonly -header -column ~/.ctrl/obra.db "<query>"
```

Tables:

- `messages(id, at, platform, chat, sender, sender_id, role, text, attachments)`: every message in and out. `at` is ISO UTC; `role` is user, assistant or report; `attachments` is a JSON array of paths.
- `messages_fts(text)`: full-text index over messages (`rowid` = `messages.id`).
- `threads(name, status, chat, requested_by, brief, report, created_at, updated_at)` and `reports_fts(name, report)`.
- `files(path, origin, at)`: files people sent (origin chat).

Examples:

```sql
-- What was said yesterday, in Paraguay's time (UTC-3): shift both sides, since `at` is UTC
select at, sender, substr(text, 1, 200) from messages where date(at, '-3 hours') = date('now', '-3 hours', '-1 day') order by at;
-- Invoices mentioned in the last 7 days
select m.at, m.sender, substr(m.text, 1, 200) from messages_fts f join messages m on m.id = f.rowid
where messages_fts match 'factura*' and datetime(m.at) >= datetime('now', '-7 days') order by m.at;
-- Thread reports about a supplier
select name, substr(report, 1, 300) from reports_fts where reports_fts match 'ferreteria';
```

Never write to obra.db. Limit results (`limit 50`) and select only the columns you need.
