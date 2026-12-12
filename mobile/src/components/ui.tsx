import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Priority, TriageReason } from '../core/types';
import { useT } from '../i18n';
import { priorityColors, useTheme } from '../theme';
import { Icon, type IconName } from './Icon';
import { useConnection } from './useConnection';
import { effectiveServerUrl } from '../config';
import { useApp } from '../store/app';

export function Screen({
  title,
  children,
  scroll = true,
  showBack = true,
  right,
  bg,
}: {
  title?: string;
  children: ReactNode;
  scroll?: boolean;
  showBack?: boolean;
  right?: ReactNode;
  bg?: string;
}) {
  const { c, fs } = useTheme();
  const { t } = useT();
  const body = scroll ? (
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.scroll, { flex: 1 }]}>{children}</View>
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: bg ?? c.bg }} edges={['top', 'bottom']}>
      {(title || showBack || right) && (
        <View style={styles.header}>
          {showBack ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('back')}
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
              style={styles.backBtn}
              hitSlop={12}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={[{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center' }, styles.shadowSoft]}>
                  <Icon name="chevronLeft" size={20} color={c.brand} strokeWidth={2.6} />
                </View>
              </View>
            </Pressable>
          ) : (
            <View style={styles.backBtn} />
          )}
          <Text style={{ flex: 1, textAlign: 'center', fontSize: fs(17), fontWeight: '800', color: c.ink }} numberOfLines={1} accessibilityRole="header">
            {title}
          </Text>
          <View style={[styles.backBtn, { alignItems: 'flex-end' }]}>{right}</View>
        </View>
      )}
      <ConnectionStrip />
      {body}
    </SafeAreaView>
  );
}

/** Says something only when it matters: offline, (re)connecting, or running the on-phone simulation. */
function ConnectionStrip() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const { offline, status, reason } = useConnection();
  const server = useApp((s) => effectiveServerUrl(s.settings));
  if (offline) {
    return (
      <View accessibilityRole="alert" style={{ backgroundColor: c.warnSoft, paddingVertical: 8, paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <Icon name="wifiOff" size={15} color={c.warn} />
          <Text style={{ color: c.warn, fontSize: fs(13), fontWeight: '700', textAlign: 'center', flexShrink: 1 }}>{reason === 'server' ? t('connServerDown', { url: server.replace(/^https?:\/\//, '') }) : t('offlineBanner')}</Text>
        </View>
      </View>
    );
  }
  if (status === 'connected') return null;
  const label = status === 'local' ? t('connLocal') : t('connConnecting');
  return (
    <View style={{ alignItems: 'center', paddingTop: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.card, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: c.line }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: status === 'local' ? c.muted : c.warn }} />
        <Text style={{ color: c.muted, fontSize: fs(12), fontWeight: '600' }}>{label}</Text>
      </View>
    </View>
  );
}

/** Step progress for short flows (triage). */
export function Progress({ step, total, label }: { step: number; total: number; label?: string }) {
  const { c, fs } = useTheme();
  return (
    <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: total, now: step }} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {Array.from({ length: total }, (_, i) => (
          <View key={i} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i < step ? c.brand : c.line }} />
        ))}
      </View>
      {label ? <Text style={{ fontSize: fs(12), color: c.muted, fontWeight: '600' }}>{label}</Text> : null}
    </View>
  );
}

type BtnVariant = 'primary' | 'danger' | 'outline' | 'ghost' | 'success';

