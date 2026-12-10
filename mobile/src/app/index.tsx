import { Redirect, router } from 'expo-router';
import { Image, Pressable, Text, View } from 'react-native';
import { Card, P, Screen } from '../components/ui';
import { useT } from '../i18n';
import { useApp, useHydrated } from '../store/app';
import { useTheme } from '../theme';

export default function Home() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const lang = useApp((s) => s.settings.lang);
  const setSettings = useApp((s) => s.setSettings);
  const activeCall = useApp((s) => s.activeCall);
  const mission = useApp((s) => s.mission);
  const onboarded = useApp((s) => s.settings.onboarded);
  const hydrated = useHydrated();

  if (!hydrated) return null;
  if (!onboarded) return <Redirect href="/welcome" />;

  return (
    <Screen
      showBack={false}
      title=""
      right={
        <Pressable accessibilityRole="button" accessibilityLabel={t('settings')} onPress={() => router.push('/settings')} hitSlop={12}>
          <Text style={{ fontSize: fs(22), color: c.brand }}>⚙︎</Text>
        </Pressable>
      }
    >
      <View style={{ alignItems: 'center', marginTop: 12, marginBottom: 8 }}>
        <Image source={require('../../assets/splash-icon.png')} style={{ width: 88, height: 88 }} accessibilityIgnoresInvertColors />
        <Text style={{ fontSize: fs(34), fontWeight: '900', color: c.ink }}>{t('appName')}</Text>
        <Text style={{ fontSize: fs(15), color: c.muted, textAlign: 'center', marginTop: 4 }}>{t('slogan')}</Text>
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8 }}>
        {(['tk', 'ru'] as const).map((l) => (
          <Pressable
            key={l}
            accessibilityRole="button"
            accessibilityState={{ selected: lang === l }}
            onPress={() => setSettings({ lang: l })}
            style={{
              paddingHorizontal: 18,
              paddingVertical: 8,
              borderRadius: 999,
              backgroundColor: lang === l ? c.brand : c.card,
              borderWidth: 1,
              borderColor: c.brand,
            }}
          >
            <Text style={{ color: lang === l ? '#fff' : c.brand, fontWeight: '700', fontSize: fs(14) }}>{l === 'tk' ? 'Türkmen' : 'Русский'}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={{ fontSize: fs(18), fontWeight: '700', color: c.ink, marginTop: 12 }}>{t('roleQuestion')}</Text>

      <RoleCard
        tone={c.danger}
        icon="✚"
        title={t('roleNeedHelp')}
        sub={activeCall ? `${t('activeCall')} — ${t('openTracking')}` : t('roleNeedHelpSub')}
        onPress={() => router.push(activeCall ? '/patient/tracking' : '/patient')}
      />
      <RoleCard
        tone={c.brand}
        icon="♥"
        title={t('roleVolunteer')}
        sub={mission ? t('vActiveMission') : t('roleVolunteerSub')}
        onPress={() => router.push(mission ? '/volunteer/mission' : '/volunteer')}
      />

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <QuickLink label={t('guideLink')} onPress={() => router.push('/guide')} />
        <QuickLink label={t('aedLink')} onPress={() => router.push('/aed')} />
      </View>

      <Card style={{ marginTop: 8 }}>
        <P muted size={12}>
          {t('sAbout')}
        </P>
      </Card>
    </Screen>
  );
}

function RoleCard({ tone, icon, title, sub, onPress }: { tone: string; icon: string; title: string; sub: string; onPress: () => void }) {
  const { fs } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${sub}`}
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: tone,
        borderRadius: 20,
        padding: 20,
        minHeight: 120,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Text style={{ fontSize: fs(44), color: '#fff' }}>{icon}</Text>
      <View style={{ flex: 1 }}>
        <Text style={{ color: '#fff', fontSize: fs(22), fontWeight: '800' }}>{title}</Text>
        <Text style={{ color: '#fff', fontSize: fs(15), opacity: 0.92, marginTop: 2 }}>{sub}</Text>
      </View>
    </Pressable>
  );
}

function QuickLink({ label, onPress }: { label: string; onPress: () => void }) {
  const { c, fs } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({ flex: 1, borderWidth: 1.5, borderColor: c.brand, borderRadius: 16, padding: 14, minHeight: 64, justifyContent: 'center', backgroundColor: c.card, opacity: pressed ? 0.8 : 1 })}
    >
      <Text style={{ color: c.brand, fontSize: fs(15), fontWeight: '700', textAlign: 'center' }}>{label}</Text>
    </Pressable>
  );
}
