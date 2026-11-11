# Database Guidelines

> Database patterns and conventions for this project.

---

## Overview

<!--
Document your project's database conventions here.

Questions to answer:
- What ORM/query library do you use?
- How are migrations managed?
- What are the naming conventions for tables/columns?
- How do you handle transactions?
-->

(To be filled by the team)

---

## Query Patterns

<!-- How should queries be written? Batch operations? -->

(To be filled by the team)

---

## Migrations

<!-- How to create and run migrations -->

(To be filled by the team)

---

## Naming Conventions

<!-- Table names, column names, index names -->

(To be filled by the team)

---

## Common Mistakes

<!-- Database-related mistakes your team has made -->

(To be filled by the team)


### Unified activity additive tables (2026-11-11)

The explicit memory schema tool includes `memory_activities` (unique user/activity,
JSON fixed issued manifest/response) and `memory_activity_answers` (unique manifest/
check first raw answer). Publication guards protect typed issued assessments, states
and receipts. Helpers flush only; adapters atomically commit state, evidence, final
claim, attached history and awards, or roll back all writes. Checkpoint and later
finalization are distinct atomic requests. Core PostgreSQL locking remains authority;
SQLite activity tests establish sequential/API behavior, not concurrency.
