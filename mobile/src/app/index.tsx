import { Redirect, router } from 'expo-router';
import { Image, Linking, Pressable, Text, View } from 'react-native';
import { Icon, type IconName } from '../components/Icon';
import { Card, GradientCard, P, PulseRings, Screen, SectionLabel } from '../components/ui';
import { EMERGENCY_PHONE } from '../core/sms';
import { useT } from '../i18n';
import { useApp, useHydrated } from '../store/app';
import { useTheme } from '../theme';

export default function Home() {
  const { t } = useT();
  const { c, fs, hc } = useTheme();
  const lang = useApp((s) => s.settings.lang);
  const devTools = useApp((s) => s.settings.devTools);
  const setSettings = useApp((s) => s.setSettings);
  const activeCall = useApp((s) => s.activeCall);
  const mission = useApp((s) => s.mission);
  const onboarded = useApp((s) => s.settings.onboarded);
  const hydrated = useHydrated();

  if (!hydrated) return null;
  if (!onboarded) return <Redirect href="/welcome" />;

  return (
    <Screen showBack={false}>
      {/* top bar */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 4 }}>
        <View style={{ width: 46, height: 46, borderRadius: 14, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center', ...softShadow }}>
          <Image source={require('../../assets/splash-icon.png')} style={{ width: 34, height: 34 }} accessibilityIgnoresInvertColors />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: fs(22), fontWeight: '900', color: c.ink, letterSpacing: -0.4 }} accessibilityRole="header">
            {t('appName')}
          </Text>
          <Text style={{ fontSize: fs(12), color: c.muted }} numberOfLines={1}>
            {t('slogan')}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', backgroundColor: c.card, borderRadius: 999, padding: 3, ...softShadow }}>
          {(['tk', 'ru'] as const).map((l) => (
            <Pressable
              key={l}
              accessibilityRole="button"
              accessibilityLabel={l === 'tk' ? 'Türkmen' : 'Русский'}
              accessibilityState={{ selected: lang === l }}
              onPress={() => setSettings({ lang: l })}
              hitSlop={{ top: 8, bottom: 8, left: 2, right: 2 }}
              style={{ paddingHorizontal: 12, paddingVertical: 9, borderRadius: 999, backgroundColor: lang === l ? c.ink : 'transparent' }}
            >
              <Text style={{ color: lang === l ? '#fff' : c.muted, fontWeight: '800', fontSize: fs(12) }}>{l.toUpperCase()}</Text>
            </Pressable>
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('settings')}
          onPress={() => router.push('/settings')}
          hitSlop={10}
          style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center', ...softShadow }}
        >
          <Icon name="settings" size={20} color={c.ink} />
        </Pressable>
      </View>

      {activeCall ? (
        <Banner icon="ambulance" text={t('activeCall')} action={t('openTracking')} tone={c.danger} onPress={() => router.push('/patient/tracking')} />
      ) : null}
      {mission ? <Banner icon="heart" text={t('vActiveMission')} action={t('openTracking')} tone={c.brand} onPress={() => router.push('/volunteer/mission')} /> : null}

      {/* emergency */}
      <GradientCard
        colors={c.dangerGrad}
        accessibilityLabel={`${t('roleNeedHelp')}. ${t('roleNeedHelpSub')}`}
        onPress={() => router.push(activeCall ? '/patient/tracking' : '/patient')}
        style={{ marginTop: 6 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20, minHeight: 132 }}>
          <View style={{ width: 104, height: 104, alignItems: 'center', justifyContent: 'center' }}>
            {hc ? null : <PulseRings size={84} color="#FFFFFF" />}
            <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: c.danger, fontSize: fs(24), fontWeight: '900', letterSpacing: 0.5 }}>SOS</Text>
            </View>
          </View>
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={{ color: '#fff', fontSize: fs(25), fontWeight: '900', letterSpacing: -0.4, lineHeight: fs(29) }}>{t('roleNeedHelp')}</Text>
            <Text style={{ color: 'rgba(255,255,255,0.92)', fontSize: fs(15) }}>{t('roleNeedHelpSub')}</Text>
          </View>
        </View>
      </GradientCard>

      {/* volunteer */}
      <GradientCard
        colors={c.brandGrad}
        accessibilityLabel={`${t('roleVolunteer')}. ${t('roleVolunteerSub')}`}
        onPress={() => router.push(mission ? '/volunteer/mission' : '/volunteer')}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
          <View style={{ width: 54, height: 54, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="heart" size={26} color="#fff" fill="#fff" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: '#fff', fontSize: fs(19), fontWeight: '800', letterSpacing: -0.2 }}>{t('roleVolunteer')}</Text>
            <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: fs(14), marginTop: 2 }}>{t('roleVolunteerSub')}</Text>
          </View>
          <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="chevronRight" size={20} color="#fff" />
          </View>
        </View>
      </GradientCard>

      {/* direct phone call — always available, also without internet */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('call03', { n: EMERGENCY_PHONE })}
        onPress={() => void Linking.openURL(`tel:${EMERGENCY_PHONE}`)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          minHeight: 64,
          borderRadius: 20,
          paddingHorizontal: 16,
          backgroundColor: c.card,
          opacity: pressed ? 0.8 : 1,
          ...softShadow,
        })}
      >
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.dangerSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="phone" size={19} color={c.danger} />
        </View>
        <Text style={{ flex: 1, color: c.ink, fontSize: fs(16), fontWeight: '800' }}>{t('call03', { n: EMERGENCY_PHONE })}</Text>
        <Text style={{ color: c.danger, fontSize: fs(22), fontWeight: '900', letterSpacing: 1 }}>{EMERGENCY_PHONE}</Text>
      </Pressable>

      <SectionLabel>{t('homeTools')}</SectionLabel>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Tile icon="book" tint={c.blue} soft={c.blueSoft} title={t('tileGuide')} sub={t('tileGuideSub')} onPress={() => router.push('/guide')} />
        <Tile icon="aed" tint={c.ok} soft={c.okSoft} title={t('tileAed')} sub={t('tileAedSub')} onPress={() => router.push('/aed')} />
        <Tile icon="brain" tint={c.violet} soft={c.violetSoft} title={t('tileStroke')} sub={t('tileStrokeSub')} onPress={() => router.push('/guide/fast')} />
        <Tile icon="idCard" tint={c.amber} soft={c.amberSoft} title={t('tileMedId')} sub={t('tileMedIdSub')} onPress={() => router.push('/patient/medical-id')} />
      </View>

      {devTools ? (
        <Card style={{ marginTop: 8 }}>
          <P muted size={12} icon="wrench">
            {t('sAbout')}
          </P>
        </Card>
      ) : null}
    </Screen>
  );
}

