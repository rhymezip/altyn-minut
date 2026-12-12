import { router } from 'expo-router';
import { useCallback } from 'react';
import type { LocationResult } from '../core/location';
import { newCallId } from '../core/sms';
import type { NewCall, StrokeCheck, TriageAnswers, TriageResult } from '../core/types';
import { useApp } from '../store/app';
import { useService } from './ServiceBridge';
import { useConnection } from './useConnection';

/** Builds the call from triage output and either sends it or, offline, saves it and opens the SMS fallback. */
export function useSendCall() {
  const service = useService();
  const { offline } = useConnection();
  return useCallback(
    (input: { answers: TriageAnswers; triage: TriageResult; loc: LocationResult; stroke?: StrokeCheck }) => {
      const s = useApp.getState();
      const call: NewCall = {
        id: newCallId(),
        createdAt: Date.now(),
        location: input.loc.position,
        locationAccuracyM: input.loc.accuracyM,
        answers: input.answers,
        triage: input.triage,
        cannotSpeak: s.cannotSpeak,
        medicalId: s.scannedMedicalId ?? (s.consentMedical ? s.medicalId : undefined),
        familyConsent: s.consentFamily,
        channel: s.scannedMedicalId ? 'qr' : 'app',
        qrPayload: s.scannedMedicalId ? s.scannedQrPayload : undefined,
        stroke: input.stroke,
      };
      if (offline) {
        s.set({ outbox: [...s.outbox, call], activeCall: undefined, callView: undefined });
        router.replace({ pathname: '/patient/offline', params: { id: call.id } });
      } else {
        s.set({ activeCall: call, callView: undefined, scannedMedicalId: undefined, scannedQrPayload: undefined });
        service.send({ type: 'call.create', call });
        router.replace('/patient/tracking');
      }
    },
    [offline, service],
  );
}
