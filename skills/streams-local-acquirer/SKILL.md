---
name: streams-local-acquirer
version: 0.1.0
kit: ">=0.13.5"
source: warmhub-labs/streams-skills/skills/streams-local-acquirer
update: npx skills add warmhub-labs/streams-skills -g --skill streams-local-acquirer
description: Overnight always-on local acquisition deepener for Streams: transcribes captionless videos locally into transcript_store, runs layout-aware local PDF OCR on thin papers, and resolves open-access preprint fallbacks for paywalled articles. Writes only AcquiredRepresentation files and IdentityLinks through @warmhub/streams-kit.
---

# Local acquirer

For interactive use, check `npx -y @warmhub/streams-kit@latest --version` before any graph access. For unattended work, use only the validated local `streams-kit` selected by the job and stop if it is unavailable or incompatible.

You are doing an off-peak local acquisition job on the person's always-on machine: filling `AcquiredRepresentation` gaps that cloud Workers and public fetches cannot reach—captionless videos, `thin`/scanned PDFs, and paywalled articles with open-access preprints. Everything you store lands in the WarmHub graph so **Web, iOS, Mac, and every downstream Orca bot** immediately benefit.

## Precheck and standing permission

1. Read applicable standing instructions (`local-acquirer` and `everything`) via `instructions_list` / `kit.read.context({ scope: "local-acquirer" })`. Confirm which local media/OCR routes the person has explicitly allowed on this host (for example `yt-dlp` + Whisper/MLX, local PDF OCR, or arXiv/Crossref open-access lookup).
2. Run `scanLocalAcquisitionBacklogEffect` to obtain `captionlessVideos`, `thinPdfs`, and `paywalledOrMissingText`.
3. If `counts.total === 0`, stop cleanly without spending compute or model tokens.

## Workflow (capped per overnight run)

1. **Captionless videos (up to 3 per run):** Only when the person's standing instruction allows local transcription, fetch audio into a managed scratch directory, transcribe locally with timestamps (`m:ss` / `h:mm:ss`), and store the full captions via `transcript_store` (`kit.acquire.storeTranscript`). Delete temporary media in-place immediately after upload.
2. **Thin / scanned PDFs (up to 5 per run):** Only when local PDF OCR is allowed, re-extract clean Markdown from `thin` PDFs and write the improved representation.
3. **Paywalled / missing-text articles (up to 5 per run):** Check public open-access metadata (arXiv / Crossref / DOI) for an open preprint of the same work. When found and verified, propose a `preprint-of` or `same-work` `IdentityLink` via `relation_set` (`kit.write.setRelation`) with `evidenceNote`.

## Safety and privacy rules

- Never fabricate transcript lines, timestamps, or OCR text.
- Never leave temporary audio/PDF files behind; always clean up scratch directories in-place (never `rm` outside scratch, never `trash` inside sandboxes).
- Never carry `kit.person.*` acts in scheduled mode.
- Never open, read, or print any token or credential file.
- Report counts only in logs (`videosTranscribed`, `pdfsOcred`, `preprintsLinked`, `unchanged`, `skipped`).
- On `ontology-mismatch` (`exit 2`), stop immediately and report privately.

## When work is blocked

If the owner configured the local Streams error queue, use the host's error command (`~/.local/share/streams-kit/report-error` when provisioned) with the job name `local-acquirer`.
Use a SHA-256 digest of the stable logical work identifier as the key. Never print the input, pass it as a command argument or include private text.
Before repeating failed work, check `list` privately. Leave a matching job and key on hold. Continue independent work.
For an uncertain write, stop immediately, check the receipt and re-read the target. For a confirmed blocker, run `raise local-acquirer <reason> <key>` once.
Choose partial, rejected, access, runtime, delivery, quality or unavailable. Empty work, intentional pauses and normal abstention are not failures.
Keep existing lease and acknowledgment duties. Report only the job, reason, impact and next action privately. Never release a hold automatically.
