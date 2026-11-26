# sunbird-plugins

Ports of [Vencord](https://github.com/Vendicated/Vencord) plugins to
[Sunbird](https://github.com/sunbird-tools/sunbird), the plugin runtime for Discord's native Phoenix
client. Plugins that need runtime features Sunbird doesn't have yet are built against the fork at
[hoangvu12/sunbird](https://github.com/hoangvu12/sunbird). [PORTS.md](PORTS.md) tracks every plugin.

Plugins Sunbird already ships (clear-urls, message-logger, platform-indicators, silent-typing,
text-replace) are not duplicated here: install them from Sunbird's Plugin Catalog.

## Build

```sh
npm i
npm run typecheck
npm run build        # dist/<name>.js
npm run sync-types   # copy phoenix.d.ts from ../sunbird after the fork's API changes
```

Install a bundle from Discord: Settings → Sunbird → Plugins → `+ File…` or `+ URL`, or copy it to
`%LOCALAPPDATA%\DiscordPhoenix\sunbird\plugins\` and press Reload All.

## Writing a port

- `plugins/<name>/src/index.ts`, starting with `// @description`, `// @version`, `// @author` lines.
  Credit the Vencord authors in `@author`.
- The API is `types/phoenix.d.ts`. Desktop Phoenix implements a subset: check
  `crates/runtime-desktop/src/js/ui.rs` in the fork, where unsupported calls are no-op shims.
- Never send account-changing requests to test a port.
- Keep a hook's rewrite a pure function and hand it to `expose` from `lib/expose.ts`, so it can be
  tried from the debug shell on a sample payload: `-Eval "ports['unindent'].unindentMessage('...')"`.

## License

GPL-3.0-or-later, as the plugins are derived from Vencord's. Original authors are credited in each
plugin.
