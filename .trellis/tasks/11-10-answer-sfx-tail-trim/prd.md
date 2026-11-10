# Answer SFX tail trim

## Goal
After a correct or wrong answer, hear the target word/phrase immediately after the feedback sound's natural ending, without an avoidable silent tail or artificial delay.

## Scope and constraints
- User approved this scoped fix and its separate Trellis task on 2026-11-10 after confirming the proposed trim/versioned-resource plan.
- Trim only the correct sound's quiet trailing decay; preserve its recognizable body and a natural fade. Keep the already-short wrong sound unchanged.
- Keep the existing cancellable SFX-ended -> prepared target pronunciation sequence, with no overlap, fixed delay, or guessed early cutoff in playback code.
- Use a new correct-SFX URL and precache it; retain legacy assets for cached clients.
- Keep Continue queuing, cancellation, autoplay-error recovery and target identity intact.
- Initial scope was local-only. User subsequently authorized deployment, commits and archive, then approved the presented three-commit v0.11.1 release plan on 2026-11-10. No Git push or unrelated task changes; preserve rollback and existing user data.

## Delivery
- Deployed and verified as v0.11.1, Web release `20261110-194159`.
- Full Web 401/backend 344/helper 24 checks pass; 31 deployed-bundle checks and
  94 public resource hashes pass. New correct sound is 980 ms; wrong unchanged.
- Work commits, deployment record, then task-only Trellis archive/journal;
  no Git push. See `validation.md` and the linked deployment record.

## Acceptance criteria
- Correct SFX no longer has the previously measured 0.28–0.40 s quiet tail; meaningful ending is followed by less than 100 ms of quiet audio.
- Both sounds decode and play in browser tests. Word and phrase narration is prepared before SFX ends and starts promptly afterwards, without overlapping SFX or advancing before narration finishes.
- Both the new correct resource and unchanged wrong resource are in the generated service-worker precache. Old correct/error assets remain available.
- Frontend lint/build and focused learning/audio tests pass. Browser automation is not a guarantee against network outages, OS audio latency or real-device autoplay restrictions.
