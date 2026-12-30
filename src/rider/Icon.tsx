// Icons for the rider booking screen, from a small cut of Material Community Icons (Apache 2.0) so they
// show at once on slow connections. Add an icon in scripts/build-rider-icons.py.
import createIconSet from '@expo/vector-icons/createIconSet';
import glyphs from './riderIcons.json';

export type IconName = keyof typeof glyphs;
const Set = createIconSet(glyphs, 'rider-icons', require('../../assets/fonts/RiderIcons.ttf'));

export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color: string }) {
  return <Set name={name} size={size} color={color} aria-hidden accessibilityElementsHidden importantForAccessibility="no" />;
}
