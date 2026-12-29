// Rounded pictograms share one ink color, with no personal attributes.
function head(x, y, r) {
  return `<circle cx="${x}" cy="${y}" r="${r}"/>`;
}
function line(d, width = 3.4) {
  return `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
}
const standing = head(20, 7, 4.2) + line('M20 16V23', 9) + line('M18 23L16 36M22 23L24 36', 4);
const chair = line('M6 17L8 28H23M10 28V36M21 28V36', 2.4);
const seated = chair + head(15, 8, 4.4) + line('M15 16V24H27L30 35', 5);
const portrait = head(20, 14, 7) + '<path d="M6 46V37a14 14 0 0 1 28 0v9"/>';
const phone = '<rect x="29" y="6" width="7" height="11" rx="1.7"/><circle cx="31" cy="8" r=".9" fill="white"/>';

export const poses = [
  standing + line('M18 14L13 16L11 24M22 14L27 16L29 24'),
  standing + line('M18 14L10 18L15 23M22 14L30 18L25 23'),
  standing + line('M18 14L12 16L10 23M22 14L30 19L34 10'),
  seated + line('M15 16L21 21H27'),
  seated + line('M15 16L22 21L28 16') + '<path d="M24 11L30 13L36 10V18L30 21L24 19Z"/>',
  chair + head(20, 9, 4.5) + line('M18 17L14 24H26L32 34M19 17L25 21L29 21', 4.6),
  head(13, 13, 6.5) + line('M13 28V42', 17) + line('M16 24L26 26L32 16', 4.6) + phone,
  head(13, 12, 6.2) + line('M15 27L19 42', 17) + line('M19 24L32 17', 4.6) + phone,
  head(22, 7, 4.3) + line('M21 16L18 23', 8) + line('M18 23L10 35M18 23L26 27L31 35M20 14L13 16L8 22M22 14L27 20L33 16', 3.8),
  head(20, 8, 4.3) + line('M20 17V23', 8) + line('M18 23L10 35M22 23L30 35M18 15L10 12L6 5M22 15L30 12L34 5'),
  portrait,
  `<g transform="rotate(14 20 36)">${portrait}</g>`,
];

export function figure(pick) {
  const pose = pick(poses);
  const transform = pick(['', 'translate(40 0) scale(-1 1)']);
  return `<g transform="${transform}" color="#34495e" fill="currentColor">${pose}</g>`;
}
