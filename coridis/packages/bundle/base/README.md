# @coridis/base

The shared first bundle layer: model, tools, fs, web, and agent loop.

**Status: implemented.** This bundle is configuration; its rows are exercised by the end-to-end
`headless` profile run.

## Role

The first bundle layer. Its `cordis.patch.yml` inserts the core services, the filesystem
tool, the web seam and HTTP fetch provider, and the agent loop. Optional web tools and
their search providers are mounted by a preset (`presets/<id>.yml`), so `bundle/base`
never decides whether an agent can search. Later bundles and user patches address rows by
`id`; a patch replaces a row's whole `config`.

## See also

- [architecture](../../../docs/architecture.md)
- [capability seams](../../../docs/capability-seams.md)