export function Btn({
  label,
  onPress,
  variant = 'primary',
  disabled,
  big,
  style,
  sub,
  accessibilityLabel,
  color,
  icon,
}: {
  label: string;
  icon?: IconName;
  color?: string; // text colour override, e.g. white on a coloured background
  onPress: () => void;
  variant?: BtnVariant;
  disabled?: boolean;
  big?: boolean;
  style?: ViewStyle;
  sub?: string;
  accessibilityLabel?: string;
}) {
  const { c, fs, borderWidth } = useTheme();
  const bg =
    variant === 'primary' ? c.brand : variant === 'danger' ? c.danger : variant === 'success' ? c.ok : 'transparent';
  const grad = variant === 'primary' ? c.brandGrad : variant === 'danger' ? c.dangerGrad : variant === 'success' ? c.okGrad : null;
  const fg = color ?? (variant === 'outline' || variant === 'ghost' ? c.brand : '#FFFFFF');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.btn,
        {
          backgroundColor: variant === 'outline' ? c.card : bg,
          minHeight: big ? 68 : 56,
          overflow: 'hidden' as const,
          ...(grad && !disabled ? { shadowColor: bg, shadowOpacity: 0.28, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4 } : null),
          borderWidth: variant === 'outline' ? Math.max(borderWidth, 1.5) : 0,
          borderColor: c.brand,
          opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      {grad ? <LinearGradient colors={grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} /> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
        {icon ? <Icon name={icon} size={big ? 22 : 19} color={fg} /> : null}
        <Text style={{ color: fg, fontSize: fs(big ? 20 : 17), fontWeight: '700', textAlign: 'center', flexShrink: 1 }}>{label}</Text>
      </View>
      {sub ? <Text style={{ color: fg, fontSize: fs(13), opacity: 0.9, textAlign: 'center', marginTop: 2 }}>{sub}</Text> : null}
    </Pressable>
  );
}

export function Card({ children, style, tone }: { children: ReactNode; style?: ViewStyle; tone?: 'danger' | 'warn' | 'ok' | 'brand' }) {
  const { c, hc } = useTheme();
  const bg = tone === 'danger' ? c.dangerSoft : tone === 'warn' ? c.warnSoft : tone === 'ok' ? c.okSoft : tone === 'brand' ? c.brandSoft : c.card;
  return (
    <View style={[styles.card, { backgroundColor: bg }, hc ? { borderColor: c.line, borderWidth: 2 } : tone ? null : styles.shadow, style]}>
      {children}
    </View>
  );
}

export function H({
  children,
  size = 20,
  icon,
  iconColor,
  color,
}: {
  children: ReactNode;
  size?: number;
  icon?: IconName;
  iconColor?: string;
  color?: string;
}) {
  const { c, fs } = useTheme();
  const text = <Text style={{ fontSize: fs(size), fontWeight: '800', color: color ?? c.ink, marginBottom: icon ? 0 : 8, flexShrink: 1 }}>{children}</Text>;
  if (!icon) return text;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
      <Icon name={icon} size={size + 2} color={iconColor ?? color ?? c.brand} />
      {text}
    </View>
  );
}

export function P({
  children,
  muted,
  size = 15,
  center,
  icon,
  iconColor,
}: {
  children: ReactNode;
  muted?: boolean;
  size?: number;
  center?: boolean;
  icon?: IconName;
  iconColor?: string;
}) {
  const { c, fs } = useTheme();
  const text = (
    <Text style={{ fontSize: fs(size), color: muted ? c.muted : c.ink, lineHeight: fs(size) * 1.4, textAlign: center ? 'center' : 'left', flexShrink: 1 }}>
      {children}
    </Text>
  );
  if (!icon) return text;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, justifyContent: center ? 'center' : 'flex-start' }}>
      <View style={{ height: fs(size) * 1.4, justifyContent: 'center' }}>
        <Icon name={icon} size={size + 2} color={iconColor ?? (muted ? c.muted : c.brand)} />
      </View>
      {text}
    </View>
  );
}

export function ToggleRow({ label, sub, value, onChange }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void }) {
  const { c, fs } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, minHeight: 56, gap: 12 }}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: fs(16), color: c.ink, fontWeight: '600' }}>{label}</Text>
        {sub ? <Text style={{ fontSize: fs(13), color: c.muted }}>{sub}</Text> : null}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: c.brand, false: c.line }} />
    </Pressable>
  );
}

export function PriorityBadge({ priority, reasons }: { priority: Priority; reasons?: TriageReason[] }) {
  const { c, fs } = useTheme();
  const { t } = useT();
  const pc = priorityColors(c, priority);
  const icon: IconName = priority === 'P1' ? 'alert' : priority === 'P2' ? 'dot' : 'square';
  return (
    <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: pc.bg, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, maxWidth: '100%' }}>
      <Icon name={icon} size={14} color={pc.fg} fill={priority === 'P1' ? undefined : pc.fg} />
      <Text style={{ color: pc.fg, fontWeight: '700', fontSize: fs(14), flexShrink: 1 }}>
        {t(priority)}
        {reasons && reasons.length ? ` · ${reasons.map((r) => t(`reason_${r}`)).join(', ')}` : ''}
      </Text>
    </View>
  );
}

