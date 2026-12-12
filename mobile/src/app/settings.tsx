import { router } from 'expo-router';
import { useRef, useState, type ReactNode } from 'react';
import { Alert, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { Btn, Card, P, Screen, ToggleRow } from '../components/ui';
import { useRuntime } from '../components/useConnection';
import { APP_VERSION, DEFAULT_API_URL, DEFAULT_PATIENT_ID, effectiveServerUrl } from '../config';
import { checkBackend } from '../services/api';
import { serviceMode } from '../services';
import { useT } from '../i18n';
import { useApp } from '../store/app';
import { useTheme } from '../theme';
import { Icon, type IconName } from '../components/Icon';

export default function SettingsScreen() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const settings = useApp((s) => s.settings);
  const setSettings = useApp((s) => s.setSettings);
  const reset = useApp((s) => s.reset);
  const conn = useRuntime((s) => s.conn);
  const [url, setUrl] = useState(settings.serverUrl);
  const [ykey, setYkey] = useState(settings.yandexMapsKey);
  const [test, setTest] = useState<string | null>(null);
  const taps = useRef(0);
  const server = effectiveServerUrl(settings);
  const online = serviceMode(server) === 'api';

  const input = { borderWidth: 1, borderColor: c.line, borderRadius: 12, padding: 12, fontSize: fs(15), color: c.ink, backgroundColor: c.card } as const;
  const label = { fontSize: fs(14), color: c.ink, fontWeight: '600' } as const;

  const confirmReset = () => {
    const go = () => {
      reset();
      router.replace('/');
    };
    if (Platform.OS === 'web') go();
    else Alert.alert(t('sReset'), t('sResetConfirm'), [{ text: t('cancel'), style: 'cancel' }, { text: t('sReset'), style: 'destructive', onPress: go }]);
  };

  const runTest = async () => {
    setSettings({ serverUrl: url.trim() });
    const target = effectiveServerUrl({ serverUrl: url });
    if (serviceMode(target) !== 'api') {
      setTest(t('sTestLocal'));
      return;
    }
    setTest('…');
    const r = await checkBackend(/^https?:\/\//i.test(target) ? target : `http://${target}`);
    setTest(r.ok ? t('sTestOk') : t('sTestFail', { error: r.error }));
  };

  const versionTap = () => {
    taps.current += 1;
    if (taps.current >= 5 && !settings.devTools) {
      taps.current = 0;
      setSettings({ devTools: true });
    }
  };

  return (
    <Screen title={t('settings')}>
      <Section title={t('sLanguage')}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Btn label="Türkmen" variant={settings.lang === 'tk' ? 'primary' : 'outline'} onPress={() => setSettings({ lang: 'tk' })} style={{ flex: 1 }} />
          <Btn label="Русский" variant={settings.lang === 'ru' ? 'primary' : 'outline'} onPress={() => setSettings({ lang: 'ru' })} style={{ flex: 1 }} />
        </View>
        <ToggleRow label={t('accessible')} sub={t('accessibleSub')} value={settings.highContrast} onChange={(v) => setSettings({ highContrast: v })} />
      </Section>

      <Section title={t('account')}>
        <Row
          icon="phone"
          title={t('accCaller')}
          value={settings.patientActor || `${DEFAULT_PATIENT_ID} · ${t('accDefaultShort')}`}
          onPress={() => router.push('/account')}
        />
        <Row icon="heart" title={t('accVolunteer')} value={settings.volunteerActor || t('accNotSignedIn')} onPress={() => router.push('/account')} />
      </Section>

      <Section title={t('sAboutTitle')}>
        <Row
          icon="dot"
          iconColor={online ? (conn === 'connected' ? c.ok : c.warn) : c.muted}
          title={t('sService')}
          value={online ? (conn === 'connected' ? t('connConnected') : t('connDisconnected')) : t('connLocal')}
        />
        <P muted size={13}>
          {t('sPrivacy')}
        </P>
        <Pressable onPress={versionTap} accessibilityRole="text" hitSlop={8}>
          <Text style={{ fontSize: fs(13), color: c.muted }}>{t('sVersion', { v: APP_VERSION })}</Text>
        </Pressable>
      </Section>

      {settings.devTools ? (
        <Section title={t('sDevTitle')}>
          <Text style={label}>{t('sServer')}</Text>
          <TextInput
            value={url}
            onChangeText={setUrl}
            onBlur={() => setSettings({ serverUrl: url.trim() })}
            onSubmitEditing={() => setSettings({ serverUrl: url.trim() })}
            placeholder={DEFAULT_API_URL || t('sServerHint')}
            placeholderTextColor={c.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={input}
          />
          <P muted size={12}>
            {DEFAULT_API_URL ? t('sServerBuild', { url: DEFAULT_API_URL }) : t('sServerNoBuild')}
          </P>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Btn label={t('save')} variant="outline" onPress={() => setSettings({ serverUrl: url.trim() })} style={{ flex: 1 }} />
            <Btn label={t('sTest')} variant="outline" onPress={() => void runTest()} style={{ flex: 1 }} />
          </View>
          {test ? <P size={13}>{test}</P> : null}
          <P muted size={12}>
            {t('sBackendHint')}
          </P>

          <Text style={[label, { marginTop: 8 }]}>{t('sSpeed', { n: settings.demoSpeed })}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[1, 4, 6, 10].map((n) => (
              <Btn key={n} label={`×${n}`} variant={settings.demoSpeed === n ? 'primary' : 'outline'} onPress={() => setSettings({ demoSpeed: n })} style={{ flex: 1 }} />
            ))}
          </View>
          <ToggleRow label={t('sSimOffline')} value={settings.simulateOffline} onChange={(v) => setSettings({ simulateOffline: v })} />
          <ToggleRow label={t('sDemoLocation')} sub={t('sDemoLocationSub')} value={settings.alwaysDemoLocation} onChange={(v) => setSettings({ alwaysDemoLocation: v })} />

          <Text style={[label, { marginTop: 8 }]}>{t('sYandexKey')}</Text>
          <TextInput
            value={ykey}
            onChangeText={setYkey}
            onBlur={() => setSettings({ yandexMapsKey: ykey.trim() })}
            placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
            placeholderTextColor={c.muted}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            style={input}
          />
          <P muted size={12}>
            {t('sYandexHint')}
          </P>
          <Btn label={t('sDevHide')} variant="ghost" onPress={() => setSettings({ devTools: false })} />
        </Section>
      ) : null}

      <Btn label={t('sReset')} variant="ghost" color={c.danger} onPress={confirmReset} />
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const { c, fs } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: fs(13), fontWeight: '700', color: c.muted, textTransform: 'uppercase', letterSpacing: 0.6, marginLeft: 4 }}>{title}</Text>
      <Card>{children}</Card>
    </View>
  );
}

function Row({ icon, iconColor, title, value, onPress }: { icon: IconName; iconColor?: string; title: string; value: string; onPress?: () => void }) {
  const { c, fs } = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, opacity: pressed ? 0.7 : 1 })}
    >
      <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: iconColor ? c.bg : c.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={18} color={iconColor ?? c.brand} fill={icon === 'dot' ? iconColor : undefined} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: fs(16), color: c.ink, fontWeight: '600' }}>{title}</Text>
        <Text style={{ fontSize: fs(13), color: c.muted }} numberOfLines={1}>
          {value}
        </Text>
      </View>
      {onPress ? <Icon name="chevronRight" size={18} color={c.muted} /> : null}
    </Pressable>
  );
}

