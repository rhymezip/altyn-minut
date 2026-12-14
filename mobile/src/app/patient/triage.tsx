import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, View } from 'react-native';
import { useSendCall } from '../../components/useSendCall';
import { Btn, Card, Choice, Grid, H, P, PriorityBadge, Progress, Screen } from '../../components/ui';
import { EMERGENCY_PHONE } from '../../core/sms';
import { demoPosition, getLocation, type LocationResult } from '../../core/location';
import { canSkipRedFlag, hasRedFlagQuestion, triage } from '../../core/triage';
import type { Breathing, Category, TriageAnswers, YesNoUnknown } from '../../core/types';
import { useT, type TKey } from '../../i18n';
import { useApp } from '../../store/app';
import type { IconName } from '../../components/Icon';

type Step = 'category' | 'conscious' | 'breathing' | 'redFlag' | 'sending';

const CATEGORIES: { key: Category; icon: IconName; label: TKey }[] = [
  { key: 'heart', icon: 'heart', label: 'catHeart' },
  { key: 'trauma', icon: 'droplet', label: 'catTrauma' },
  { key: 'breathing', icon: 'wind', label: 'catBreathing' },
  { key: 'child', icon: 'baby', label: 'catChild' },
  { key: 'obstetric', icon: 'family', label: 'catObstetric' },
  { key: 'other', icon: 'plus', label: 'catOther' },
];

const RED_FLAG_Q: Record<Exclude<Category, 'other'>, TKey> = {
  heart: 'rfHeart',
  trauma: 'rfTrauma',
  breathing: 'rfBreathing',
  child: 'rfChild',
  obstetric: 'rfObstetric',
};

