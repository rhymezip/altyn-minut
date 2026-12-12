import * as SMS from 'expo-sms';
import { useEffect, useState } from 'react';
import { Platform, Text } from 'react-native';
import { useT } from '../i18n';
import { useTheme } from '../theme';
import { Btn, Card, H, P } from './ui';

/**
 * Lets the caller tell a relative where the patient is being taken — with consent and without
 * medical details. The phone's SMS app opens with the text ready; the user taps send.
 */
export function FamilyNotify({ contactLabel, phone, patientName, hospitalName }: { contactLabel?: string; phone: string; patientName?: string; hospitalName?: string }) {
  const { t } = useT();
  const { c, fs } = useTheme();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'web') return setAvailable(false);
    SMS.isAvailableAsync()
      .then(setAvailable)
      .catch(() => setAvailable(false));
  }, []);

  const name = patientName?.trim() || t('famDefaultName');
  const text = hospitalName ? t('famSmsHospital', { name, hospital: hospitalName }) : t('famSmsComing', { name });

  return (
    <Card>
      <H size={16} icon="family">{t('famTitle')}</H>
      <P muted size={13}>
        {t('famBody', { contact: contactLabel ? `${contactLabel} (${phone})` : phone })}
      </P>
      {available === false ? (
        <>
          <P size={13}>{t('famNoSms')}</P>
          <Text selectable style={{ fontSize: fs(14), color: c.ink }}>
            {text}
          </Text>
        </>
      ) : (
        <Btn
          label={sent ? t('famSent') : t('famSend')}
          icon={sent ? 'check' : 'mail'}
          variant="outline"
          onPress={() =>
            SMS.sendSMSAsync([phone], text)
              .then(() => setSent(true))
              .catch(() => {})
          }
        />
      )}
    </Card>
  );
}
