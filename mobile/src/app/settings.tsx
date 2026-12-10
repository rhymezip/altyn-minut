import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, Text, TextInput, View } from 'react-native';
import { Btn, Card, H, P, Screen, ToggleRow } from '../components/ui';
import { useT } from '../i18n';
import { useApp } from '../store/app';
import { useTheme } from '../theme';

export default function SettingsScreen() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const settings = useApp((s) => s.settings);
  const setSettings = useApp((s) => s.setSettings);
  const reset = useApp((s) => s.reset);
  const [url, setUrl] = useState(settings.serverUrl);
  const [ykey, setYkey] = useState(settings.yandexMapsKey);

  const confirmReset = () => {
    const go = () => {
      reset();
      router.replace('/');
    };
    if (Platform.OS === 'web') go();
    else Alert.alert(t('sReset'), t('sResetConfirm'), [{ text: t('cancel'), style: 'cancel' }, { text: t('sReset'), style: 'destructive', onPress: go }]);
  };

  return (
    <Screen title={t('settings')}>
      <Card>
        <H size={16}>{t('sLanguage')}</H>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Btn label="Türkmen" variant={settings.lang === 'tk' ? 'primary' : 'outline'} onPress={() => setSettings({ lang: 'tk' })} style={{ flex: 1 }} />
          <Btn label="Русский" variant={settings.lang === 'ru' ? 'primary' : 'outline'} onPress={() => setSettings({ lang: 'ru' })} style={{ flex: 1 }} />
        </View>
        <ToggleRow label={t('accessible')} value={settings.highContrast} onChange={(v) => setSettings({ highContrast: v })} />
      </Card>

      <Card>
        <H size={16}>{t('sYandexKey')}</H>
        <TextInput
          value={ykey}
          onChangeText={setYkey}
          onBlur={() => setSettings({ yandexMapsKey: ykey.trim() })}
          placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          style={{ borderWidth: 1, borderColor: c.line, borderRadius: 12, padding: 12, fontSize: fs(15), color: c.ink, backgroundColor: c.card }}
        />
        <Btn label={t('save')} variant="outline" onPress={() => setSettings({ yandexMapsKey: ykey.trim() })} />
        <P muted size={12}>
          {t('sYandexHint')}
        </P>
      </Card>

      <Card>
        <H size={16}>{t('demoMode')}</H>
        <Text style={{ fontSize: fs(14), color: c.ink, fontWeight: '600' }}>{t('sServer')}</Text>
        <TextInput
          value={url}
          onChangeText={setUrl}
          onBlur={() => setSettings({ serverUrl: url.trim() })}
          onSubmitEditing={() => setSettings({ serverUrl: url.trim() })}
          placeholder={t('sServerHint')}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={{ borderWidth: 1, borderColor: c.line, borderRadius: 12, padding: 12, fontSize: fs(15), color: c.ink, backgroundColor: c.card }}
        />
        <Btn label={t('save')} variant="outline" onPress={() => setSettings({ serverUrl: url.trim() })} />
        <Text style={{ fontSize: fs(14), color: c.ink, fontWeight: '600', marginTop: 8 }}>{t('sSpeed', { n: settings.demoSpeed })}</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {[1, 4, 6, 10].map((n) => (
            <Btn key={n} label={`×${n}`} variant={settings.demoSpeed === n ? 'primary' : 'outline'} onPress={() => setSettings({ demoSpeed: n })} style={{ flex: 1 }} />
          ))}
        </View>
        <ToggleRow label={t('sSimOffline')} value={settings.simulateOffline} onChange={(v) => setSettings({ simulateOffline: v })} />
        <ToggleRow label={t('sDemoLocation')} value={settings.alwaysDemoLocation} onChange={(v) => setSettings({ alwaysDemoLocation: v })} />
      </Card>

      <Btn label={t('sReset')} variant="danger" onPress={confirmReset} />
      <P muted size={12}>
        {t('sAbout')}
      </P>
    </Screen>
  );
}
