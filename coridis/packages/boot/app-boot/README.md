# @coridis/app-boot

Profile/bundle composition and Cordis boot helpers.

**Status: implemented.** Behavior is covered by specs in `tests/` under this package.

## Role

Boot library. It reads `profile.yml`, resolves bundle packages and their
`coridis.bundle.patch` files, reads optional declarative presets (`plugins` rows in
`presets/<id>.yml`), and folds bundles, preset layers, user patch files, and inline layers into
one row list. Presets apply after bundles and before user patches, so they choose optional tools
while user patches remain the final override. Each plugin resolves from the app or bundle that
contributed it, and the tree mounts on a fresh `Context`. The composer runs once; it has no file
watcher or hot reload.

## See also

- [architecture](../../../docs/architecture.md)
- [capability seams](../../../docs/capability-seams.md)
