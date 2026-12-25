export const THEME = {
  bg: '#FFF8E7',
  bgAlt: '#F3F7FF',
  card: '#FFFFFF',
  ink: '#1E2A3A',
  inkSoft: '#5A6B82',
  inkMuted: '#8B9BB0',
  border: '#1E2A3A',
  borderSoft: '#E2E8F0',
  arenaBg: '#F1F6FA',
  grass: '#8BE08B',
  grassDark: '#69C469',
  water: '#4CC9F0',
  gold: '#FFD166',
  goldDark: '#E6A800',
  danger: '#FF5D73',
  success: '#2AC97A',
  white: '#FFFFFF',
  shadow: '#1E2A3A',
};

export interface PlayerPalette {
  id: number;
  name: string;
  short: string;
  main: string;
  dark: string;
  light: string;
  text: string;
}

export const PLAYERS: PlayerPalette[] = [
  {
    id: 0,
    name: 'Red',
    short: 'P1',
    main: '#FF5A5F',
    dark: '#C9363B',
    light: '#FFE3E4',
    text: '#FFFFFF',
  },
  {
    id: 1,
    name: 'Blue',
    short: 'P2',
    main: '#2E86FF',
    dark: '#195FC2',
    light: '#DCEBFF',
    text: '#FFFFFF',
  },
  {
    id: 2,
    name: 'Green',
    short: 'P3',
    main: '#22C55E',
    dark: '#158C41',
    light: '#D9FBE5',
    text: '#FFFFFF',
  },
  {
    id: 3,
    name: 'Purple',
    short: 'P4',
    main: '#A855F7',
    dark: '#7E22CE',
    light: '#F3E8FF',
    text: '#FFFFFF',
  },
];
