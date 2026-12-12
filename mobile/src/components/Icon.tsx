import {
  Activity,
  Ambulance,
  Baby,
  Ban,
  BookOpen,
  Brain,
  Bug,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleHelp,
  CircleX,
  Droplet,
  Dumbbell,
  Flame,
  GraduationCap,
  Handshake,
  Heart,
  HeartHandshake,
  HeartPulse,
  Hospital,
  House,
  IdCard,
  Lock,
  Mail,
  MapPin,
  Medal,
  Navigation,
  Phone,
  Plus,
  ScanLine,
  Settings,
  ShieldCheck,
  Siren,
  Smile,
  Square,
  Star,
  Stethoscope,
  TriangleAlert,
  Users,
  WifiOff,
  Wind,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react-native';
import { Platform } from 'react-native';
import { useTheme } from '../theme';

/** Every icon the app uses, by meaning. Add new ones here so screens never import icons directly. */
const ICONS = {
  activity: Activity,
  aed: Zap,
  alert: TriangleAlert,
  ambulance: Ambulance,
  baby: Baby,
  ban: Ban,
  book: BookOpen,
  brain: Brain,
  bug: Bug,
  burn: Flame,
  check: Check,
  checkCircle: CircleCheck,
  chevronLeft: ChevronLeft,
  chevronRight: ChevronRight,
  dot: Circle,
  droplet: Droplet,
  dumbbell: Dumbbell,
  family: Users,
  graduation: GraduationCap,
  handshake: Handshake,
  heart: Heart,
  heartPulse: HeartPulse,
  help: CircleHelp,
  home: House,
  hospital: Hospital,
  idCard: IdCard,
  lock: Lock,
  mail: Mail,
  medal: Medal,
  navigation: Navigation,
  phone: Phone,
  pin: MapPin,
  plus: Plus,
  scan: ScanLine,
  settings: Settings,
  shield: ShieldCheck,
  siren: Siren,
  smile: Smile,
  square: Square,
  star: Star,
  stethoscope: Stethoscope,
  support: HeartHandshake,
  wifiOff: WifiOff,
  wind: Wind,
  wrench: Wrench,
  x: X,
  xCircle: CircleX,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  size = 20,
  color,
  strokeWidth = 2.2,
  fill,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
  /** Solid fill, e.g. a filled heart on the SOS button. */
  fill?: string;
}) {
  const { c, fs } = useTheme();
  const Cmp = ICONS[name];
  return (
    <Cmp
      size={fs(size)}
      color={color ?? c.ink}
      strokeWidth={strokeWidth}
      fill={fill ?? 'none'}
      {...(Platform.OS === 'web' ? {} : { accessible: false, importantForAccessibility: 'no' as const })}
    />
  );
}
