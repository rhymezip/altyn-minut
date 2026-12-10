import type { MessageKey } from './i18n/index.js';

// Fictional demo registry for the hackathon showcase. Not real patient data.
// Label code: 'history.label'. Entry texts are dictionary keys, rendered per language by localizeEntry().
export interface DemoEntry {
  id: string; kind: 'visit' | 'allergy' | 'chronic'; date: string; source: MessageKey;
  department?: MessageKey; reason?: MessageKey; text?: MessageKey;
}
export interface DemoRecord { demoId: string; firstName: string; lastName: string; entries: DemoEntry[] }

export const demoRecords: DemoRecord[] = [
  {
    demoId: 'DEMO-001', firstName: 'Mergen', lastName: 'Demoýew',
    entries: [
      {
        id: 'DEMO-001/1', kind: 'visit', date: '2026-10-12', source: 'demo.source.a',
        department: 'demo.dept.cardiology', reason: 'demo.reason.followup',
      },
      { id: 'DEMO-001/2', kind: 'allergy', date: '2026-10-12', source: 'demo.source.a', text: 'demo.text.penicillin' },
      { id: 'DEMO-001/3', kind: 'chronic', date: '2026-10-12', source: 'demo.source.a', text: 'demo.text.hypertension' },
    ],
  },
  {
    demoId: 'DEMO-002', firstName: 'Selbi', lastName: 'Meredowa',
    entries: [
      {
        id: 'DEMO-002/1', kind: 'visit', date: '2026-08-03', source: 'demo.source.b',
        department: 'demo.dept.general', reason: 'demo.reason.routine',
      },
    ],
  },
  {
    demoId: 'DEMO-003', firstName: 'Selbi', lastName: 'Meredowa',
    entries: [
      {
        id: 'DEMO-003/1', kind: 'visit', date: '2026-09-21', source: 'demo.source.a',
        department: 'demo.dept.orthopedics', reason: 'demo.reason.fracture',
      },
      { id: 'DEMO-003/2', kind: 'chronic', date: '2026-09-21', source: 'demo.source.a', text: 'demo.text.asthma' },
    ],
  },
];

const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

export function searchDemoRecords(firstName: string, lastName: string): DemoRecord[] {
  const first = normalize(firstName);
  const last = normalize(lastName);
  return demoRecords.filter(item => normalize(item.firstName) === first && normalize(item.lastName) === last);
}

export function findDemoRecord(demoId: string): DemoRecord | undefined {
  return demoRecords.find(item => item.demoId === demoId.trim().toUpperCase());
}