export default function Triage() {
  const { t } = useT();
  const sendCall = useSendCall();
  const [step, setStep] = useState<Step>('category');
  const [answers, setAnswers] = useState<Partial<TriageAnswers>>({});
  const [loc, setLoc] = useState<LocationResult | null>(null);
  const [locFailed, setLocFailed] = useState(false);
  const sent = useRef(false);

  const devTools = useApp((s) => s.settings.devTools);
  const [locTry, setLocTry] = useState(0);

  // start locating immediately, in parallel with the questions; never send a made-up position
  useEffect(() => {
    let alive = true;
    setLocFailed(false);
    getLocation(useApp.getState().settings.alwaysDemoLocation).then((r) => {
      if (!alive) return;
      if (r.source === 'unavailable') setLocFailed(true);
      else setLoc(r);
    });
    return () => {
      alive = false;
    };
  }, [locTry]);

  const skipsRedFlag =
    (answers.category !== undefined && !hasRedFlagQuestion(answers.category)) ||
    answers.conscious === 'no' ||
    answers.breathing === 'none';
  const total = skipsRedFlag ? 3 : 4;
  const stepIndex = { category: 1, conscious: 2, breathing: 3, redFlag: 4, sending: total }[step];

  function answer(patch: Partial<TriageAnswers>, next: Step) {
    const a = { ...answers, ...patch };
    setAnswers(a);
    if (next === 'redFlag' && a.category && (!hasRedFlagQuestion(a.category) || canSkipRedFlag(a.conscious!, a.breathing!))) {
      setAnswers({ ...a, redFlag: 'unknown' });
      setStep('sending');
      return;
    }
    setStep(next);
  }

  // send as soon as answers are complete and a location is known
  useEffect(() => {
    if (step !== 'sending' || !loc || sent.current) return;
    sent.current = true;
    const a = answers as TriageAnswers;
    sendCall({ answers: a, triage: triage(a), loc });
  }, [step, loc, answers, sendCall]);

  // Callers in a hurry may skip the questions: unanswered ones count as "don't know" and the call goes now.
  function skip() {
    setAnswers({
      category: answers.category ?? 'other',
      conscious: answers.conscious ?? 'unknown',
      breathing: answers.breathing ?? 'unknown',
      redFlag: answers.redFlag ?? 'unknown',
    });
    setStep('sending');
  }

  const yn = (onPick: (v: YesNoUnknown) => void) => (
    <Grid>
      <Choice label={t('yes')} icon="check" onPress={() => onPick('yes')} />
      <Choice label={t('no')} icon="x" onPress={() => onPick('no')} tone="danger" />
      <Choice label={t('dontKnow')} icon="help" onPress={() => onPick('unknown')} />
    </Grid>
  );

  return (
    <Screen title={t('triageTitle')}>
      {step !== 'sending' ? <Progress step={stepIndex} total={total} label={t('step', { n: stepIndex, total })} /> : null}
      {step === 'category' && (
        <>
          <H>{t('qCategory')}</H>
          <Grid>
            {CATEGORIES.map((cat) => (
              <Choice key={cat.key} label={t(cat.label)} icon={cat.icon} onPress={() => answer({ category: cat.key }, 'conscious')} />
            ))}
          </Grid>
        </>
      )}

      {step === 'conscious' && (
        <>
          <H>{t('qConscious')}</H>
          {yn((v) => answer({ conscious: v }, 'breathing'))}
        </>
      )}

      {step === 'breathing' && (
        <>
          <H>{t('qBreathing')}</H>
          <Grid>
            {(
              [
                ['normal', 'smile', 'brNormal'],
                ['difficult', 'wind', 'brDifficult'],
                ['none', 'ban', 'brNone'],
                ['unknown', 'help', 'dontKnow'],
              ] as [Breathing, IconName, TKey][]
            ).map(([v, icon, label]) => (
              <Choice key={v} label={t(label)} icon={icon} tone={v === 'none' ? 'danger' : undefined} onPress={() => answer({ breathing: v }, 'redFlag')} />
            ))}
          </Grid>
        </>
      )}

      {step === 'redFlag' && answers.category && answers.category !== 'other' && (
        <>
          <H>{t(RED_FLAG_Q[answers.category])}</H>
          {yn((v) => answer({ redFlag: v }, 'sending'))}
        </>
      )}

      {step === 'sending' && (
        <Card>
          {answers.category ? <PriorityBadge {...triage(answers as TriageAnswers)} /> : null}
          {loc || !locFailed ? (
            <View style={{ alignItems: 'center', paddingVertical: 16, gap: 8 }}>
              <ActivityIndicator size="large" />
              <P center>{loc ? t('sending') : t('locating')}</P>
            </View>
          ) : null}
          {!loc && locFailed ? (
            <>
              <P>{t('locationFailed')}</P>
              <Btn label={t('locRetry')} variant="outline" onPress={() => setLocTry((n) => n + 1)} />
              <Btn label={t('call03', { n: EMERGENCY_PHONE })} icon="phone" variant="danger" onPress={() => void Linking.openURL(`tel:${EMERGENCY_PHONE}`)} />
              {devTools ? (
                <Btn label={t('useDemoLocation')} icon="wrench" variant="ghost" onPress={() => setLoc({ position: demoPosition(), source: 'demo' })} />
              ) : null}
            </>
          ) : null}
        </Card>
      )}

      {step !== 'sending' && (
        <>
          <Btn label={t('skipQuestions')} icon="siren" variant="danger" onPress={skip} />
          {step === 'category' ? (
            <P muted size={12} center>
              {t('skipHint')}
            </P>
          ) : null}
        </>
      )}
      {step !== 'category' && step !== 'sending' && (
        <Btn
          label={t('back')}
          variant="ghost"
          onPress={() =>
            setStep(step === 'conscious' ? 'category' : step === 'breathing' ? 'conscious' : step === 'redFlag' ? 'breathing' : 'category')
          }
        />
      )}
      {loc && step !== 'sending' ? (
        <P muted size={12} center icon="pin">
          {loc.source === 'demo' ? t('useDemoLocation') : t('locationFound', { m: Math.round(loc.accuracyM ?? 0) })}
        </P>
      ) : null}
    </Screen>
  );
}
