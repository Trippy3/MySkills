# Trippy3 Public Skills

Hybrid Agent Skills repository for Claude Code plugin marketplace, `gh skill`, and `npx skills`.

## Layout

```txt
.
├── .claude-plugin/marketplace.json
├── plugins/public-skills/
│   ├── .claude-plugin/plugin.json
│   └── skills/
└── skills/
```

The canonical skill source lives in `plugins/public-skills/skills/`. The root `skills/` directory is a compatibility mirror for tools that scan repository-level skills.

## Install

### Claude Code Plugin Marketplace

```sh
claude plugin marketplace add Trippy3/MySkills
claude plugin install public-skills@public-skills
```

Example skill commands:

```txt
/public-skills:agents-md-writer
/public-skills:test-strategy-planner
```

### GitHub CLI

```sh
gh skill preview Trippy3/MySkills agents-md-writer
gh skill install Trippy3/MySkills agents-md-writer --agent claude-code --scope user
gh skill install Trippy3/MySkills test-strategy-planner --agent github-copilot --scope project
```

### npx skills

```sh
npx skills add Trippy3/MySkills --list
npx skills add Trippy3/MySkills --skill agents-md-writer -a claude-code
npx skills add Trippy3/MySkills --skill library-update -a codex
npx skills add Trippy3/MySkills --all
```

## Development

Add or edit skills under `plugins/public-skills/skills/<skill-name>/SKILL.md`.

```sh
npm run sync
npm run validate
```

`npm run sync` refreshes root `skills/` from the plugin source. `npm run validate` checks the marketplace manifest, plugin manifest, and mirrored skills.
