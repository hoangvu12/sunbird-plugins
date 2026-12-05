// Primitives the hoangvu12/sunbird `integration` fork adds and upstream Sunbird lacks. Each is
// optional, so a plugin using one loads on upstream and does without it.

declare namespace Phoenix {
  interface Api {
    /// Behaviour patches with no UI, on Desktop Phoenix only. A handle is missing when its patch
    /// did not install on this build.
    readonly tweaks?: Tweaks;
  }

  interface Tweak<O = {}> {
    /// Turns the patch on and returns its remover. It stays on while any plugin holds an enable,
    /// and goes off with the plugin.
    enable(options?: O): () => void;
  }

  interface Tweaks {
    /// Relative times ("3 hours ago", "in 2 days", `<t:..:R>`) round down instead of to the
    /// nearest unit, so 1 hour 50 minutes reads "an hour ago".
    readonly dontRoundTimestamps?: Tweak;
    /// Skips the "Leaving Discord" warning on websites (`links`) and the "Potential Dangerous
    /// Download" warning (`files`). A missing option counts as `true`; enables merge, so a half is
    /// on while any enable asks for it. Links that open an app and known abusive domains still
    /// warn.
    readonly alwaysTrust?: Tweak<{ links?: boolean; files?: boolean }>;
  }

  interface Messages {
    /// Desktop only, and only where its hooks decoded on this build. Runs when an emoji
    /// autocomplete in the message box (`:` and the others built on Phoenix's emoji search) has
    /// matched, with the query after the sentinel and every match, best ranked first, before
    /// Phoenix cuts the list to the rows it shows. Return the candidates to show, in order (the
    /// same objects, reordered or filtered; any left out are hidden), or nothing to keep the list.
    /// Runs on Phoenix's UI thread on every keystroke, so keep it quick and synchronous.
    onEmojiAutocomplete?(
      handler: (
        query: string,
        candidates: EmojiCandidate[],
        ctx: EmojiAutocompleteContext
      ) => EmojiCandidate[] | void
    ): Remover;
  }

  /// One emoji an autocomplete matched. Custom emojis have `id`, `animated` and `guildId`;
  /// Unicode ones only `name`.
  interface EmojiCandidate {
    readonly name: string;
    readonly id?: string;
    readonly animated?: boolean;
    /// The server the emoji belongs to, null for one of no server (an app's).
    readonly guildId?: string | null;
    /// In the user's favorites, as Phoenix last cached them.
    readonly favorite: boolean;
  }

  interface EmojiAutocompleteContext {
    channelId: string;
    /// The open channel's server, null in DMs or when unknown.
    guildId: string | null;
  }

  /// What each native context menu was opened on. Ids are snowflake strings.
  interface MenuContexts {
    message: MessageContext;
    /// A user anywhere: chat, member list, DMs, voice. `guildId` is the server it was opened in.
    user: { userId: string; guildId: string | null };
    /// A server icon in the server list.
    guild: { guildId: string };
    /// A channel or category in the channel list.
    channel: { channelId: string };
    /// A role pill on a profile.
    role: { roleId: string };
  }

  /// One handle per native context menu hooked on this build.
  type Menus = { readonly [M in keyof MenuContexts]?: Sig<MenuContexts[M]> };

  interface Ui {
    /// The native context menus `addContextMenuItem` can join on this build, read from the
    /// running binary. Desktop only, and any menu can be missing from a given build.
    menus?: Menus;
    /// An item at the end of a native right-click menu, after a separator. `visible` runs each
    /// time the menu is built and must answer synchronously, since a promise counts as `true`.
    /// The menu closes on press. Desktop only; `menus.message` takes the same items as
    /// `addMessageAction`.
    addContextMenuItem?<C>(options: {
      menu: Sig<C>;
      label: string;
      icon?: Icon;
      danger?: boolean;
      priority?: number;
      visible?(ctx: C): boolean;
      onPress(ctx: C): void;
    }): Remover;
  }
}
