# Published-data verification fixtures

`build-input.mjs --id <id> --out <new path>` requires a trusted, existing physical
parent outside the repository; the destination must not exist, even as an empty
directory or dangling link. It creates a schema-validated single-item input and
provenance from `data/current.json` and its published data.
Optional `--translation <Translation.md> --translation-commit <sha>` supplies glossary terms.

For this standalone CLI, the parent and its resolved ancestors must remain stable
under trusted collaborators. On Unix the parent must be owned by the effective
user and have no group/other write bits (`mode & 0o022` must be zero); `/tmp`
itself is unsuitable. Unverifiable metadata is refused. On Windows choose a
trusted physical parent yourself: POSIX mode is not an ACL check, and this CLI
does not measure Windows ACLs. Same-account processes are trusted collaborators
and must use distinct destinations on both platforms.

Two canonical JSON files are written with exclusive creation into a temporary
directory in that same parent and closed before a single directory rename.
Existing destinations are refused before staging and checked again before rename.
These checks are early refusal, not atomic no-replace: ordinary Unix rename can
replace an empty directory. Local Windows Node 26.13.1 testing refused existing
directories but allowed a directory to replace a regular file; that result does
not establish Node 24 behavior or an ACL guarantee. This procedure relies on the
trusted, stable parent boundary and does not protect against same-account races.
Failures return exit 2, retain any acquired temporary directory and print its
path for inspection. No target cleanup, overwrite or move is attempted after an
error. Successful JSON bytes and inputHash are unchanged. The formal `prove.mjs`
entry point uses the fixture library directly and is unaffected by this CLI rule.

The fixture library copies all four complete categories for candidate and extract.
It calls verify with explicit paths, empty state and `--issues off`; no runner or
API is used. The caller must provide a local translation file (an empty file is valid).

The **simulated previous is not a real historical version**. Only the published
files' gameVersion headers become `1.13.3`; the schema disallows `1.13.3-sim`.
Copies and their marker exist only in temporary directories outside the repository.
Never pass them to data, write, deploy or any publication path.

The 67 existing baseline failures reflect missing effectFormats, text.json and
limitations of the existing code value sources.
Published inputs can lock an official effect, but verify cannot independently
validate that lock without effectFormats and text.json.

The reference Skill SHA is `1a03986aa698a0d754ffe7064b5f79267a5b3861`.
After SYP-811 and SYP-814 merge, use the new SHA and rerun tests and second-level review.

## Shared runner proof

Run offline in a new directory outside the repository:

```powershell
$env:SYP365_SKILL_DIR = '<fixed Skill checkout>'
node pipeline/ai-describe/prove.mjs --out <new-success-directory> --transport fake
node pipeline/ai-describe/prove.mjs --failure-drill --out <new-drill-directory>
node --test tests/pipeline/ai-describe.*.test.mjs
```

The entry point builds the input, calls `Client.call` once using the translator
role, then compares full-category verification against an unchanged baseline.
Success adopts changed wording. The drill changes one numeric token outside the
official effect and proves that verify retains the simulated previous description.
Both use FakeTransport, zero retries and zero real API calls. An omitted glossary
uses an explicit empty file inside the output directory. Existing output is refused;
artifacts are never deleted. `describe.py` runs with `python -B` and the Skill's
`packages/claude-runner` on PYTHONPATH. Its fake-response argument is a test input,
not a bypass of schema, identity, or effect checks.

Artifacts: `ai-input.json`, `input-provenance.json`, `ai-output.json`,
`verify-report.json`, `run-summary.json`, plus runner usage, baseline, candidate,
extract, simulated previous and verification output. API/schema failure produces
no ai-output and marks verify as `not-run`. Summary distinguishes simulated requests
from `apiCalls`; usage comes from the shared runner. Failed verification is never
reported as passed. Missing Skill configuration skips only runner-dependent tests;
a configured invalid path fails. Node-only comparisons and real candidate negatives
still run without Skill configuration.

The Actions-only anthropic contract is:

```text
node pipeline/ai-describe/prove.mjs --id <itemId> --out <dir> --skill-dir <skill checkout> --translation <mods checkout>/Referneces/Translation.md --translation-commit <mods sha> --transport anthropic --model claude-sonnet-5-5 --max-tokens 8192 --timeout 300
```

Anthropic SDK construction is delayed until this explicit Actions path, using the
existing ANTHROPIC_API_KEY secret, a 300-second timeout and zero retries. Local
verification uses fake only. Published-data proof checks the raw response effect,
candidate and final official origin; separate shared offline fixtures exercise the
verify lock itself. It does not run diff.mjs or prove a real version change.
