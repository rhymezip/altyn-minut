import { router } from 'expo-router';
import { useEffect } from 'react';
import { CprMetronome } from '../../components/Cpr';
import { MapPanel } from '../../components/MapPanel';
import { RouteButton } from '../../components/RouteButton';
import type { MapPoint } from '../../components/mapTypes';
import { useService } from '../../components/ServiceBridge';
import { Btn, Card, H, P, Screen } from '../../components/ui';
import { useT } from '../../i18n';
import { useApp } from '../../store/app';

export default function Mission() {
  const { t } = useT();
  const service = useService();
  const mission = useApp((s) => s.mission);
  const volunteer = useApp((s) => s.volunteer);

  useEffect(() => {
    if (!mission && !useApp.getState().lastMission) router.replace('/volunteer');
  }, [mission]);

  if (!mission || !volunteer) return null;
  const m = mission;
  const runner = m.role === 'aed_runner';
  const min = Math.max(1, Math.round(m.etaMin));

  const points: MapPoint[] = [
    { id: 'me', kind: 'me', position: m.position, label: t('you') },
    { id: 'p', kind: 'patient', position: m.patientLocation, label: '✚' },
  ];
  if (m.aed && m.phase === 'to_aed') points.push({ id: 'aed', kind: 'aed', position: m.aed.position, label: t('aed') });

  return (
    <Screen title={runner ? t('mRoleAed') : t('mRoleCpr')} showBack={false}>
      <Card tone={m.phase === 'on_scene' ? 'ok' : 'brand'}>
        <H size={18}>
          {m.phase === 'to_aed' ? `⚡ ${t('mGoToAed', { min })}` : m.phase === 'to_patient' ? `♥ ${t('mGoToPatient', { min })}` : `✓ ${t('mOnScene')}`}
        </H>
        {m.brigadeEtaMin !== undefined ? <P muted>🚑 {t('mBrigadeEta', { min: Math.max(1, Math.round(m.brigadeEtaMin)) })} ({t('estimate')})</P> : null}
        {m.otherVolunteers > 0 ? <P muted>{t('mOthers', { n: m.otherVolunteers })}</P> : null}
      </Card>

      {m.phase !== 'on_scene' ? <MapPanel points={points} /> : null}
      {m.phase !== 'on_scene' ? <RouteButton from={m.position} to={m.phase === 'to_aed' && m.aed ? m.aed.position : m.patientLocation} /> : null}

      {runner && m.aed ? (
        <Card>
          <P>⚡ {m.aed.name}</P>
          <P muted size={13}>
            {m.aed.access === '24h' ? t('mAedAccess24') : t('mAedAccessHours', { from: m.aed.openFrom ?? '', to: m.aed.openTo ?? '' })}
          </P>
          {m.phase === 'to_aed' ? (
            <Btn label={t('mAedPicked')} onPress={() => service.send({ type: 'volunteer.aed_picked', callId: m.callId, volunteerId: volunteer.id })} />
          ) : null}
          <P size={14}>{t('mAedSteps')}</P>
        </Card>
      ) : null}

      {m.phase === 'to_patient' ? (
        <Btn label={t('mArrived')} variant="success" big onPress={() => service.send({ type: 'volunteer.arrived', callId: m.callId, volunteerId: volunteer.id })} />
      ) : null}

      {m.phase === 'on_scene' ? <CprMetronome autoStart={!runner} /> : null}

      <P muted size={12} center>
        {t('vPrivacy')}
      </P>
    </Screen>
  );
}
