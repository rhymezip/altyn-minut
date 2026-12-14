import { BADGE_ICON, badgesFor } from '../../core/badges';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { AccountForm } from '../../components/AccountForm';
import { RatingCard } from '../../components/RatingCard';
import { useService } from '../../components/ServiceBridge';
import { effectiveServerUrl } from '../../config';
import { serviceMode } from '../../services';
import { Btn, Card, Choice, Grid, H, P, Screen, ToggleRow } from '../../components/ui';
import type { VolunteerKind, VolunteerProfile } from '../../core/types';
import { useT } from '../../i18n';
import { useApp } from '../../store/app';
import { useTheme } from '../../theme';
import { Icon, type IconName } from '../../components/Icon';

const KINDS: { key: VolunteerKind; icon: IconName }[] = [
  { key: 'student', icon: 'graduation' },
  { key: 'nurse', icon: 'stethoscope' },
  { key: 'doctor', icon: 'stethoscope' },
  { key: 'village_health_worker', icon: 'home' },
];

export default function VolunteerHome() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const service = useService();
  const s = useApp();
  const [kind, setKind] = useState<VolunteerKind>('student');
  const [cert, setCert] = useState('2027-06-30');
  const [verified, setVerified] = useState(true);
  const online = serviceMode(effectiveServerUrl(s.settings)) === 'api';
  const signedIn = !!s.settings.volunteerActor;

  const register = (accountId?: string) => {
    const n = Math.floor(10 + Math.random() * 89);
    const profile: VolunteerProfile = {
      id: accountId ?? `V-${Date.now().toString(36).toUpperCase()}`,
      displayName: `Meýletinçi #${n}`,
      kind,
      verified: online ? true : verified, // with a server, the account itself is the verified record
      certificateValidUntil: cert,
      stats: { responses: 0, trainingMinutes: 0 },
    };
    s.set({ volunteer: profile, available: true });
  };

  if (!s.volunteer) {
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(cert);
    return (
      <Screen title={t('vRegisterTitle')}>
        <H size={16}>{t('vKind')}</H>
        <Grid>
          {KINDS.map((k) => (
            <Choice key={k.key} label={t(`kind_${k.key}`)} icon={k.icon} selected={kind === k.key} onPress={() => setKind(k.key)} />
          ))}
        </Grid>
        <Card>
          <Text style={{ fontSize: fs(14), color: c.ink, fontWeight: '600' }}>{t('vCertUntil')}</Text>
          <TextInput
            value={cert}
            onChangeText={setCert}
            autoCapitalize="none"
            style={{ borderWidth: 1, borderColor: validDate ? c.line : c.danger, borderRadius: 12, padding: 12, fontSize: fs(16), color: c.ink, minHeight: 48 }}
          />
          {!online && s.settings.devTools ? <ToggleRow label={t('vVerifyDemo')} value={verified} onChange={setVerified} /> : null}
        </Card>
        {online ? (
          <Card>
            <H size={16}>{t('accVolunteer')}</H>
            <P muted size={13}>
              {t('accVolunteerHint')}
            </P>
            {signedIn ? (
              <Btn label={t('vRegister')} disabled={!validDate} onPress={() => register(s.settings.volunteerActor)} />
            ) : (
              <AccountForm role="volunteer" submitLabel={t('vRegister')} onSignedIn={(id) => validDate && register(id)} />
            )}
          </Card>
        ) : (
          <>
            <P muted size={13} icon="lock">
              {t('vPrivacy')}
            </P>
            <Btn label={t('vRegister')} disabled={!validDate} onPress={() => register()} />
          </>
        )}
      </Screen>
    );
  }

  const v = s.volunteer;
  const today = new Date().toISOString().slice(0, 10);
  const expired = v.certificateValidUntil < today;

  return (
    <Screen title={t('roleVolunteer')}>
      {s.mission ? (
        <Card tone="danger">
          <P>{t('vActiveMission')}</P>
          <Btn label={t('openTracking')} variant="danger" onPress={() => router.push('/volunteer/mission')} />
        </Card>
      ) : null}

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: c.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={KINDS.find((k) => k.key === v.kind)?.icon ?? 'heart'} size={28} color={c.brand} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: fs(20), fontWeight: '800', color: c.ink }}>{v.displayName}</Text>
            <Text style={{ fontSize: fs(14), color: c.muted }}>
              {t(`kind_${v.kind}`)} · {v.verified ? t('vVerified') : t('vNotVerified')}
            </Text>
            <Text style={{ fontSize: fs(13), color: expired ? c.danger : c.muted }}>
              YÝR ≤ {v.certificateValidUntil}
            </Text>
          </View>
        </View>
        <P muted size={13}>
          {t('vStats', { responses: v.stats.responses, minutes: v.stats.trainingMinutes })}
        </P>
      </Card>

      {online && signedIn ? <RatingCard /> : null}

      <Card>
        <H size={16}>{t('badgesTitle')}</H>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {badgesFor(v, today).map((b) => (
            <View
              key={b.id}
              accessibilityLabel={`${t(`badge_${b.id}`)}${b.earned ? '' : ` (${t('badgeLocked')})`}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: b.earned ? c.brandSoft : c.bg, opacity: b.earned ? 1 : 0.45 }}
            >
              <Icon name={b.earned ? BADGE_ICON[b.id] : 'lock'} size={16} color={b.earned ? c.brand : c.muted} />
              <Text style={{ fontSize: fs(13), fontWeight: '700', color: c.ink }}>{t(`badge_${b.id}`)}</Text>
            </View>
          ))}
        </View>
      </Card>

      {expired ? (
        <Card tone="warn">
          <P>{t('vCertExpired')}</P>
        </Card>
      ) : null}

      {online && !signedIn ? (
        <Card tone="warn">
          <H size={16}>{t('accVolunteerNeeded')}</H>
          <AccountForm role="volunteer" />
        </Card>
      ) : null}

      <Card tone={s.available ? 'ok' : undefined}>
        <ToggleRow
          label={t('vAvailable')}
          sub={s.available ? t('vAvailableOn') : t('vAvailableOff')}
          value={s.available}
          onChange={(on) => s.set({ available: on })}
        />
      </Card>

      <Btn label={t('vTraining')} icon="heartPulse" variant="outline" onPress={() => router.push('/volunteer/training')} />
      <Btn label={t('aedLink')} icon="aed" variant="outline" onPress={() => router.push('/aed')} />
      <Btn label={t('guideLink')} icon="book" variant="outline" onPress={() => router.push('/guide')} />
      {s.settings.devTools ? (
        <Btn
          label={t('vDemoAlert')}
          icon="wrench"
          variant="ghost"
          disabled={!s.available || !!s.mission}
          onPress={() => service.send({ type: 'demo.trigger_alert', volunteerId: v.id })}
        />
      ) : null}

      <P muted size={13} icon="lock">
        {t('vPrivacy')}
      </P>
      <Btn label={t('vResetProfile')} variant="ghost" onPress={() => s.set({ volunteer: undefined, available: false, mission: undefined, alert: undefined })} />
    </Screen>
  );
}
