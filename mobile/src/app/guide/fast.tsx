import { useEffect, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { EMERGENCY_PHONE } from '../../core/sms';
import { useSendCall } from '../../components/useSendCall';
import { Btn, Card, H, P, PriorityBadge, Screen } from '../../components/ui';
import { getLocation, type LocationResult } from '../../core/location';
import { strokePositive, strokeTriage } from '../../core/stroke';
import type { StrokeCheck, YesNoUnknown } from '../../core/types';
import { useT, type TKey } from '../../i18n';
import { useApp } from '../../store/app';
import { useTheme } from '../../theme';

const ONSETS: StrokeCheck['onset'][] = ['lt1h', '1to4h', 'gt4h', 'unknown'];

export default function FastCheck() {
  const { t } = useT();
  const sendCall = useSendCall();
  const [face, setFace] = useState<YesNoUnknown>();
  const [arm, setArm] = useState<YesNoUnknown>();
  const [speech, setSpeech] = useState<YesNoUnknown>();
  const [onset, setOnset] = useState<StrokeCheck['onset']>();
  const [loc, setLoc] = useState<LocationResult | null>(null);
  const [sending, setSending] = useState(false);
  const [noLocation, setNoLocation] = useState(false);

  useEffect(() => {
    let alive = true;
    getLocation(useApp.getState().settings.alwaysDemoLocation).then((r) => alive && setLoc(r));
    return () => {
      alive = false;
    };
  }, []);

  const complete = face && arm && speech && onset;
  const check: StrokeCheck | undefined = complete ? { face, arm, speech, onset } : undefined;
  const result = check ? strokeTriage(check) : undefined;
  const positive = check ? strokePositive(check) : false;

  const send = async () => {
    if (!check || !result || sending) return;
    setSending(true);
    const l = loc?.source === 'unavailable' || !loc ? await getLocation(useApp.getState().settings.alwaysDemoLocation) : loc;
    if (l.source === 'unavailable') {
      // never send a made-up position; offer a phone call instead
      setNoLocation(true);
      setSending(false);
      return;
    }
    sendCall({ ...result, loc: l, stroke: check });
  };

  return (
    <Screen title={t('fastTitle')}>
      <Question letter="F" text={t('fastFace')} value={face} onChange={setFace} />
      <Question letter="A" text={t('fastArm')} value={arm} onChange={setArm} />
      <Question letter="S" text={t('fastSpeech')} value={speech} onChange={setSpeech} />
      <Card>
        <H size={16}>T · {t('fastTime')}</H>
        <Chips options={ONSETS.map((o) => ({ key: o, label: t(`onset_${o}` as TKey) }))} value={onset} onChange={(v) => setOnset(v as StrokeCheck['onset'])} />
        <P muted size={13}>
          {t('fastOnsetNote')}
        </P>
      </Card>

      {noLocation ? (
        <Card tone="danger">
          <P>{t('locationFailed')}</P>
          <Btn label={t('call03', { n: EMERGENCY_PHONE })} icon="phone" variant="danger" onPress={() => void Linking.openURL(`tel:${EMERGENCY_PHONE}`)} />
        </Card>
      ) : null}

      {result ? (
        <Card tone={positive ? 'danger' : 'ok'}>
          <PriorityBadge priority={result.triage.priority} reasons={result.triage.reasons} />
          <P>{positive ? t('fastPositive') : t('fastNegative')}</P>
          <Btn label={positive ? t('fastSend') : t('fastSendAnyway')} icon="siren" variant={positive ? 'danger' : 'outline'} big={positive} disabled={sending} onPress={() => void send()} />
        </Card>
      ) : null}

      <P muted size={12} center>
        {t('disclaimer')}
      </P>
    </Screen>
  );
}

function Question({ letter, text, value, onChange }: { letter: string; text: string; value?: YesNoUnknown; onChange: (v: YesNoUnknown) => void }) {
  const { t } = useT();
  return (
    <Card>
      <H size={16}>
        {letter} · {text}
      </H>
      <Chips
        options={[
          { key: 'yes', label: t('yes') },
          { key: 'no', label: t('no') },
          { key: 'unknown', label: t('dontKnow') },
        ]}
        value={value}
        onChange={(v) => onChange(v as YesNoUnknown)}
      />
    </Card>
  );
}

function Chips({ options, value, onChange }: { options: { key: string; label: string }[]; value?: string; onChange: (k: string) => void }) {
  const { c, fs } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((o) => {
        const on = value === o.key;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.key)}
            style={{ borderWidth: on ? 2 : 1, borderColor: on ? c.brand : c.line, backgroundColor: on ? c.brandSoft : c.card, borderRadius: 999, paddingHorizontal: 18, minHeight: 48, justifyContent: 'center' }}
          >
            <Text style={{ fontSize: fs(16), fontWeight: on ? '800' : '600', color: c.ink }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
