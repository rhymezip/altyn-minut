import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, Pressable, Text, View } from 'react-native';
import { FamilyNotify } from '../../components/FamilyNotify';
import { FirstAidCards } from '../../components/FirstAid';
import { MapPanel } from '../../components/MapPanel';
import type { MapPoint } from '../../components/mapTypes';
import { useService } from '../../components/ServiceBridge';
import { useRuntime } from '../../components/useConnection';
import { BACKEND_PATIENT_MESSAGES } from '../../services/backendMap';
import { Btn, Card, H, P, PriorityBadge, Screen } from '../../components/ui';
import type { CallStatus, QuickMessageKey } from '../../core/types';
import { useT, type TKey } from '../../i18n';
import { useApp } from '../../store/app';
import { useTheme } from '../../theme';

const STEPS: { status: CallStatus; label: TKey }[] = [
  { status: 'received', label: 'stReceived' },
  { status: 'dispatched', label: 'stDispatched' },
  { status: 'on_scene', label: 'stOnScene' },
  { status: 'transporting', label: 'stTransporting' },
];
const ORDER: CallStatus[] = ['received', 'dispatched', 'on_scene', 'transporting', 'closed'];
const PATIENT_MESSAGES: QuickMessageKey[] = ['door_open', 'floor_3', 'entrance_2', 'dog', 'cannot_speak', 'cpr_started'];

