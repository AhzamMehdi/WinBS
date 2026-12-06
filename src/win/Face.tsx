// A VORP face: the friendly beam avatar used across VORP, seeded so the same name always
// gets the same face. Colours are VORP's curated pairs.

import BoringAvatar from "boring-avatars";

const PAIRS = [
  ["#E81E36", "#FF9F1C"],
  ["#C8E5D2", "#88C2A6"],
  ["#1FE5FF", "#6BE57F"],
  ["#C3324F", "#FCDFB1"],
  ["#FF6663", "#D2FA70"],
  ["#0682AD", "#06AFB5"],
];

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function Face({ seed, size = 64, bob = true }: { seed: string; size?: number; bob?: boolean }) {
  const [bg, blob] = PAIRS[hash(seed) % PAIRS.length];
  const colors = hash(seed) % 2 === 0 ? [blob, bg] : [bg, blob];
  return (
    <span className={bob ? "vorp-face" : undefined} style={{ width: size, height: size, display: "inline-block", lineHeight: 0 }} aria-hidden>
      <BoringAvatar size={size} name={seed} variant="beam" colors={colors} />
    </span>
  );
}
