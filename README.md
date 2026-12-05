# sunbird-plugins

Ports of [Vencord](https://github.com/Vendicated/Vencord) plugins to
[Sunbird](https://github.com/sunbird-tools/sunbird), the plugin runtime for Discord's native Phoenix
client. Plugins that need runtime features Sunbird doesn't have yet are built against the fork at
[hoangvu12/sunbird](https://github.com/hoangvu12/sunbird). [PORTS.md](PORTS.md) tracks every plugin.

Plugins Sunbird already ships are not duplicated here: install them from Sunbird's Plugin Catalog.
PORTS.md marks them `upstream`.

## Build

```sh
npm i
npm run typecheck
npm run build        # dist/<name>.js
npm run sync-types -- ../sunbird-upstream   # copy phoenix.d.ts from an upstream Sunbird checkout
```

Install a bundle from Discord: Settings → Sunbird → Plugins → `+ File…` or `+ URL`, or copy it to
`%LOCALAPPDATA%\DiscordPhoenix\sunbird\plugins\` and press Reload All.

## Writing a port

- `plugins/<name>/src/index.ts`, starting with `// @description`, `// @version`, `// @author` lines
  and a `// @permissions` line listing what the plugin reaches (`gateway`, `discord`,
  `discord-read`, `http`, `messages`); upstream leaves anything undeclared off the `phoenix` object.
  Credit the Vencord authors in `@author`.
- The API is upstream's `types/phoenix.d.ts`. Desktop Phoenix implements a subset: check
  `crates/runtime-desktop/src/js/ui.rs`, where unsupported calls are no-op shims.
  `types/fork.d.ts` declares the fork's primitives upstream lacks, all optional, so a plugin using
  one loads on upstream without it.
- `globalThis` is frozen, so a plugin cannot leave anything on it for the debug shell.
- Never send account-changing requests to test a port.

## License

GPL-3.0-or-later, as the plugins are derived from Vencord's. Original authors are credited in each
plugin.
