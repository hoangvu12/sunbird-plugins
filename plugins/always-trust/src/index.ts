// @description Skips the "Leaving Discord" link warning and the dangerous download warning, a port of Vencord's AlwaysTrust
// @version 1.0.0
// @author ported from Vencord (zt, Trwy)

// Vencord patches MaskedLinkStore.isTrustedDomain to return true and nulls the suspicious download
// check. Desktop Phoenix runs the same two checks in Rust when a link is clicked, and the fork's
// `phoenix.tweaks.alwaysTrust` answers them: websites open without "Leaving Discord", downloads
// without "Potential Dangerous Download". Links that open an app and known abusive domains still
// warn. The tweak turns off again when this plugin unloads.

const tweak = phoenix.tweaks?.alwaysTrust;
const trust = { links: true, files: true };
let remove: (() => void) | undefined;

function apply() {
  remove?.();
  remove = trust.links || trust.files ? tweak?.enable({ ...trust }) : undefined;
}

const settings = phoenix.settings.define({
  domain: {
    type: "switch",
    title: "Trust every website",
    description: "Opens links without the \"Leaving Discord\" warning",
    default: true,
    onChange(value: boolean) {
      trust.links = value;
      apply();
    },
  },
  file: {
    type: "switch",
    title: "Trust every download",
    description: "Opens downloads without the \"Potential Dangerous Download\" warning",
    default: true,
    onChange(value: boolean) {
      trust.files = value;
      apply();
    },
  },
});
trust.links = settings.domain;
trust.files = settings.file;

if (tweak) {
  apply();
} else {
  phoenix.log.warn("this Discord build has no link trust patch, link and download warnings stay on");
}
