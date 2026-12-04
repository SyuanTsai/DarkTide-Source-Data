# Published-data verification fixtures

`build-input.mjs --id <id> --out <temporary directory>` creates a schema-validated
single-item input and provenance from `data/current.json` and its published data.
Optional `--translation <Translation.md> --translation-commit <sha>` supplies glossary terms.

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
