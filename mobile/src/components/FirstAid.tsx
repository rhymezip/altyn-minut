import { Text, View } from 'react-native';
import { firstAid } from '../core/firstAid';
import type { Category } from '../core/types';
import { useT } from '../i18n';
import { useTheme } from '../theme';
import { Card } from './ui';

export function FirstAidCards({ category, suspectedArrest }: { category: Category; suspectedArrest: boolean }) {
  const { t, lang } = useT();
  const { c, fs } = useTheme();
  const lines = firstAid(lang, category, suspectedArrest);
  return (
    <View style={{ gap: 12 }}>
      <Card tone="ok">
        <Text style={{ fontWeight: '800', fontSize: fs(16), color: c.ok }}>✓ {t('whatToDo')}</Text>
        {lines.do.map((l) => (
          <Text key={l} style={{ fontSize: fs(15), color: c.ink, lineHeight: fs(21) }}>
            • {l}
          </Text>
        ))}
      </Card>
      <Card tone="danger">
        <Text style={{ fontWeight: '800', fontSize: fs(16), color: c.danger }}>✕ {t('whatNotToDo')}</Text>
        {lines.dont.map((l) => (
          <Text key={l} style={{ fontSize: fs(15), color: c.ink, lineHeight: fs(21) }}>
            • {l}
          </Text>
        ))}
      </Card>
    </View>
  );
}
