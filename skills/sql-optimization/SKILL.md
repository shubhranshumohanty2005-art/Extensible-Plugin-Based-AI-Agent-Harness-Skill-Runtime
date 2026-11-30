---
name: sql-optimization
description: Identify slow queries, N+1 loops, missing indexes, and full table scans in SQLite/Postgres code.
triggers:
  - slow query
  - sql optimization
  - explain
  - index
  - n+1
  - database latency
  - full table scan
tools:
  - read_file
  - list_dir
permissions:
  filesystem:
    - "read:./**"
  network:
    - "deny:*"
  shell: []
idleEvictSteps: 3
---

# SQL Optimization Playbook

Follow this guide to improve database query latency and throughput:

1. **Locate data access layer**: Use `list_dir` and `read_file` to find repository modules, migrations, and raw SQL queries.
2. **Detect common bottlenecks**:
   - **N+1 Queries**: Queries executed inside `for`/`map` loops instead of a single `JOIN`, `IN (...)`, or batched lookup.
   - **Unindexed Filters & Sorts**: `WHERE`, `JOIN ON`, and `ORDER BY` columns lacking composite B-tree indexes.
   - **Over-fetching**: `SELECT *` on wide tables when only IDs/counters are needed, or missing `LIMIT`/keyset pagination.
3. **Recommend concrete improvements**: Provide `CREATE INDEX IF NOT EXISTS ...` DDL, rewritten batched SQL, and `EXPLAIN QUERY PLAN` verification steps.