export default function Tracking() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const service = useService();
  const call = useApp((s) => s.activeCall);
  const view = useApp((s) => s.callView);
  const set = useApp((s) => s.set);
  const medicalId = useApp((s) => s.medicalId);
  const consentFamily = useApp((s) => s.consentFamily);
  const [worseSent, setWorseSent] = useState(false);
  const error = useRuntime((s) => s.error);
  const quickMessages = service.kind === 'api' ? BACKEND_PATIENT_MESSAGES : PATIENT_MESSAGES;

  if (!call) {
    return (
      <Screen title={t('trackingTitle')}>
        <Btn label={t('newCall')} onPress={() => router.replace('/')} />
      </Screen>
    );
  }

  const status = view?.status ?? 'received';
  const finished = status === 'closed' || status === 'cancelled';
  const arrest = call.triage.suspectedArrest;
  const priority = view?.priority ?? call.triage.priority;

  const points: MapPoint[] = [{ id: 'me', kind: 'patient', position: call.location, label: t('you') }];
  if (view?.brigade && (status === 'dispatched' || status === 'on_scene')) {
    points.push({ id: 'amb', kind: 'ambulance', position: view.brigade.position, label: t('ambulance') });
  }
  view?.volunteers.forEach((v, i) => {
    if (v.phase !== 'on_scene' && v.phase !== 'released' && v.positionKnown !== false) {
      points.push({ id: `v${i}`, kind: v.role === 'aed_runner' ? 'aed' : 'volunteer', position: v.position, label: v.role === 'aed_runner' ? t('aed') : t('volunteer') });
    }
  });

  const cprVol = view?.volunteers.find((v) => v.role === 'cpr');
  const aedVol = view?.volunteers.find((v) => v.role === 'aed_runner');
  const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const finish = () => {
    set({ activeCall: undefined, callView: undefined });
    router.replace('/');
  };
  const cancel = () => {
    const go = () => {
      service.send({ type: 'call.cancel', callId: call.id });
      if (service.kind === 'api') {
        // the backend lets only the dispatcher cancel; be honest about it
        if (Platform.OS === 'web') window.alert(t('callCancelLocal'));
        else Alert.alert(t('cancelCall'), t('callCancelLocal'));
      }
      finish();
    };
    if (Platform.OS === 'web') go();
    else Alert.alert(t('cancelCall'), t('cancelConfirm'), [{ text: t('no'), style: 'cancel' }, { text: t('yes'), style: 'destructive', onPress: go }]);
  };

  return (
    <Screen title={t('trackingTitle')} showBack={false} right={<Pressable onPress={() => router.replace('/')} hitSlop={12}><Text style={{ color: c.brand, fontSize: fs(15) }}>⌂</Text></Pressable>}>
      <PriorityBadge priority={priority} reasons={call.triage.reasons} />

      {error && !finished ? (
        <Card tone="danger">
          <P>{t('callError')}</P>
          <P muted size={12}>
            {error}
          </P>
        </Card>
      ) : null}

      {/* status stepper */}
      <Card>
        {STEPS.map((st, i) => {
          const done = ORDER.indexOf(status) >= ORDER.indexOf(st.status);
          return (
            <View key={st.status} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: done ? c.ok : c.line, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>{done ? '✓' : i + 1}</Text>
              </View>
              <Text style={{ fontSize: fs(16), color: done ? c.ink : c.muted, fontWeight: done ? '700' : '400' }}>{t(st.label)}</Text>
            </View>
          );
        })}
        {status === 'received' ? <P muted>{t('waitingDispatcher')}</P> : null}
        {status === 'dispatched' && view?.brigade ? (
          <Text style={{ fontSize: fs(26), fontWeight: '900', color: c.ink }}>
            🚑 {t('ambulanceEta', { min: Math.max(1, Math.round(view.brigade.etaMin)) })}{' '}
            <Text style={{ fontSize: fs(13), fontWeight: '400', color: c.muted }}>({t('estimate')})</Text>
          </Text>
        ) : null}
        {view?.hospitalName ? <P>🏥 {t('hospital', { name: view.hospitalName })}</P> : null}
        {finished ? <P muted>{status === 'cancelled' ? t('stCancelled') : t('stClosed')}</P> : null}
      </Card>

      {/* volunteers — the "golden minutes" */}
      {!finished && (cprVol || aedVol || view?.cprStartedAt) ? (
        <Card tone="brand">
          {cprVol ? (
            <P>
              ♥{' '}
              {cprVol.phase === 'on_scene' || cprVol.phase === 'released'
                ? t('volunteerOnScene')
                : cprVol.positionKnown === false
                  ? t('volunteerAccepted')
                  : t('volunteerComing', { min: Math.max(1, Math.round(cprVol.etaMin)) })}
            </P>
          ) : null}
          {aedVol ? (
            <P>⚡ {view?.aedOnScene ? t('aedOnScene') : t('aedComing', { min: Math.max(1, Math.round(aedVol.etaMin)) })}</P>
          ) : null}
          {view?.cprStartedAt ? <P muted>{t('cprStarted', { time: fmtTime(view.cprStartedAt) })}</P> : null}
          {view?.simulated ? <P muted size={12}>{t('simulatedTag')}</P> : null}
        </Card>
      ) : null}

      {!finished && points.length > 0 ? <MapPanel points={points} /> : null}

      {!finished && arrest ? <Btn label={`♥ ${t('startCpr')}`} variant="danger" big onPress={() => router.push('/patient/cpr')} /> : null}

      {!finished ? <Btn label={t('aedLink')} variant="ghost" onPress={() => router.push('/aed')} /> : null}

      {consentFamily && medicalId?.emergencyContactPhone && status !== 'received' && status !== 'cancelled' ? (
        <FamilyNotify
          contactLabel={medicalId.emergencyContactLabel}
          phone={medicalId.emergencyContactPhone}
          patientName={medicalId.fullName}
          hospitalName={view?.hospitalName}
        />
      ) : null}

      {!finished ? (
        <Btn
          label={worseSent ? t('worseSent') : t('worse')}
          variant="outline"
          disabled={worseSent}
          onPress={() => {
            service.send({ type: 'call.worsened', callId: call.id });
            setWorseSent(true);
          }}
        />
      ) : null}

      {!finished && call.stroke ? (
        <Card tone="warn">
          <P>{t('strokeCard', { onset: t(`onset_${call.stroke.onset}`) })}</P>
        </Card>
      ) : null}
      {!finished && !call.stroke ? <FirstAidCards category={call.answers.category} suspectedArrest={arrest} /> : null}

      {/* quick messages — primary channel in "can't speak" mode */}
      {!finished ? (
        <Card>
          <H size={16}>{t('messages')}</H>
          {(view?.messages ?? []).map((m) => (
            <View
              key={`${m.at}-${m.key}`}
              style={{
                alignSelf: m.from === 'patient' ? 'flex-end' : 'flex-start',
                backgroundColor: m.from === 'patient' ? c.brandSoft : c.bg,
                borderRadius: 12,
                padding: 10,
                maxWidth: '85%',
              }}
            >
              <Text style={{ fontSize: fs(15), color: c.ink }}>{m.text ?? t(`qm_${m.key}`)}</Text>
            </View>
          ))}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {quickMessages.map((k) => (
              <Pressable
                key={k}
                accessibilityRole="button"
                onPress={() => service.send({ type: 'call.message', callId: call.id, key: k })}
                style={{ borderWidth: 1, borderColor: c.brand, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10, minHeight: 44, justifyContent: 'center' }}
              >
                <Text style={{ color: c.brand, fontSize: fs(14), fontWeight: '600' }}>{t(`qm_${k}`)}</Text>
              </Pressable>
            ))}
          </View>
        </Card>
      ) : null}

      {finished ? (
        <Card tone="ok">
          <P>🔒 {t('locationEnded')}</P>
        </Card>
      ) : null}

      {finished ? <Btn label={t('newCall')} onPress={finish} /> : <Btn label={t('cancelCall')} variant="ghost" onPress={cancel} />}
      <P muted size={12} center>
        {t('disclaimer')}
      </P>
    </Screen>
  );
}
