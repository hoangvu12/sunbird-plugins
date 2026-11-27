// @description Puts your favorite emojis first in the `:` emoji autocomplete, a port of Vencord's FavoriteEmojiFirst
// @version 1.0.0
// @author ported from Vencord (Aria, Ven)

import { expose } from "../../../lib/expose";

// Phoenix's autocomplete keeps its own best matches first and cuts the list to what it shows.
// The hook runs on the whole ranked list before that cut, as Vencord lifts `maxCount`, so a
// favorite that ranked below the cut still shows. `favorite` comes from Phoenix's cached
// settings proto.

/// `candidates` with the favorites moved ahead, each group in Phoenix's order.
function favoritesFirst<T extends { favorite: boolean }>(candidates: T[]): T[] {
  const favorites = candidates.filter((candidate) => candidate.favorite);
  if (favorites.length === 0) return candidates;
  return [...favorites, ...candidates.filter((candidate) => !candidate.favorite)];
}

expose("favorite-emoji-first", { favoritesFirst });

if (phoenix.messages.onEmojiAutocomplete) {
  phoenix.messages.onEmojiAutocomplete((_query, candidates) => favoritesFirst(candidates));
} else {
  phoenix.log.warn("this runtime has no emoji autocomplete hook, the order stays Phoenix's");
}