const softShadow = {
  shadowColor: '#0B1324',
  shadowOpacity: 0.06,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 3 },
  elevation: 2,
} as const;

function Banner({ icon, text, action, tone, onPress }: { icon: IconName; text: string; action: string; tone: string; onPress: () => void }) {
  const { c, fs } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 14,
        borderRadius: 18,
        backgroundColor: c.card,
        opacity: pressed ? 0.85 : 1,
        ...softShadow,
      })}
    >
      <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: tone, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={19} color="#fff" />
      </View>
      <Text style={{ flex: 1, fontSize: fs(15), fontWeight: '700', color: c.ink }}>{text}</Text>
      <Text style={{ fontSize: fs(14), fontWeight: '800', color: tone }}>{action}</Text>
      <Icon name="chevronRight" size={16} color={tone} />
    </Pressable>
  );
}

function Tile({ icon, tint, soft, title, sub, onPress }: { icon: IconName; tint: string; soft: string; title: string; sub: string; onPress: () => void }) {
  const { c, fs, hc } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${sub}`}
      onPress={onPress}
      style={({ pressed }) => ({
        width: '47%',
        flexGrow: 1,
        minHeight: 128,
        borderRadius: 22,
        padding: 16,
        gap: 4,
        backgroundColor: c.card,
        borderWidth: hc ? 2 : 0,
        borderColor: c.line,
        transform: [{ scale: pressed ? 0.98 : 1 }],
        ...softShadow,
      })}
    >
      <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: soft, alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
        <Icon name={icon} size={22} color={tint} />
      </View>
      <Text style={{ fontSize: fs(15), fontWeight: '800', color: c.ink, letterSpacing: -0.2 }}>{title}</Text>
      <Text style={{ fontSize: fs(12), color: c.muted, lineHeight: fs(16) }} numberOfLines={2}>
        {sub}
      </Text>
    </Pressable>
  );
}
