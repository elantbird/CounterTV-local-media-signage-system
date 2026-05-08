# Repository Guidelines

## Project Structure & Module Organization
This workspace is currently a minimal repository stub. The root contains only `.codex`, so contributors should keep the top level clean and add new code with a predictable layout:

- `src/` for application code
- `tests/` for automated tests
- `assets/` for static files
- `scripts/` for setup or maintenance utilities
- root-level config such as `README.md`, `.env.example`, and formatter/linter files

Mirror the source layout in tests when possible. Example: `src/api/client.py` should pair with `tests/api/test_client.py`.

## Build, Test, and Development Commands
No build or test toolchain is configured in this workspace yet. When adding one, expose the main workflows through a single entrypoint such as a `Makefile` or package scripts and document them in `README.md`.

Recommended baseline commands:

- `make dev` to start a local development loop
- `make test` to run the full test suite
- `make lint` to run formatting and lint checks
- `make build` to produce release artifacts, if applicable

## Coding Style & Naming Conventions
Prefer ASCII text unless a file already requires Unicode. Use consistent formatting within each language and adopt the ecosystem formatter as soon as tooling is added. Use lowercase kebab-case for directories, descriptive module names, and test files named `test_<unit>.py`, `<unit>.test.ts`, or the equivalent for the chosen stack.

Keep functions focused, avoid large multipurpose files, and place shared utilities in clearly named modules.

## Testing Guidelines
Add automated tests with every new behavior change. Place tests in `tests/` or beside the source file if the chosen framework favors co-location. New code should ship with happy-path coverage and at least one failure or edge-case assertion.

## Commit & Pull Request Guidelines
Git history is not available in this workspace, so follow a simple convention: short, imperative commit subjects such as `Add initial API scaffold`. Keep each commit scoped to one logical change.

Pull requests should include a brief summary, linked issue or task, local verification notes, and screenshots or sample output when the change affects UI or CLI behavior.

## Security & Configuration Tips
Never commit secrets or machine-specific credentials. Keep local overrides in ignored files and update `.env.example` whenever new configuration is introduced.
