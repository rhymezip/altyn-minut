import { View } from 'react-native';
import type { MedicalIdSummary } from '../core/types';
import { useT } from '../i18n';
import { P } from './ui';

export function MedicalSummary({ m }: { m: MedicalIdSummary }) {
  const { t } = useT();
  const rows: [string, string | undefined][] = [
    [t('mBloodType'), m.bloodType],
    [t('mAllergies'), m.allergies],
    [t('mChronic'), m.chronic],
    [t('mMedications'), m.medications],
  ];
  return (
    <View style={{ gap: 2 }}>
      {m.fullName ? <P>{m.fullName}</P> : null}
      {rows
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <P key={k} size={14}>
            {k}: {v}
          </P>
        ))}
    </View>
  );
}
