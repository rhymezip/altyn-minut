import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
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
import { Icon } from '../../components/Icon';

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
    <Screen title={t('trackingTitle')} showBack={false} right={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('home')}
          onPress={() => router.replace('/')}
          hitSlop={10}
          style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.brandSoft, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="home" size={18} color={c.brand} />
        </Pressable>
      }>

      {error && !finished ? (
        <Card tone="danger">
          <P>{t('callError')}</P>
          <P muted size={12}>
            {error}
          </P>
        </Card>
      ) : null}

      {/* status hero */}
      <View style={{ borderRadius: 26, overflow: 'hidden', shadowColor: finished ? '#0B1324' : c.danger, shadowOpacity: 0.25, shadowRadius: 18, shadowOffset: { width: 0, height: 10 }, elevation: 6 }}>
        <LinearGradient colors={finished ? (['#334155', '#0F172A'] as [string, string]) : c.dangerGrad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ padding: 20, gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={finished ? 'checkCircle' : status === 'transporting' ? 'hospital' : 'ambulance'} size={26} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: fs(13), fontWeight: '700' }}>
                {finished ? (status === 'cancelled' ? t('stCancelled') : t('stClosed')) : t(STEPS[Math.max(0, STEPS.findIndex((st) => st.status === status))].label)}
              </Text>
              {status === 'dispatched' && view?.brigade ? (
                <Text style={{ color: '#fff', fontSize: fs(30), fontWeight: '900', letterSpacing: -0.5 }}>
                  ~{Math.max(1, Math.round(view.brigade.etaMin))} min
                  <Text style={{ fontSize: fs(13), fontWeight: '600', color: 'rgba(255,255,255,0.8)' }}>  {t('estimate')}</Text>
                </Text>
              ) : (
                <Text style={{ color: '#fff', fontSize: fs(20), fontWeight: '900', letterSpacing: -0.3 }}>
                  {status === 'received' ? t('waitingDispatcher') : finished ? t('trackingTitle') : t(STEPS[Math.max(0, STEPS.findIndex((st) => st.status === status))].label)}
                </Text>
              )}
            </View>
          </View>
          {/* step progress */}
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {STEPS.map((st) => {
              const done = ORDER.indexOf(status) >= ORDER.indexOf(st.status);
              return <View key={st.status} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: done ? '#FFFFFF' : 'rgba(255,255,255,0.3)' }} />;
            })}
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {STEPS.map((st) => {
              const done = ORDER.indexOf(status) >= ORDER.indexOf(st.status);
              return (
                <Text key={st.status} style={{ flex: 1, color: done ? '#fff' : 'rgba(255,255,255,0.6)', fontSize: fs(12), fontWeight: '700', textAlign: 'center' }} numberOfLines={3}>
                  {t(st.label)}
                </Text>
              );
            })}
          </View>
        </LinearGradient>
      </View>
      <PriorityBadge priority={priority} reasons={call.triage.reasons} />
      {view?.hospitalName ? (
        <Card>
          <P icon="hospital">{t('hospital', { name: view.hospitalName })}</P>
        </Card>
      ) : null}

      {/* volunteers — the "golden minutes" */}
      {!finished && (cprVol || aedVol || view?.cprStartedAt) ? (
        <Card tone="brand">
          {cprVol ? (
            <P icon="heart">
              {cprVol.phase === 'on_scene' || cprVol.phase === 'released'
                ? t('volunteerOnScene')
                : cprVol.positionKnown === false
                  ? t('volunteerAccepted')
                  : t('volunteerComing', { min: Math.max(1, Math.round(cprVol.etaMin)) })}
            </P>
          ) : null}
          {aedVol ? (
            <P icon="aed" iconColor={c.ok}>{view?.aedOnScene ? t('aedOnScene') : t('aedComing', { min: Math.max(1, Math.round(aedVol.etaMin)) })}</P>
          ) : null}
          {view?.cprStartedAt ? <P muted>{t('cprStarted', { time: fmtTime(view.cprStartedAt) })}</P> : null}
          {view?.simulated ? <P muted size={12}>{t('simulatedTag')}</P> : null}
        </Card>
      ) : null}

      {!finished && points.length > 0 ? <MapPanel points={points} /> : null}

      {!finished && arrest ? <Btn label={t('startCpr')} icon="heartPulse" variant="danger" big onPress={() => router.push('/patient/cpr')} /> : null}

      {!finished ? <Btn label={t('aedLink')} icon="aed" variant="ghost" onPress={() => router.push('/aed')} /> : null}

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
          <P icon="brain">{t('strokeCard', { onset: t(`onset_${call.stroke.onset}`) })}</P>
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
          <P icon="lock">{t('locationEnded')}</P>
        </Card>
      ) : null}

      {finished ? <Btn label={t('newCall')} onPress={finish} /> : <Btn label={t('cancelCall')} variant="ghost" onPress={cancel} />}
      <P muted size={12} center>
        {t('disclaimer')}
      </P>
    </Screen>
  );
}
