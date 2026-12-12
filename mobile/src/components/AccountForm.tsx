import { useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';
import { effectiveServerUrl } from '../config';
import { signIn } from '../services/api';
import { serviceMode } from '../services';
import { useT } from '../i18n';
import { useApp } from '../store/app';
import { useTheme } from '../theme';
import { Btn, P } from './ui';

export type AccountRole = 'patient' | 'volunteer';

/** Account ID + PIN, checked against the backend before it is saved. */
export function AccountForm({ role, submitLabel, onSignedIn }: { role: AccountRole; submitLabel?: string; onSignedIn?: (id: string) => void }) {
  const { t } = useT();
  const { c, fs } = useTheme();
  const settings = useApp((s) => s.settings);
  const setSettings = useApp((s) => s.setSettings);
  const [id, setId] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const server = effectiveServerUrl(settings);

  const input = {
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: fs(16),
    color: c.ink,
    backgroundColor: c.card,
    minHeight: 50,
  } as const;

  const submit = async () => {
    if (!id.trim() || !pin.trim()) return;
    if (serviceMode(server) !== 'api') {
      setError(t('accNeedsServer'));
      return;
    }
    setBusy(true);
    setError(null);
    const base = /^https?:\/\//i.test(server) ? server : `http://${server}`;
    const r = await signIn(base, id, pin);
    setBusy(false);
    if (!r.ok) {
      setError(r.status === 401 ? t('accWrong') : r.status === 0 ? t('accNoServer') : r.error);
      return;
    }
    if (r.role !== role) {
      setError(t('accWrongRole'));
      return;
    }
    if (role === 'patient') setSettings({ patientActor: id.trim(), patientPin: pin.trim() });
    else setSettings({ volunteerActor: id.trim(), volunteerPin: pin.trim() });
    setPin('');
    onSignedIn?.(id.trim());
  };

  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: fs(14), color: c.muted, fontWeight: '600' }}>{t('accId')}</Text>
      <TextInput
        value={id}
        onChangeText={setId}
        placeholder={role === 'patient' ? 'patient-1' : 'volunteer-1'}
        placeholderTextColor={c.muted}
        autoCapitalize="none"
        autoCorrect={false}
        textContentType="username"
        accessibilityLabel={t('accId')}
        style={input}
      />
      <Text style={{ fontSize: fs(14), color: c.muted, fontWeight: '600' }}>{t('accPin')}</Text>
      <TextInput
        value={pin}
        onChangeText={setPin}
        keyboardType="number-pad"
        secureTextEntry
        textContentType="password"
        accessibilityLabel={t('accPin')}
        onSubmitEditing={() => void submit()}
        style={input}
      />
      {error ? (
        <Text accessibilityRole="alert" style={{ color: c.danger, fontSize: fs(14), fontWeight: '600' }}>
          {error}
        </Text>
      ) : null}
      {busy ? <ActivityIndicator /> : <Btn label={submitLabel ?? t('accSignIn')} disabled={!id.trim() || !pin.trim()} onPress={() => void submit()} />}
      <P muted size={12} icon="lock">
        {t('accPrivacy')}
      </P>
    </View>
  );
}
