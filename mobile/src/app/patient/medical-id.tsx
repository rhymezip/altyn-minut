import { router } from 'expo-router';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { Btn, Card, H, P, Screen } from '../../components/ui';
import { encodeMedicalId } from '../../core/medicalIdQr';
import type { MedicalIdSummary } from '../../core/types';
import { useT, type TKey } from '../../i18n';
import { useApp } from '../../store/app';
import { useTheme } from '../../theme';

const FIELDS: { key: keyof MedicalIdSummary; label: TKey; phone?: boolean }[] = [
  { key: 'fullName', label: 'mFullName' },
  { key: 'bloodType', label: 'mBloodType' },
  { key: 'allergies', label: 'mAllergies' },
  { key: 'chronic', label: 'mChronic' },
  { key: 'medications', label: 'mMedications' },
  { key: 'emergencyContactLabel', label: 'mContactLabel' },
  { key: 'emergencyContactPhone', label: 'mContactPhone', phone: true },
];

// Synthetic demo person — never real data.
const DEMO: MedicalIdSummary = {
  fullName: 'Demo Näsag',
  bloodType: 'A(II) Rh+',
  allergies: 'Penisillin',
  chronic: 'Gipertoniýa',
  medications: 'Lizinopril 10 mg',
  emergencyContactLabel: 'Gyzy',
  emergencyContactPhone: '+993 60 000000',
};

export default function MedicalId() {
  const devTools = useApp((s) => s.settings.devTools);
  const { t } = useT();
  const { c, fs } = useTheme();
  const saved = useApp((s) => s.medicalId);
  const set = useApp((s) => s.set);
  const [form, setForm] = useState<MedicalIdSummary>(saved ?? {});

  const hasData = Object.values(form).some(Boolean);

  return (
    <Screen title={t('medicalIdTitle')}>
      <P muted size={13} icon="lock">
        {t('mStoredLocal')}
      </P>
      <Card>
        {FIELDS.map((f) => (
          <View key={f.key} style={{ gap: 4 }}>
            <Text style={{ fontSize: fs(14), color: c.ink, fontWeight: '600' }}>{t(f.label)}</Text>
            <TextInput
              value={form[f.key] ?? ''}
              onChangeText={(v) => setForm((p) => ({ ...p, [f.key]: v }))}
              keyboardType={f.phone ? 'phone-pad' : 'default'}
              accessibilityLabel={t(f.label)}
              style={{ borderWidth: 1, borderColor: c.line, borderRadius: 12, padding: 12, fontSize: fs(16), color: c.ink, backgroundColor: c.card, minHeight: 48 }}
            />
          </View>
        ))}
        {devTools ? <Btn label={t('mDemoFill')} icon="wrench" variant="ghost" onPress={() => setForm(DEMO)} /> : null}
        <Btn
          label={t('save')}
          disabled={!hasData}
          onPress={() => {
            set({ medicalId: form });
            router.back();
          }}
        />
      </Card>

      {hasData ? (
        <Card style={{ alignItems: 'center' }}>
          <H size={16}>{t('mQrTitle')}</H>
          <View style={{ padding: 12, backgroundColor: '#fff', borderRadius: 12 }}>
            <QRCode value={encodeMedicalId(form)} size={220} />
          </View>
          <Text style={{ fontSize: fs(16), fontWeight: '800', color: c.danger }}>Altyn Minut · SOS</Text>
          <P muted size={12} center>
            {t('mQrNote')}
          </P>
        </Card>
      ) : null}
    </Screen>
  );
}
