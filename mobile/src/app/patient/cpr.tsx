import { useCallback } from 'react';
import { CprMetronome, CprSteps } from '../../components/Cpr';
import { useService } from '../../components/ServiceBridge';
import { Screen } from '../../components/ui';
import { useT } from '../../i18n';
import { useApp } from '../../store/app';

export default function PatientCpr() {
  const { t } = useT();
  const service = useService();
  const callId = useApp((s) => s.activeCall?.id);
  const onStart = useCallback(() => {
    if (callId) service.send({ type: 'call.cpr_started', callId });
  }, [callId, service]);

  return (
    <Screen title={t('cprTitle')}>
      <CprMetronome onStart={onStart} />
      <CprSteps />
    </Screen>
  );
}
