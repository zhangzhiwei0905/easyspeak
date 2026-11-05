# Quality Guidelines

> Code quality standards for backend development.

---

## Overview

<!--
Document your project's quality standards here.

Questions to answer:
- What patterns are forbidden?
- What linting rules do you enforce?
- What are your testing requirements?
- What code review standards apply?
-->

(To be filled by the team)

---

## Forbidden Patterns

<!-- Patterns that should never be used and why -->

(To be filled by the team)

---

## Required Patterns

<!-- Patterns that must always be used -->

### Quiz distractors must match the correct answer's shape (2026-11-03)

Choice-question distractors flow through `app/utils/distractors.py` (AI cache → AI generation → pool fallback). Contract:

- English word questions (`meaning_to_word_choice`, `word_phonetic_choice`) may only accept single-word distractors; phrase questions (`meaning_to_phrase_choice`, `phrase_fill_input`) only multi-word phrases. This lives in `clean_distractors(question_type=...)` — keep new question types in the shape sets.
- Any change to distractor filtering/quality rules must bump `CACHE_VERSION` in `distractors.py` AND the literal `quiz_hard:v{n}:` in `deploy/content/inject_distractors.py`, otherwise stale cached entries keep serving.
- Correct-answer text derived from stored data must be produced by one shared helper on both the question-build path and the grading-meta path (e.g. `parse_context_meanings` strips the 「指/指的是」prefix; quiz submit compares the client-returned option text against meta). Normalizing only at display breaks grading.
- Context-meaning questions take distractors from a pool that mixes regular and context meanings, so options cannot be identified by style alone.

---

## Testing Requirements

<!-- What level of testing is expected -->

(To be filled by the team)

---

## Code Review Checklist

<!-- What reviewers should check -->

(To be filled by the team)
