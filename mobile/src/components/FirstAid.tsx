import { Text, View } from 'react-native';
import { firstAid } from '../core/firstAid';
import type { Category } from '../core/types';
import { useT } from '../i18n';
import { useTheme } from '../theme';
import { Card, H } from './ui';

export function FirstAidCards({ category, suspectedArrest }: { category: Category; suspectedArrest: boolean }) {
  const { t, lang } = useT();
  const { c, fs } = useTheme();
  const lines = firstAid(lang, category, suspectedArrest);
  return (
    <View style={{ gap: 12 }}>
      <Card tone="ok">
        <H size={16} icon="checkCircle" color={c.ok}>{t('whatToDo')}</H>
        {lines.do.map((l) => (
          <Text key={l} style={{ fontSize: fs(15), color: c.ink, lineHeight: fs(21) }}>
            • {l}
          </Text>
        ))}
      </Card>
      <Card tone="danger">
        <H size={16} icon="xCircle" color={c.danger}>{t('whatNotToDo')}</H>
        {lines.dont.map((l) => (
          <Text key={l} style={{ fontSize: fs(15), color: c.ink, lineHeight: fs(21) }}>
            • {l}
          </Text>
        ))}
      </Card>
    </View>
  );
}