export function Choice({
  label,
  icon,
  iconColor,
  onPress,
  selected,
  tone,
}: {
  label: string;
  icon?: IconName;
  iconColor?: string;
  onPress: () => void;
  selected?: boolean;
  tone?: 'danger';
}) {
  const { c, fs, borderWidth } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        {
          backgroundColor: selected ? c.brandSoft : tone === 'danger' ? c.dangerSoft : c.card,
          borderColor: selected ? c.brand : c.line,
          borderWidth: selected ? 2 : borderWidth,
          ...(selected ? {} : styles.shadowSoft),
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      {icon ? (
        <View style={{ width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: tone === 'danger' ? c.card : c.brandSoft }}>
          <Icon name={icon} size={28} color={iconColor ?? (tone === 'danger' ? c.danger : c.brand)} />
        </View>
      ) : null}
      <Text style={{ fontSize: fs(16), fontWeight: '700', color: c.ink, textAlign: 'center', marginTop: icon ? 6 : 0 }}>{label}</Text>
    </Pressable>
  );
}

export function Grid({ children }: { children: ReactNode }) {
  return <View style={styles.grid}>{children}</View>;
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 12, paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingTop: 6, paddingBottom: 6 },
  backBtn: { width: 90, minHeight: 36, justifyContent: 'center' },
  btn: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 22, padding: 18, gap: 8 },
  choice: { width: '47%', flexGrow: 1, minHeight: 124, borderRadius: 22, padding: 12, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  shadow: { shadowColor: '#0B1324', shadowOpacity: 0.07, shadowRadius: 18, shadowOffset: { width: 0, height: 6 }, elevation: 2 },
  shadowSoft: { shadowColor: '#0F172A', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
});

const native = Platform.OS !== 'web';

/** True when the user asked the system to reduce motion (iOS/Android setting, prefers-reduced-motion on web). */
export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => alive && setReduce(v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

/** Soft expanding rings behind the SOS button: draws the eye without flashing. */
export function PulseRings({ size, color, rings = 2 }: { size: number; color: string; rings?: number }) {
  const anims = useRef(Array.from({ length: rings }, () => new Animated.Value(0))).current;
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    if (reduceMotion) return; // respect the system "reduce motion" setting
    const loops = anims.map((a, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay((i * 2400) / rings),
          Animated.timing(a, { toValue: 1, duration: 2400, easing: Easing.out(Easing.quad), useNativeDriver: native }),
          Animated.timing(a, { toValue: 0, duration: 0, useNativeDriver: native }),
        ]),
      ),
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [anims, rings, reduceMotion]);
  if (reduceMotion) return null;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
      {anims.map((a, i) => (
        <Animated.View
          key={i}
          style={{
            position: 'absolute',
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
            opacity: a.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }),
            transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45] }) }],
          }}
        />
      ))}
    </View>
  );
}

/** Large tappable card with a gradient background (home actions). */
export function GradientCard({
  colors,
  onPress,
  accessibilityLabel,
  children,
  style,
}: {
  colors: [string, string];
  onPress: () => void;
  accessibilityLabel: string;
  children: ReactNode;
  style?: ViewStyle;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [
        { borderRadius: 26, overflow: 'hidden', shadowColor: colors[1], shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 10 }, elevation: 6, transform: [{ scale: pressed ? 0.985 : 1 }] },
        style,
      ]}
    >
      <LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ padding: 20 }}>
        {children}
      </LinearGradient>
    </Pressable>
  );
}

/** Small uppercase label above a group of items. */
export function SectionLabel({ children }: { children: ReactNode }) {
  const { c, fs } = useTheme();
  return (
    <Text style={{ fontSize: fs(12), fontWeight: '800', color: c.muted, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 10, marginLeft: 4 }}>
      {children}
    </Text>
  );
}
