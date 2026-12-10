// Fictional demo registry for the hackathon showcase. Not real patient data.
export const DEMO_LABEL = 'Fictional demo data';

export interface DemoEntry {
  id: string; kind: 'visit' | 'allergy' | 'chronic'; date: string; source: string;
  department?: string; reason?: string; text?: string;
}
export interface DemoRecord { demoId: string; firstName: string; lastName: string; entries: DemoEntry[] }

export const demoRecords: DemoRecord[] = [
  {
    demoId: 'DEMO-001', firstName: 'Mergen', lastName: 'Demoýew',
    entries: [
      {
        id: 'DEMO-001/1', kind: 'visit', date: '2026-10-12', source: 'Demo Hospital A',
        department: 'Cardiology', reason: 'Scheduled follow-up',
      },
      { id: 'DEMO-001/2', kind: 'allergy', date: '2026-10-12', source: 'Demo Hospital A', text: 'Penicillin' },
      { id: 'DEMO-001/3', kind: 'chronic', date: '2026-10-12', source: 'Demo Hospital A', text: 'Hypertension' },
    ],
  },
  {
    demoId: 'DEMO-002', firstName: 'Selbi', lastName: 'Meredowa',
    entries: [
      {
        id: 'DEMO-002/1', kind: 'visit', date: '2026-08-03', source: 'Demo Hospital B',
        department: 'General medicine', reason: 'Routine check',
      },
    ],
  },
  {
    demoId: 'DEMO-003', firstName: 'Selbi', lastName: 'Meredowa',
    entries: [
      {
        id: 'DEMO-003/1', kind: 'visit', date: '2026-09-21', source: 'Demo Hospital A',
        department: 'Orthopedics', reason: 'Fracture follow-up',
      },
      { id: 'DEMO-003/2', kind: 'chronic', date: '2026-09-21', source: 'Demo Hospital A', text: 'Asthma' },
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
