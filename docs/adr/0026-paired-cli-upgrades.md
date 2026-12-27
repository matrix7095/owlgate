# ADR-0026: Explicit upgrades of a paired CLI

- **Date**: 2026-12-26

## Context

[Directory review #98](https://github.com/matrix7095/owlgate/issues/98) found that a runtime downloader could replace code pinned by the plugin directory. A mutable release can change both a bundle and its checksum. [PR #107](https://github.com/matrix7095/owlgate/pull/107) removed the downloader and left all callers with manual instructions. A paired host may have no desktop plugin service. A global npm installation can leave its launcher pointing at the old file.

## Decision

A person or an agent authorized to install CLI releases can explicitly pipe a file into `owlgate upgrade --apply`. The caller controls transport. OwlGate retrieves only release metadata from the fixed GitHub API endpoint. It accepts the latest stable OwlGate CLI asset by name, length and SHA-256. It checks the staged version before replacing the running paired bundle and checks the installed version before discarding the backup.

The plugin continues to stream its reviewed files. Neither the plugin nor a routine version check initiates this command. An explicit CLI upgrade trusts the GitHub release publisher independently of the Orca directory. The digest detects corruption and substitution in transit. A compromised publisher could change both the asset and its metadata.

## Consequences

The command needs GitHub metadata access and write access to the existing paired installation. A failed installed version check restores the old file or reports the backup path if restoration fails. The launcher and adjacent assets remain under plugin management. A subsequent explicit reinstall can replace this CLI with the plugin's copy.
