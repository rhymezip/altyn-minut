import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { Btn, Card, H, P, Screen } from '../components/ui';
import { useT } from '../i18n';
import { useApp } from '../store/app';
import { useTheme } from '../theme';
import { Icon } from '../components/Icon';

const PAGES = 3;

export default function Welcome() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const lang = useApp((s) => s.settings.lang);
  const setSettings = useApp((s) => s.setSettings);
  const [page, setPage] = useState(0);
  const [granted, setGranted] = useState(false);

  const finish = () => {
    setSettings({ onboarded: true });
    router.replace('/');
  };
  const askLocation = async () => {
    try {
      const r = await Location.requestForegroundPermissionsAsync();
      setGranted(r.status === 'granted');
    } catch {
      setGranted(false);
    }
  };

  return (
    <Screen
      title=""
      showBack={false}
      right={
        <Pressable accessibilityRole="button" onPress={finish} hitSlop={12}>
          <Text style={{ color: c.brand, fontSize: fs(15), fontWeight: '600' }}>{t('obSkip')}</Text>
        </Pressable>
      }
    >
      {page === 0 ? (
        <View style={{ alignItems: 'center', gap: 14, marginTop: 24 }}>
          <Image source={require('../../assets/splash-icon.png')} style={{ width: 140, height: 140 }} />
          <H size={26}>{t('ob1Title')}</H>
          <P center>{t('ob1Body')}</P>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {(['tk', 'ru'] as const).map((l) => (
              <Pressable
                key={l}
                accessibilityRole="button"
                accessibilityState={{ selected: lang === l }}
                onPress={() => setSettings({ lang: l })}
                style={{ paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999, backgroundColor: lang === l ? c.brand : c.card, borderWidth: 1, borderColor: c.brand }}
              >
                <Text style={{ color: lang === l ? '#fff' : c.brand, fontWeight: '700', fontSize: fs(16) }}>{l === 'tk' ? 'Türkmen' : 'Русский'}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {page === 1 ? (
        <>
          <H size={24}>{t('ob2Title')}</H>
          {(
            [
              ['ob2a', 'siren', c.danger],
              ['ob2b', 'heart', c.brand],
              ['ob2c', 'wifiOff', c.warn],
              ['ob2d', 'book', c.brand],
            ] as const
          ).map(([k, icon, color]) => (
            <Card key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={icon} size={24} color={color} />
              </View>
              <View style={{ flex: 1 }}>
                <P size={17}>{t(k)}</P>
              </View>
            </Card>
          ))}
        </>
      ) : null}

      {page === 2 ? (
        <>
          <View style={{ alignSelf: 'center', width: 112, height: 112, borderRadius: 56, backgroundColor: c.brandSoft, alignItems: 'center', justifyContent: 'center', marginTop: 16 }}>
            <Icon name="pin" size={56} color={c.brand} />
          </View>
          <H size={24}>{t('ob3Title')}</H>
          <P>{t('ob3Body')}</P>
          <Btn label={granted ? t('ob3Granted') : t('ob3Allow')} icon={granted ? 'check' : 'pin'} variant={granted ? 'success' : 'outline'} disabled={granted} onPress={() => void askLocation()} />
        </>
      ) : null}

      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 12 }}>
        {Array.from({ length: PAGES }, (_, i) => (
          <View key={i} style={{ width: i === page ? 22 : 8, height: 8, borderRadius: 4, backgroundColor: i === page ? c.brand : c.line }} />
        ))}
      </View>
      <Btn label={page < PAGES - 1 ? t('next') : t('obStart')} big onPress={() => (page < PAGES - 1 ? setPage(page + 1) : finish())} />
    </Screen>
  );
}
