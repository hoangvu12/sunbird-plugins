# Port tracker

Phase 1 is every Vencord plugin the owner runs. Phase 2 is the rest of Vencord (167 plugins), added
here after triage.

Status: `done` works on Desktop Phoenix, `upstream` use Sunbird's own catalog plugin, `plugin` portable
with today's `phoenix` API, `needs: <primitive>` waits on a runtime primitive in the fork,
`big` needs new screens, `n/a` has nothing to fix on Phoenix (web/Electron only, or Vencord plumbing).

## Phase 1: plugins in use

| Vencord plugin | Status | Notes |
|---|---|---|
| ClearURLs | upstream | `clear-urls` |
| MessageLogger | upstream | `message-logger`, set "Ignore bots" off to match |
| PlatformIndicators | upstream | `platform-indicators` |
| SilentTyping | upstream | `silent-typing` |
| TextReplace | upstream | `text-replace`, rules as `/pattern/g=>replace` |
| ReadAllNotificationsButton | done (v1) | `read-all`. Button lives on its settings page; needs: server rail element for Vencord's placement under the Home button. Untested end to end (acks real channels). |
| ShowMeYourName | done (v1) | `show-me-your-name`. Rewrites names in incoming payloads, so Phoenix may cache them; needs: text in message header decorations for a clean version. |
| ForceOwnerCrown | needs: guild id in member decoration ctx | owner_id is in the `guilds` cache table |
| AlwaysTrust | needs: native patch of the link/file warning decision | |
| DisableCallIdle | needs: native patch of the voice idle timeout | |
| GameActivityToggle | needs: desktop header/panel button | Phoenix may already have the toggle in Activity Privacy |
| OnePingPerDM | plugin? | Try setting SUPPRESS_NOTIFICATIONS (1<<12) on later DM messages before ack; untested whether Phoenix honors it on incoming messages |
| FavoriteEmojiFirst | needs: emoji autocomplete ordering hook | |
| DontRoundMyTimestamps | needs: timestamp formatter patch | |
| FullSearchContext | needs: context menu on search results | `context_menu.rs` exists |
| VolumeBooster | needs: per-user volume cap patch | |
| ValidUser / ValidReply | check first | Phoenix may already fetch unknown mentions and replies |
| ShowHiddenChannels | big | Interim idea: a page listing hidden channels from the cache, if Phoenix keeps them |
| ShowHiddenThings | big / check | Mostly server-flag UI |
| ExpressionManager | big | |
| NSFWGateBypass | n/a | Stale entry, not in the owner's Vencord build |
| FixDiscordCss, FixImagesQuality, NoTypingAnimation, NoDevtoolsWarning, NoOnboardingDelay, ReactErrorDecoder, CrashHandler, F8Break, YoutubeAdblock | n/a | Web/Electron only, recheck NoTypingAnimation and YoutubeAdblock against Phoenix |
| *API plugins (BadgeAPI, ChatInputButtonAPI, CommandsAPI, ContextMenuAPI, MemberListDecoratorsAPI, MessageAccessoriesAPI, MessageDecorationsAPI, MessageEventsAPI, MessagePopoverAPI, MessageUpdaterAPI, NoticesAPI, ServerListAPI, UserSettingsAPI, ConcatenatedComponentExtractor) | primitives | Rebuilt as `phoenix` API primitives in the fork, not as plugins |
