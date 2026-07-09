// Playable characters (cosmetic — same stats, pure style).
export const CHARACTERS = [
  { id: 'blaze',  name: 'Blaze',  species: 'fox',     color: 0xff7a29, accent: 0xffd166, car: 0xd94f04 },
  { id: 'chill',  name: 'Chill',  species: 'penguin', color: 0x3d5a80, accent: 0x98c1d9, car: 0x1b6ca8 },
  { id: 'volt',   name: 'Volt',   species: 'robot',   color: 0x9aa5b1, accent: 0x2de1c2, car: 0x3a4b5c },
  { id: 'luna',   name: 'Luna',   species: 'cat',     color: 0x7b5ea7, accent: 0xf1c0e8, car: 0x5636a0 },
  { id: 'mango',  name: 'Mango',  species: 'gecko',   color: 0x62c370, accent: 0xf9f871, car: 0x2e933c },
  { id: 'rex',    name: 'Rex',    species: 'dino',    color: 0xd7263d, accent: 0xf4b942, car: 0x9e1946 },
];

export function characterById(id) {
  return CHARACTERS.find((c) => c.id === id) || CHARACTERS[0];
}
