import { router } from 'expo-router';
import { Btn, Choice, Grid, P, Screen } from '../../components/ui';
import { GUIDE_ORDER, guideTopic } from '../../core/guide';
import { useT } from '../../i18n';

export default function GuideIndex() {
  const { t, lang } = useT();
  return (
    <Screen title={t('guideTitle')}>
      <Btn label={t('guideCallNow')} icon="siren" variant="danger" big onPress={() => router.push('/patient')} />
      <P muted size={13}>
        {t('guideOffline')}
      </P>
      <Grid>
        {GUIDE_ORDER.map((g) => (
          <Choice key={g.id} icon={g.icon} label={guideTopic(lang, g.id).title} onPress={() => router.push({ pathname: '/guide/[topic]', params: { topic: g.id } })} />
        ))}
      </Grid>
    </Screen>
  );
}
