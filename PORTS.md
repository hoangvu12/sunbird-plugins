# Port tracker

Phase 1 is every Vencord plugin the owner runs. Phase 2 is the rest of Vencord: all 167 plugins are
triaged below from their source. "plugin" verdicts are judged from source, not yet tried on a device.

Status: `done` ran on Desktop Phoenix, `ported` is bundled but judged from source only, `upstream` use
Sunbird's own catalog plugin, `plugin` portable with today's `phoenix` API, `needs: <primitive>` waits
on a runtime primitive in the fork,
`big` needs new screens, `n/a` has nothing to fix on Phoenix (web/Electron only, or Vencord plumbing).

## Phase 1: plugins in use

| Vencord plugin | Status | Notes |
|---|---|---|
| ClearURLs | upstream | `clear-urls` |
| MessageLogger | upstream | `message-logger`, set "Ignore bots" off to match |
| PlatformIndicators | upstream | `platform-indicators` |
| SilentTyping | upstream | `silent-typing` |
| TextReplace | upstream | `text-replace`, rules as `/pattern/g=>replace` |
| ReadAllNotificationsButton | ported | `read-all`. Rail text button under Home (settings button without the fork's rail buttons). Since v1.3, on desktop it calls Discord's own bulk Mark As Read (the fork's `phoenix.readStates.markGuildsRead`, what a server folder's menu calls) with every server that has unread text, voice, thread, forum or media channels in the cache, so Phoenix paces the acks and updates its unread state. Without it, or when it fails (Discord minimized), it POSTs `/read-states/ack-bulk` in chunks of 100, 1.5 s apart, retrying a 429 after `retry_after` up to 4 times; Phoenix's unread markers may then stay until it resyncs. No channel permission check, unlike Vencord. Untested end to end (acks real channels). |
| ShowMeYourName | done (v2) | `show-me-your-name`. The username as muted header decoration text after the name Phoenix draws, compared with the server nickname from the `members` cache (by the header's `guildId`), else the display name; no payload rewriting. Phoenix's name cannot be replaced, so the modes only choose what follows it. Needs the fork's header-decoration-text and header `guildId`. Friend nicknames are not read. |
| ForceOwnerCrown | done | `force-owner-crown`. A crown member decoration for `guilds.v.properties.owner_id`, using the fork's `guildId` in the member decoration ctx, only in servers with a hoisted Administrator role, where Discord hides its own crown. |
| AlwaysTrust | ported | `always-trust`. Two switches enabling the fork's `phoenix.tweaks.alwaysTrust`, which answers the link classifier's `is_trusted_domain` (no "Leaving Discord") and `suspicious_download` (no "Potential Dangerous Download") in libdiscord `markup`. App links (non-HTTP schemes) and known abusive domains still warn. |
| DisableCallIdle | ported | `disable-call-idle`. Enables the fork's `phoenix.tweaks.disableCallIdle`. The DM/group call hang-up after 180 s alone (`CallIdleManager` in `discord-desktop-voice`) is kept by answering its `2026-10-camp-in-dm` experiment lookup with bucket 1 ("keep"); the timer still runs and ends without hanging up. The AFK move and AFK disconnect in libdiscord `ops-voice/guild_afk_timeout.rs` are skipped. |
| GameActivityToggle | ported | `game-activity-toggle`, on the fork's `addUserPanelButton` |
| OnePingPerDM | ported | `one-ping-per-dm`. Gateway `before` on DM/GDM `messageCreate` sets SUPPRESS_NOTIFICATIONS (1<<12) while the DM is already unread, from `read_states` at load and in memory after, cleared by acks and your own messages. Whether Phoenix honors the flag on incoming messages is unverified, and the flag stays in its cache. |
| FavoriteEmojiFirst | ported | `favorite-emoji-first`, on the fork's `phoenix.messages.onEmojiAutocomplete` |
| DontRoundMyTimestamps | ported | `dont-round-my-timestamps`. Enables the fork's `phoenix.tweaks.dontRoundTimestamps`, which floors the six `round` calls in Phoenix's Rust port of moment's `relativeTime` (libdiscord `intl`) and moves the redraw scheduler to whole units. Covers `<t:..:R>`, reminders, "Last played", forum "Active" and the other relative labels; not "Today at" calendar times. |
| FullSearchContext | ported | No plugin: the fork adds `addMessageAction` items to the search result menu |
| VolumeBooster | needs: discord_media.exe patch | The slider max (perceptual 200, `mov r8, 0x4348000000000000` in the user and stream volume menus) and the display clamp (amplitude-to-perceptual capped at 200) live in `Discord.exe`, but the voice engine runs in `discord_media.exe`, which takes `SetUserVolume` over IPC and clamps it to `min(max(v, 0), 200) / 100` (rva `0x1872e5` on this build). Sunbird only runs in `Discord.exe`, so a raised slider would do nothing above 200%. |
| ValidUser | ported | `valid-user`. Phoenix does not fetch: `<@id>` with no known user draws `UNKNOWN_USER_MENTION_PLACEHOLDER` "unknown-user" (fn `+0x94153f0`, called from the markup renderer `+0x555767f`), and the API command table has `get_user_profile`/`ensure_members`/`watch_users` but no fetch of a user by id. Mentions resolve from the message's `mentions[]` (kept in the `messages` cache). A plugin can fill `mentions[]` for content ids that lack an entry, from `GET /users/:id`, in `onResponse` on message lists; live gateway messages already carry them. Reply quotes are stored without `mentions`, a likely source of unknown-user too. Missing `mentions[]` entries come from users seen earlier, Phoenix's `users` cache, then `GET /users/:id` (3 per 10 s, 60 an hour, pause on 429, 404 remembered), in message lists, search, pins and gateway creates/edits (whose misses fill later payloads), replied-to messages and forwards too. Never adds your own id; skips code. Eager, not on hover. Whether Phoenix resolves mentions from `mentions[]` is unverified |
| ValidReply | ported | `valid-reply`. Phoenix does not fetch: a reply whose payload lacks `referenced_message` draws `REPLY_QUOTE_MESSAGE_NOT_LOADED` "Message could not be loaded" (fns `+0x466f890`, `+0x46a92d3`; state enum `not_loaded`/`deleted`/`placeholder` in `views/threads.rs`, fn `+0x9f84792`), and no command fetches one message (only `load_gap`, `jump_to_message`, `load_older_messages`...). About 3% of cached replies lack it. A plugin can fill it in `onResponse` on `GET /channels/:id/messages` from `?around=<id>&limit=1`, or set `referenced_message: null` when the id comes back different (deleted). In `onResponse` on `GET /channels/:id/messages`, replies lacking it are filled from messages seen earlier, else from `?around=<id>&limit=1` (at most 3 per list, awaited inside the 4 s reply budget, 120 an hour, pause on 429); a different message back sets `referenced_message: null` like Discord. Late answers fill the next list. Eager, not on hover |
| ShowHiddenChannels | ported | `hidden-channels`. "Hidden Channels" in the server context menu opens a page of the channels you cannot view, computed from the cached roles, your member roles and channel overwrites: name, type, category, topic, created, last message, slowmode, bitrate, and the roles (from overwrites) and members that can see it. Phoenix keeps hidden channels in `channels` and `channel_overwrites`, but Discord obfuscates nearly all of them now (one shared placeholder name, no topic, a single @everyone overwrite denying View Channel), so "who can see it" then shows only Administrator roles. No channel-list or lock-screen patch |
| ShowHiddenThings | needs: native-patch:permission-checks | Same gates exist. Timeout icon: `timeout-icon-` with "This is only visible to moderators and indicates this user is timed out." (fn `+0x5602d51`), drawn only when the header model's flag byte (`+0x231`, read at `+0x4c49acf`) is set; `show-timeout-duration` already covers it as text. Invites paused: `rail-invites-paused`/`guild-invites-paused` "Invites paused for this server" in the rail (fn `+0x4b7844b`), gated by `clock_selectors::GuildInvitesPaused` (`+0x50a513f`); whether that selector adds the Manage Server check is unconfirmed. Mod view: "Open in Mod View" (`GUILD_MEMBER_MOD_VIEW_TITLE`, `nav/profile/header`) behind `page_selectors::ModViewGranted` |
| ExpressionManager | big | |
| NSFWGateBypass | n/a | Stale entry, not in the owner's Vencord build |
| FixDiscordCss, FixImagesQuality, NoTypingAnimation, NoDevtoolsWarning, NoOnboardingDelay, ReactErrorDecoder, CrashHandler, F8Break, YoutubeAdblock | n/a | Web/Electron only, recheck NoTypingAnimation and YoutubeAdblock against Phoenix |
| *API plugins (BadgeAPI, ChatInputButtonAPI, CommandsAPI, ContextMenuAPI, MemberListDecoratorsAPI, MessageAccessoriesAPI, MessageDecorationsAPI, MessageEventsAPI, MessagePopoverAPI, MessageUpdaterAPI, NoticesAPI, ServerListAPI, UserSettingsAPI, ConcatenatedComponentExtractor) | primitives | Rebuilt as `phoenix` API primitives in the fork, not as plugins |

## Missing primitives, ranked

How many of the 167 plugins each primitive unlocks or completes (optional uses in parentheses).
Native and UI patches are almost all one plugin each: 28 distinct native-patch and 21 ui-patch targets.

| Primitive | Plugins |
|---|---|
| context-menu-item | 10 (+3): BetterRoleContext, BiggerStreamPreview, CopyUserURLs, PermissionsViewer, PinDMs, ReplaceGoogleSearch, ServerInfo, ReviewDB, ViewIcons, ViewRaw (non-message); optional GreetStickerPicker, NewGuildSettings (ported with it), CopyEmojiMarkdown |
| composer-button | 5 (+1): AddAttachments, PreviewMessage, SendTimestamps (date picker), SilentMessageToggle, VoiceMessages; optional Translate |
| composer-text-hook | 4: CharacterCounter, GifPaste, PreviewMessage, QuickMention |
| media-viewer-hook | 4: BiggerStreamPreview, ImageZoom, PictureInPicture, ViewIcons |
| open-external | 4: OpenInApp, ReplaceGoogleSearch, ReverseImageSearch, VoiceDownload (ported copying the link) |
| profile-section | 3 (+1): MutualGroupDMs, ReviewDB, ShowConnections; optional UserVoiceShow (ported without it) |
| header-decoration-text | in the fork (`spans` on header decorations): ShowMeYourName, ShowTimeoutDuration, UserMessagesPronouns ported |
| slash-commands (desktop) | 3 (+1): CustomCommands, petpet, SpotifyShareCommands; FriendInvites' Vencord form |
| server-rail-button | 2: ReadAllNotificationsButton, ServerListIndicators |
| emoji-autocomplete-hook | in the fork (`phoenix.messages.onEmojiAutocomplete`): FavoriteEmojiFirst ported; NoServerEmojis can filter with it |
| user-popout-element | 2: PermissionsViewer, ReviewDB |
| rich-presence-api | 2: CustomRPC, MusicRichPresence |
| navigate | 2: JumpToTop, KeepCurrentChannel |
| voice-api | 1 (+1): CallTimer; optional UserVoiceShow |
| chat-header-button | 1: JumpToTop |
| user-panel-button | in the fork (`addUserPanelButton`): GameActivityToggle ported |
| member-decoration-guild | in the fork (`guildId` in the member decoration ctx): ForceOwnerCrown |
| one-offs | file-picker, running-games-event, theme-css, image-codec, message-upload, pip-window, link-open-hook, keybind-hook, message-click-hook, settings-toggle-native, tts-api, audio-recording, local-socket, emoji-picker-hook (sticker press) |

Totals: ported 37, upstream 12, done 4, plugin 1, needs 83, big 5, n/a 25.

## All Vencord plugins

| Vencord plugin | Status | Notes |
|---|---|---|
| accountPanelServerProfile | needs: ui-patch:account-panel | Right-click (or left-click) the account panel to open your server profile popout instead of the global one. |
| addAttachments | needs: composer-button, file-picker | Adds an attach button to the composer while editing a message. No file picker on desktop, and composer buttons are a no-op there. |
| alwaysAnimate | needs: native-patch:can-animate | Forces `canAnimate`/`animate` true for avatars, emoji, banners, role gradients and status emoji. Check first whether Phoenix has an "animate always" setting. |
| alwaysExpandRoles | needs: ui-patch:profile-roles-expand | Defaults the profile popout's role list to expanded. |
| alwaysTrust | ported | `always-trust`, on the fork's `phoenix.tweaks.alwaysTrust`, which answers Phoenix's trusted-domain and suspicious-download checks. |
| anonymiseFileNames | ported | `anonymise-file-names`. `discord.onRequest` renames every attachment in the message POST (random, consistent or timestamp, keeping `SPOILER_`). The per-file toggle is an on/off switch. A multipart message POST is left alone, and the staging upload keeps the original name. |
| arRPC.web | n/a | Bridges an arRPC server to Discord Web's LOCAL_ACTIVITY_UPDATE. Web only. |
| autoDndWhilePlaying.discordDesktop | needs: running-games-event | Switches status to DND while a game runs. Setting status works today (`PATCH` settings-proto), but plugins get no running-games signal. |
| betterFolders | big | Puts open folders in a second guild sidebar, plus folder auto-open/close behaviour. A new screen region in the server rail. |
| betterGifAltText | needs: ui-patch:image-alt-text | Sets GIF accessibility alt text from the GIF's tags or filename instead of "GIF". |
| betterGifPicker | needs: ui-patch:gif-picker-tab | Opens the GIF picker on Favorites by default. |
| betterRoleContext | ported | `better-role-context`. "Copy Role Color" (primary color for gradient roles) and "Copy Role Icon URL" (or the role's unicode emoji) in the role context menu, roles looked up across the `guilds` cache. No image viewer, so the icon URL is copied. Edit Role and View Role Members are left out. |
| betterRoleDot | needs: ui-patch:role-dot | With the "role dot" accessibility mode, shows both the dot and colored names, and copies the color on click. |
| betterSearch | needs: native-patch:search-filters | Adds hidden search filters (author type, has:, etc.) to the search box parser and autocomplete. An interim could rewrite leftover tokens in `GET .../messages/search` via `onRequest`, if Phoenix passes them through as `content`. |
| betterSessions | ported | `better-sessions`. A Sessions page (settings button, `openPage`) with exact last-used times and a key per session; custom names as `key = name` lines in a text setting; `ui.notify` on sessions not seen before, checked at load and, when on, at most every N minutes on gateway traffic (plugins have no timers). An `onResponse` on `GET /auth/sessions` puts the name and exact time into the location line of Discord's own Devices page, if Phoenix loads it through the hooked transport. No platform icons or NEW badge in that page. |
| betterSettings | n/a | Settings-menu crossfade, preload and cog context menu in the web UI. |
| betterUploadButton | needs: ui-patch:upload-button-click | Single click uploads, right click opens the menu. Check first how Phoenix desktop's attach button behaves. |
| betterYoutubeEmbeds.desktop | n/a | Injects scripts into YouTube iframes (ad filter, UMG-block recovery). Electron frames only. |
| biggerStreamPreview | needs: context-menu-item, media-viewer-hook | "View Stream Preview" in the stream context menu, opening the `/streams/:key/preview` image large. |
| blurNsfw | ported | `blur-nsfw`. Gateway `before` on MESSAGE_CREATE/UPDATE and an `onResponse` on message history mark attachments in NSFW channels (or threads of one, from the `channels` cache and channel events) as spoilers: `SPOILER_` name prefix, IS_SPOILER flag, `is_spoiler`. Click-to-reveal instead of hover, no blur amount, embeds (link previews) are not covered. Marked messages stay in Phoenix's cache after the plugin is off. Ignore-list as a setting. |
| callTimer | needs: voice-api | Shows elapsed time in the voice connection panel. The join time can be tracked from own VOICE_STATE_UPDATE, but there is nowhere to draw it. |
| characterCounter | needs: composer-text-hook | Live character count with colouring near the limit under the chat input. |
| clearURLs | upstream | `clear-urls` |
| clientTheme | needs: theme-css | Tints the client with a chosen color via CSS variables. |
| colorSighted | needs: ui-patch:status-masks | Replaces colorblind status shapes with plain dots. |
| consoleJanitor | n/a | Silences Discord web console loggers. |
| consoleShortcuts | n/a | DevTools console aliases for webpack stores. The debug shell's `-Eval` covers the need. |
| copyEmojiMarkdown | ported | `copy-emoji-markdown`. "Copy Emoji Markdown" message action, shown when the text or (a setting) the reactions hold custom emoji, copies `<:name:id>`/`<a:name:id>`, picked with `choose` when there are several. The emoji's own right-click menu (expression-picker) has no hook. |
| copyFileContents | ported | `copy-file-contents`. A message action on messages with text attachments downloads the file with `phoenix.fetch` (re-signing an expired link via `/attachments/refresh-urls`) and copies it; `choose` picks among several. Files over 1 MB are refused. |
| copyUserURLs | ported | `copy-user-urls`. "Copy User URL" in the user context menu through the fork's `addContextMenuItem`, copying `<https://discord.com/users/:id>` like Vencord (the brackets are a setting). |
| crashHandler | n/a | React error-boundary recovery in the web client. |
| customCommands | needs: slash-commands | User-defined tags as slash commands with `{{arg}}` templating and ephemeral replies. `commands.register` is a no-op on desktop. |
| customIdle | needs: native-patch:idle-timeout | Changes or disables the auto-idle timeout, optionally staying idle until confirmed. |
| customRPC | needs: rich-presence-api | Sets a fully custom Rich Presence activity. Plugins cannot send presence. |
| dearrow | upstream | `dearrow` |
| decor | big | Custom avatar decorations from Decor's own service: profile customization section, a creation/picker UI, and patching the decoration URL for other users. |
| devCompanion.dev | n/a | WebSocket link to the Vencord VS Code extension for testing patches. Vencord dev tooling. |
| directFileDownload.desktop | needs: native-patch:file-download | Downloads attachments straight to disk instead of opening the browser. No file-write API, and Phoenix's download path is unknown. |
| disableCallIdle | ported | `disable-call-idle`, on the fork's `phoenix.tweaks.disableCallIdle`, which keeps idle DM calls and skips the AFK move and disconnect. |
| DisableDeepLinks (noDeepLinks.web) | n/a | Web-only "open in app" modal. |
| dontRoundMyTimestamps | ported | `dont-round-my-timestamps`, on the fork's `phoenix.tweaks.dontRoundTimestamps`, which floors Phoenix's Rust port of moment's `relativeTime`. |
| experiments | needs: native-patch:developer-flag | Unlocks the experiments/developer settings. The Android runtime has a staff hook, so check whether Desktop Phoenix has a similar flag. |
| expressionManager | big | Clone, edit and delete emoji/stickers from picker context menus, plus copy/save sticker links and remove-from-recents. Needs context menus on picker items, upload flows and permission checks. |
| F8Break | n/a | Hits `debugger` on F8 in the web DevTools. Phoenix has no JS DevTools; the debug shell and `phoenix.native.hook` cover debugging. |
| FakeNitro | upstream | `fakenitro` |
| FakeProfileThemes | ported | `fake-profile-themes`. `onResponse` on `GET /users/:id/profile` decodes 3y3 colors from `user_profile.bio` and `guild_member_profile.bio` into `theme_colors` (Nitro colors first, a setting). Settings take two hex colors and a "Copy 3y3" button; no color picker or live preview. Unverified that Phoenix draws theme colors on profiles without Nitro. |
| FavoriteEmojiFirst | ported | `favorite-emoji-first`. Moves favorites ahead in the fork's `phoenix.messages.onEmojiAutocomplete`, which hooks the sort-and-truncate step of libdiscord's emoji search (client `ops/autocomplete.rs`), so the handler sees every match before Phoenix's cut, like Vencord's `maxCount: Infinity`. `favorite` comes from `favorite_emojis` in the cached `settings.frecency` proto. Also reorders the other emoji autocompletes built on that search. Desktop only. |
| FixCodeblockGap | n/a | Fixes a regex in Discord web's markdown parser that keeps a blank line after code blocks. Phoenix has its own parser; check whether the gap exists before doing anything. |
| FixImagesQuality | needs: native-patch:image-src | Rewrites attachment image src to full resolution / original. Phoenix builds media-proxy URLs itself; rewriting `proxy_url` in gateway payloads is worth one try but probably not honored. |
| FixSpotifyEmbeds | n/a | Electron main-process injection into Spotify embed iframes to set volume. No iframes in Phoenix. |
| ForceOwnerCrown | done | `force-owner-crown`. Crown for the guild owner where Discord hides its own (a hoisted Administrator role), from `owner_id` in the `guilds` cache table and the member decoration's `guildId`. |
| FriendInvites | ported | `friend-invites`. Settings-page buttons: create (copies the link), view (`openPage` with copy buttons) and revoke all (confirmed with `choose`). Vencord's slash commands are a no-op on desktop. |
| FullSearchContext | ported | No plugin. Search results build their own menu (search crate, `nav/menus/message_search.rs`: pin, mark unread, copy link, delete, copy message and author ids), not `MessageContextMenu`, so plugin message items were missing there. The fork hooks that builder and appends the `addMessageAction` items with `messageId` and `channelId`. Discord's own chat-only items (reply, edit, react, forward) are not added. |
| GameActivityToggle | ported | `game-activity-toggle`. A user panel button left of mute and deafen (the fork's `addUserPanelButton`; Phoenix's panel has no such toggle, only Settings, Activity Privacy, Share my activity). Reads `/users/@me/settings-proto/1`, then PATCHes it back with the whole `status` message, `show_current_game` flipped, pinned to `required_data_version`; red slashed icon while off. Follows Phoenix's own settings-proto PATCH replies. No right-click Spotify menu. |
| GifPaste | needs: ui-patch:gif-picker-select, composer-text-hook | Picking a GIF inserts its URL into the composer instead of sending. |
| GifProviderSwitcher | ported | `gif-provider-switcher`. `onResponse` on `/gifs/search`, `/gifs/suggest`, `/gifs/trending` (categories), `/gifs/trending-gifs` and `/gifs/trending-search` (all present in Discord.exe) answers with Tenor or Giphy results via `phoenix.fetch`, matching `media_format`; Tenor shares are registered on `POST /gifs/select`. Provider picked in settings, not in the picker. One page of 50 per search, as reply hooks time out after 4 s. No `/tenor` command. |
| GreetStickerPicker | ported | `greet-sticker-picker`. `discord.onRequest` on `POST /channels/:id/greet` swaps `sticker_ids` for the sticker chosen in settings (Wumpus, Nelly, Clyde, Choco, Phibi, two Doggos, from the standard packs; Discord's exact greet list is unverified) or a custom id. Vencord's right-click menu, "normal message" mode and multi-greet are left out: one sticker per greet. |
| HideAttachments (HideMedia) | needs: ui-patch:hide-message-media | Per-message hover toggle that hides attachments/embeds. The toggle fits `addMessageAction`; hiding already-rendered media in place has no primitive. |
| IgnoreActivities | needs: native-patch:outgoing-presence | Filters games/activities out of your own presence. Detection and presence send are in the client (gateway op 3, not HTTP). |
| iLoveSpam | ported | `i-love-spam`. Clears the SPAMMER bit (1<<20) from `public_flags`/`flags` of every user object in message and member gateway payloads (`before`) and in message history and search replies (`onResponse`). Phoenix does hide likely spammers (`HIDDEN_SPAM_MESSAGE_COUNT` in Discord.exe). Users cached earlier or only seen in READY keep the flag until they arrive again. |
| ImageFilename | needs: ui-patch:image-tooltip | Hover tooltip with the image file name/URL. |
| ImageLink | needs: native-patch:hide-embed-link | Keeps the link text visible when a message is only an image link. Check Phoenix hides it at all. |
| ImageZoom | needs: media-viewer-hook | Lens/scroll zoom in the image viewer. |
| ImplicitRelationships | needs: ui-patch:friends-section | "Implicit" friends tab from user affinities (type 5 relationships). Data is reachable via `discord.get`; the list section is not. |
| IrcColors | needs: native-patch:username-color | Per-user hashed name colors in chat and member list. Header decorations are icons only. |
| JumpToTop | needs: chat-header-button, navigate | Header button that jumps to the channel's first message. |
| KeepCurrentChannel | needs: navigate | Restores the last channel on launch/account switch. Saving works via gateway hooks + storage; jumping does not. Check whether Phoenix already restores. |
| LoadingQuotes | needs: native-patch:loading-text | Replaces the loading-screen quotes. |
| MemberCount | needs: ui-patch:member-list-header | Online/total/voice counts in member list and server tooltip. Counts are derivable from gateway member-list events; nowhere to draw them. |
| MentionAvatars | needs: ui-patch:mention-render | Avatars/role icons inside mention pills. |
| MessageClickActions | needs: message-click-hook | Double-click to edit/reply, Backspace+click to delete. Also needs reply/edit actions callable from plugins. |
| MessageLatency | upstream | `message-latency` |
| MessageLinkEmbeds | ported | `message-link-embeds`. An async `addMessageAccessory` finds up to 5 message links, reads each linked message from the `messages` cache or fetches it (`GET /channels/:c/messages?around=`, one at a time, misses remembered), and draws muted text: author, channel and server, time, the first lines (a setting) and counts of attachments and embeds. Blacklist/whitelist of server, channel and poster IDs; a clear-cache button. Text only: no rich or AutoMod embed, images, or permission pre-check. |
| MessageLogger | upstream | `message-logger` |
| MoreQuickReactions | needs: native-patch:quick-reaction-count | Raises the 3-reaction limit in the message hover bar. |
| MusicRichPresence | needs: rich-presence-api | Last.fm/ListenBrainz now-playing as activity via `LOCAL_ACTIVITY_UPDATE`. Polling works through `phoenix.fetch`; setting your own activity does not. |
| MutedServersActivityBadge | needs: native-patch:guild-activity-badge | Shows the voice/activity badge on muted servers. |
| MutualGroupDMs | needs: profile-section | Mutual group DMs in profiles. Data is in the `channels` cache (type 3 recipients) via `stores.sql`. |
| NewGuildSettings | ported | `new-guild-settings`. `PATCH /users/@me/guilds/:id/settings` with Vencord's options after Phoenix's own joins: `onResponse` on `POST /invites/:code` (guild invites; `new_member`, or the `guilds` cache's `joined_at_ms` when it is missing), on non-lurker `PUT /guilds/:id/members/@me`, and GUILD_JOIN_REQUEST_UPDATE approvals. A GUILD_CREATE alone never counts. At most once an hour per server. "Apply NewGuildSettings" in the guild menu, confirmed with `choose`. Lost: "Show all channels". Untested: owner-only, it changes real settings. |
| NoBlockedMessages | ported | `no-blocked-messages`. Gateway `before` drops MESSAGE_CREATE/UPDATE from blocked users (blocks from the `relationships` cache, ignores from `GET /users/@me/relationships` and READY). History filtering through `onResponse` is opt-in, since a short page may stop Phoenix loading older messages. Phoenix still shows its own collapsed bar for blocked messages already in history. Upstream Sunbird added its own `no-blocked-messages` (d75d722), so the site offers it as an update over this port. |
| NoDevtoolsWarning | n/a | Electron DevTools "HOLD UP" banner. |
| NoF1 | needs: native-patch:keybinds | Removes the F1 help keybind. Check whether Desktop Phoenix binds F1 at all; n/a if not. |
| NoMaskedUrlPaste | needs: native-patch:composer-paste | Pasting a link over selected text makes a masked link; this turns that off. Check Phoenix does it. |
| NoMiddleClickPaste | n/a | Linux-only DOM mouseup fix; Desktop Phoenix runs on Windows. |
| NoMosaic | needs: native-patch:attachment-layout | Turns the image/video mosaic grid into full-size stacked attachments and inline video. All client layout, nothing in the payload to rewrite. |
| NoOnboardingDelay | n/a | Patches a 3 s `3e3` timer in the web onboarding cover. Recheck whether Phoenix's onboarding has the same delay. |
| NoPendingCount | needs: native-patch:pending-badge-count | Zeroes the friend-request, message-request and Nitro-offer badge counts without changing the lists. Stripping relationships from payloads would empty the Pending tab too, and READY may not pass the hooks. |
| NoProfileThemes | upstream | `no-profile-themes` |
| NoReplyMention | upstream | `no-reply-mention` (`discord.onRequest`) |
| NoServerEmojis | plugin | Filters server emojis out of the `:` autocomplete. The fork's `onEmojiAutocomplete` gives each candidate `id` and `guildId` and the open channel's `guildId`, enough for Vencord's onlyUnicode / currentServer / all. |
| NoSystemBadge (desktop) | needs: native-patch:taskbar-badge | Stops the taskbar overlay and tray unread badge. Phoenix draws those itself, and `runtime-desktop` already owns a tray. |
| NotificationVolume | needs: native-patch:notification-sound-volume | Scales in-app sound volume separately from the output volume. Voice/audio engine internals. |
| NoTypingAnimation | n/a | Freezes the CSS/React typing-dots cycle to save CPU. Phoenix's native renderer has its own animation. Recheck its cost before porting. |
| NoUnblockToJump | needs: native-patch:blocked-jump-gate | Skips the "unblock to jump" dialog when you jump to a blocked user's message. |
| oneko | n/a | Evals a DOM script that draws a cat chasing the cursor. Would need an overlay-sprite primitive, which is not worth it for a toy. |
| OnePingPerDM | ported | `one-ping-per-dm`. Gateway `before` on DM/GDM `messageCreate` sets SUPPRESS_NOTIFICATIONS (1<<12) while the DM is already unread, from `read_states` at load and in memory after, cleared by acks and your own messages. Whether Phoenix honors the flag on incoming messages is unverified, and the flag stays in its cache. |
| OpenInApp | needs: link-open-hook, open-external | Rewrites Spotify/Steam/Epic/Tidal/Apple Music links (and connected-account clicks) to app protocols. Needs a link-click intercept plus an `openExternal` that the plugin API lacks. |
| OverrideForumDefaults | needs: native-patch:forum-defaults | Skipped after a close read. Phoenix has the list/gallery layouts and both sort orders (strings in `Discord.exe`), but a gateway rewrite is not a stand-in: Phoenix serves channels from its `channels` cache, so only channels re-sent in READY/GUILD_CREATE/CHANNEL_UPDATE would change; the rewritten defaults persist in that cache after the plugin is off; and a moderator saving the forum's settings in Phoenix could send the fake default to Discord. Vencord changes only the client's fallback. |
| PauseInvitesForever | ported | `pause-invites-forever`. "Pause Invites Forever" in the guild context menu, visible where the cache (owner, roles, `meta` `my_members`) gives you owner, Administrator or Manage Server (Vencord checks Manage Roles) and INVITES_DISABLED is off. Confirmed with `choose`, then a fresh `GET /guilds/:id` and `PATCH /guilds/:id` with features + INVITES_DISABLED. The link in Discord's invite sheet would need ui-patch:invite-pause-sheet. Untested: owner-only, on a throwaway server. |
| PermissionFreeWill | needs: native-patch:permission-lockout-checks | Skips client-side lockout and onboarding-threshold checks in the channel permission editor. Check first whether Phoenix even has those checks. |
| PermissionsViewer | done | `permissions-viewer`. "View Permissions" in the user (in a server), channel and guild menus opens an `openPage`: a member's server permissions with the roles granting each, a channel's overwrites plus your own permissions there, and every role's permissions. Computed from the cached roles, members and `channel_overwrites` (a member not cached is fetched with GET). Not modelled: timeouts, implicit denials after a missing View Channel or Send Messages, thread inheritance. The profile role-list button needs user-popout-element. |
| petpet | needs: slash-commands, image-codec, message-upload | `/petpet` renders a headpat GIF from an image, URL or avatar. Needs commands (a desktop no-op), image decode and GIF encode in QuickJS (Vencord uses canvas), and an attachment upload. |
| PictureInPicture | needs: media-viewer-hook, pip-window | Adds a PiP button next to Download on video attachments. Phoenix has no browser `<video>`, so this needs a native floating player. |
| PinDMs | needs: context-menu-item, ui-patch:dm-list-sections | Pinned, colored, collapsible DM categories at the top of the DM list. Close to `big`. |
| PlainFolderIcon | needs: ui-patch:guild-folder-icon | Shows a plain folder icon instead of the 2x2 mini guild icons. Pure appearance. |
| PlatformIndicators | upstream | `platform-indicators`. Primitives in use: member-decoration and message-header-decoration icons (both working). Vencord also patches avatar status masks, which would be ui-patch:avatar-status. |
| PreviewMessage | needs: composer-button, composer-text-hook | Composer button that shows the draft (and attachments) as a local message. `messages.addLocal` covers the display. The button and reading the draft are missing. |
| QuickMention | needs: composer-text-hook | Message-toolbar button that inserts `<@id>` into the composer. `addMessageAction` works as the trigger (or message-popover-button for Vencord's placement). It needs text insertion. |
| QuickReply | needs: keybind-hook, native-patch:start-reply-edit | Ctrl+Up/Down to reply and Ctrl+Shift+Up/Down to edit the neighboring messages. Needs global keybinds and a way to start a reply or edit on a message. |
| ReactErrorDecoder | n/a | Decodes minified React errors. There is no React in Phoenix. |
| ReadAllNotificationsButton | done (v1) | `read-all`, a button on its settings page. Vencord's placement under Home needs server-rail-button. |
| RelationshipNotifier | ported | `relationship-notifier`. Gateway `after` on RELATIONSHIP_REMOVE, GUILD_DELETE (skipping `unavailable`) and CHANNEL_DELETE (type 3) → `ui.notify`; your own DELETE/PUT requests mark self-removals. Offline removals diff READY against a per-account snapshot in `storage`. Lost: the top-of-screen notice option, avatars and click-to-open-profile (desktop `notify` takes title and body only). |
| ReplaceGoogleSearch | needs: context-menu-item, open-external | Swaps "Search with Google" in the text-selection menu for other engines. Check whether Phoenix's selection menu has the item at all. |
| ReplyTimestamp | needs: ui-patch:reply-preview | Timestamp on the replied-message preview above a reply. Content accessories land under the content, not in the reply bar, and header text is not drawn on desktop. |
| RevealAllSpoilers | needs: ui-patch:spoiler-reveal | Ctrl-click reveals every spoiler in a message, Ctrl+Shift-click every spoiler in the chat. Needs a spoiler click hook with modifiers. |
| ReverseImageSearch | needs: open-external | Image context menu → Google/Yandex/SauceNAO/etc. `addMessageAction` (visible when the message has an image attachment) + `choose` engine works now; it can only `copy` the search URL until there's an open-external. Vencord's exact spot is context-menu-item. |
| ReviewDB | big | Upstream `reviewdb` is a profile tab, a no-op on desktop: needs profile-section/addProfileTab on desktop, plus user-popout-element and context-menu-item for full parity |
| RoleColorEverywhere | needs: ui-patch:role-colors | Top-role color on mentions (and in the composer), member-list role headers, voice users, reactors, poll voters, and optionally message text. Many separate Phoenix views. Close to `big`. |
| SecretRingToneEnabler | needs: native-patch:ringtone-choice | Forces the 1/1000 secret ringtone (or Snow Halation only). Phoenix picks sounds natively. |
| SendTimestamps | ported | `send-timestamps`. The `` `HH:MM` `` → `<t:…:t>` rewrite through `messages.onSend`. The date-picker composer button needs composer-button. |
| ServerInfo | ported | `server-info`. "Server Info" in the guild context menu opens an `openPage`: owner, created and joined dates, members (live `GET /guilds/:id?with_counts=true`, else the cache), vanity, locale, verification, boosts, channels by type, roles, emojis, stickers, features, and copy buttons for the icon, banner and id. Friends, blocked and ignored users are only those cached as members; Vencord asks the gateway for the rest. No avatars or tabs. |
| ServerListIndicators | needs: server-rail-button | Online-friend / server count above the server list. Counts come from presence gateway hooks and `stores.sql`. |
| ShikiCodeblocks (desktop) | needs: ui-patch:codeblock-render | Replaces code block rendering with VS Code-style Shiki highlighting. Shiki's WASM and DOM rendering won't port. Check whether Phoenix already highlights code blocks. |
| ShowAllMessageButtons | needs: native-patch:message-toolbar-expanded | Always shows the shift-expanded message hover toolbar. |
| ShowConnections | needs: profile-section | Connected-account icons in user popouts; data is `connected_accounts` from `GET /users/:id/profile`, only the placement is missing |
| ShowHiddenChannels | ported | `hidden-channels`, a page of hidden channels from the server context menu (see phase 1). The ~25 patches (fake-permission channel list, locked-channel screen, voice/stage views, unread store) stay unported |
| ShowHiddenThings | needs: native-patch:permission-checks | Three permission checks forced true (timeout icon in chat, invites-paused tooltip, mod view menu item). Phoenix has the same gates (see phase 1) |
| ShowMeYourName | done (v2) | Header decoration text, no payload rewriting |
| ShowTimeoutDuration | ported | `show-timeout-duration`. Red header decoration text ("12m 5s timeout remaining") after the author, from `communication_disabled_until` in the `members` cache and member gateway events. The header has no guild, so the server is the one open per Phoenix's `meta.selected` (none in DMs, any running timeout when unknown). No timers in QuickJS: the countdown moves on gateway events and header draws, at most once a second. Shown to everyone, not only moderators; no tooltip mode. Upstream Sunbird added its own `show-timeout-duration` (a4b5445). |
| SilentMessageToggle | ported | `silent-message-toggle`. A composer button toggles SUPPRESS_NOTIFICATIONS (1<<12) on the next message POST through `discord.onRequest`, instead of Vencord's `@silent ` prefix. Keeps "auto-disable after send" and "persist across channels"; without the latter the toggle belongs to the channel it was turned on in. Label-only on desktop (tint marks on). A multipart POST (files in the same request) goes out unflagged. |
| SilentTyping | upstream | `silent-typing`. No primitive needed (drops POST `/typing` via `onRequest`) |
| SortFriendRequests | needs: ui-patch:friends-list | Sort pending requests by `since` and show the date; `since` is in the relationships payload |
| SpotifyControls | big | Full Spotify player widget above the account panel, plus Spotify Web API controls |
| SpotifyCrack | needs: native-patch:spotify | Spoof `product=premium` on Spotify's `/v1/me` and skip voice auto-pause; those requests go to api.spotify.com, not through `discord.onResponse` |
| SpotifyShareCommands | needs: slash-commands | /track /album /artist; current track readable from own presence (SPOTIFY activity) via gateway hooks |
| StartupTimings | n/a | Vencord/webpack startup perf page |
| StickerPaste | needs: emoji-picker-hook | Sticker pick inserts into composer instead of sending; needs a sticker-picker press hook (same family as `onEmojiPick`) |
| StreamerModeOnStream | needs: settings-toggle-native | Own go-live detectable from `VOICE_STATE_UPDATE.self_stream`; flipping Phoenix's streamer mode needs a native toggle |
| SuperReactionTweaks | needs: native-patch:super-reactions | Burst-effect concurrent-play limit and reaction-picker default to super |
| TextReplace | upstream | `text-replace`. No primitive needed (rewrites outgoing message via `onRequest`); composer-text-hook would allow live replace |
| ThemeAttributes | n/a | Adds data-attributes/CSS vars for themes; no DOM in Phoenix |
| Translate | upstream | `translate` (message action) |
| TypingIndicator | needs: ui-patch:channel-list | Typing dots/avatars on channel list rows; data from `TYPING_START` gateway hook is easy |
| TypingTweaks | needs: ui-patch:typing-indicator | Avatars and role colours inside Phoenix's own typing bar |
| Unindent | ported | `unindent`. `messages.onSend` and the edit PATCH for what you send; gateway `before` on MESSAGE_CREATE/UPDATE and an `onResponse` on message history for what you read (one switch). |
| UnlockedAvatarZoom | needs: native-patch:avatar-crop-zoom | Raise the avatar crop slider max |
| UnsuppressEmbeds | ported | `unsuppress-embeds`. "Unsuppress embeds" and "Suppress embeds" message actions PATCH the message `flags`. No embed-permission pre-check: Discord answers 403 and a toast shows it. |
| UserMessagesPronouns | ported | `user-messages-pronouns`. Muted "• pronouns" header decoration text after the author. Read from storage, then Phoenix's cached profiles (`meta` `domain.profiles`), then Phoenix's own `/users/:id/profile` replies (`onResponse`), then a slow queue of the plugin's own GETs (one at a time, 3 s apart, 60 an hour, pause on 429; a setting turns it off). Kept a day in storage, empty answers too. Global pronouns only: the header has no guild, so server pronouns are not used. No tooltip; bots and system users are skipped. |
| UserVoiceShow | ported | `user-voice-show`. Vencord's speaker, muted and deafened icons as member and header decorations (each a setting). Phoenix caches no voice states, so they are tracked in memory from READY, GUILD_CREATE/INITIAL_GUILD, VOICE_STATE_UPDATE and CALL_CREATE/DELETE; after a plugin reload only later changes show. Lost: the profile placement (profile-section), the channel tooltip, click to open/join (voice-api, navigate), and the locked icon and hiding for channels you cannot see. |
| USRBG | needs: native-patch:banner-url | Third-party banner URLs into profiles and voice tiles; Phoenix builds banner URLs from hashes, so payload rewrite cannot point elsewhere |
| ValidReply | ported | `valid-reply` (see phase 1) |
| ValidUser | ported | `valid-user` (see phase 1) |
| VcDoubleClick | needs: native-patch:voice-channel-click | Join voice on double click instead of single |
| VcNarrator | needs: tts-api | Speak join/leave/move from `VOICE_STATE_UPDATE` (gateway hooks work); needs speech synthesis |
| VencordToolbox | n/a | Vencord quick-actions titlebar button (plumbing); would be chat-header-button if wanted |
| ViewIcons | ported (lite) | `view-icons-lite`. "Copy Avatar URL" in the user menu (avatar, server avatar and banner, decoration, picked with `choose`) and "Copy Icon URL" in the guild menu (icon, banner, splash), at a set size (4096 by default) and format. Needs media-viewer-hook to open them like Vencord; user banners (profile fetch), group DM icons and clickable profile avatars are left out. |
| ViewRaw | upstream | `view-raw` (message action + openPage). Non-message targets need context-menu-item |
| VoiceDownload | ported | `voice-download`. "Copy Voice Message Link" in the message menu of voice messages (flag 1<<13), re-signing an expired link through `/attachments/refresh-urls` first. Lost: the button on the player (ui-patch:voice-message-player) and opening the file in the browser (open-external). |
| VoiceMessages | needs: audio-recording, composer-button | Record and send voice messages; upload + POST with waveform is doable via `discord.request` |
| VolumeBooster | needs: discord_media.exe patch | The voice engine clamps user volume to 200% in `discord_media.exe`, where Sunbird does not run. See phase 1. |
| WebContextMenus | n/a | Web-only context menus |
| WebKeybinds | n/a | Web-only keybinds |
| WebPWA | n/a | Browser PWA |
| WebScreenShare | n/a | Browser screenshare options |
| WebScreenShareFixes | n/a | Chromium WebRTC bitrate/codec SDP fixes |
| WhoReacted | needs: ui-patch:reactions | Reactor avatars beside reactions; data from `GET .../reactions/:emoji` |
| XSOverlay | needs: local-socket | Forward notifications from MESSAGE_CREATE/CALL_UPDATE (gateway hooks work) to XSOverlay over a localhost WebSocket/UDP |
