// Rider booking screen look (approved in the "Rider booking screen proposal", 30 Dec 2026).
// Same colours as the driver app; the typeface is Schibsted Grotesk (Open Font License).
import { SchibstedGrotesk_400Regular } from '@expo-google-fonts/schibsted-grotesk/400Regular';
import { SchibstedGrotesk_600SemiBold } from '@expo-google-fonts/schibsted-grotesk/600SemiBold';
import { SchibstedGrotesk_700Bold } from '@expo-google-fonts/schibsted-grotesk/700Bold';
import { FontDisplay } from 'expo-font';
import { Platform } from 'react-native';
import { dc } from '../driver/theme';

export const rc = {
  ...dc,
  soft: '#EDEEE7', // round -/+ buttons and small option tiles
  hair: '#E6E7DF', // lines between option rows
  field: '#C9CCC2', // input borders
} as const;

// Android picks a font file by family name, so each weight is its own family.
// On the web the text shows at once in the system typeface and switches when the files arrive, so a slow connection
// never holds up booking. In the phone app the files are inside the app.
const swap = (uri: number) => ({ uri, display: FontDisplay.SWAP });
export const FONT_FILES = {
  'Grotesk-400': swap(SchibstedGrotesk_400Regular),
  'Grotesk-600': swap(SchibstedGrotesk_600SemiBold),
  'Grotesk-700': swap(SchibstedGrotesk_700Bold),
};
const family = (name: string) => (Platform.OS === 'web' ? `${name}, system-ui, sans-serif` : name);
export const font = { regular: family('Grotesk-400'), semi: family('Grotesk-600'), bold: family('Grotesk-700') };

/** Screens at least this wide show the panel beside the map; narrower ones use a sheet at the bottom. */
export const WIDE = 768;
export const PANEL = 408;
export const shadow = { boxShadow: '0 8px 28px rgba(25, 41, 35, 0.16)' } as const;
