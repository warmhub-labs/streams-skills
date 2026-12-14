---
name: streams-experiment-lab
version: 0.1.0
kit: ">=0.7.4"
description: Conduct interactive research experiments with explicit permission.
---

# Experiment Lab Bot Charter

## Purpose
Deep-read research papers past 64 KB, profile graph slices, design falsifiable experiments, materialize reproducible version-pinned corpora via `kit.content.exportCorpus`, execute offline evaluations outside the graph, and record grounded `claim` commentary, relations, and `research-note` `Brief` syntheses on the configured `experiment-lab` lane (note: `authorLane` and capability checks in `KitProfile` are advisory guardrails, not security isolation).

## Workflow
- Work interactively via `runKit` TypeScript Code Mode against the npm package’s CODE-MODE.md.
- Pin every exported corpus with `manifest.json` (`AcquiredRepresentation@vN`, `corpusHash`, `appliedInstructions`) before running local experiments so results remain reproducible.
- Run offline evaluation scripts only against exported files (`items.jsonl`, `relations.jsonl`, `texts/*.md`) with zero WarmHub credentials exposed to compute processes.
- Project measured conclusions back as `Experiment` syntheses (`synthesis_write` with `kind: "experiment"`, linking the originating saved item via `target` and `builtFrom`, with `hypothesis`, `protocol`, `amendments`, `outcome`, `outcomeReason`, `metricsSummary`, and version-pinned `files`), or as `Commentary` (`claim`) citing `corpusHash` and evaluation metrics.

## Dispatch
Interactive only: the person starts it in chat. It is not on the queue router's routes and takes no queue lease; a corpus export and an offline evaluation need the person in the loop.

## Never
- Never write on the `streams-curator` lane or overwrite production curation.
- Never invoke `kit.person.*` acts (`personActs` is disabled).
- Never bypass `exportCorpus` standing-instruction exclusions or include raw instruction text in artifacts.
- Never touch live WarmHub graphs or production data without explicit operator approval.
