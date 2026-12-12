import { CameraView, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Btn, Card, P, Screen } from '../../components/ui';
import { decodeMedicalIdQr } from '../../core/medicalIdQr';
import { useT } from '../../i18n';
import { useApp } from '../../store/app';

/** Scan someone's Medical ID QR (sticker/bracelet) → their data is attached to the call you make for them. */
export default function Scan() {
  const { t } = useT();
  const [permission, requestPermission] = useCameraPermissions();
  const [error, setError] = useState(false);
  const handled = useRef(false);

  if (!permission) return <Screen title={t('scanTitle')}>{null}</Screen>;

  if (!permission.granted) {
    return (
      <Screen title={t('scanTitle')}>
        <Card>
          <P>{t('scanPermission')}</P>
          <Btn label={t('scanGrant')} onPress={() => void requestPermission()} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen title={t('scanTitle')} scroll={false}>
      <View style={{ flex: 1, borderRadius: 16, overflow: 'hidden', minHeight: 360 }}>
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => {
            if (handled.current) return;
            const m = decodeMedicalIdQr(data);
            if (!m) {
              setError(true);
              return;
            }
            handled.current = true;
            useApp.getState().set({ scannedMedicalId: m.summary, scannedQrPayload: m.qrPayload });
            router.replace('/patient');
          }}
        />
      </View>
      {error ? (
        <Card tone="warn">
          <P>{t('scanInvalid')}</P>
        </Card>
      ) : null}
    </Screen>
  );
}
