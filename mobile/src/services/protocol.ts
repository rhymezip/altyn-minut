// WebSocket protocol between the user app and the backend (or the mock server).
// JSON messages, one per frame. The backend team implements the server side of this contract.

import type {
  LatLng,
  NewCall,
  PatientCallView,
  QuickMessageKey,
  ReleaseReason,
  VolunteerAlert,
  VolunteerMission,
  VolunteerProfile,
} from '../core/types';

export type ClientMsg =
  | { type: 'call.create'; call: NewCall }
  | { type: 'call.watch'; callId: string } // after reconnect: resend the current view
  | { type: 'call.message'; callId: string; key: QuickMessageKey }
  | { type: 'call.worsened'; callId: string }
  | { type: 'call.cpr_started'; callId: string }
  | { type: 'call.cancel'; callId: string }
  | { type: 'volunteer.register'; profile: VolunteerProfile; position: LatLng; available: boolean }
  | { type: 'volunteer.respond'; callId: string; volunteerId: string; accept: boolean }
  | { type: 'volunteer.aed_picked'; callId: string; volunteerId: string }
  | { type: 'volunteer.arrived'; callId: string; volunteerId: string }
  | { type: 'volunteer.debrief'; callId: string; wellbeing: 'ok' | 'need_support' } // after the call closed
  | { type: 'volunteer.position'; callId: string; position: LatLng } // live GPS while on a mission (backend only)
  | { type: 'demo.trigger_alert'; volunteerId: string } // demo only: synthetic arrest call ~420 m away
  | { type: 'demo.set_speed'; speed: number };

export type ServerMsg =
  | { type: 'call.updated'; view: PatientCallView }
  | { type: 'volunteer.alert'; alert: VolunteerAlert }
  | { type: 'volunteer.mission'; mission: VolunteerMission }
  | { type: 'volunteer.released'; callId: string; reason: ReleaseReason };

/** Who a server message is for: the patient device that created a call, or one volunteer. */
export type Recipient = { call: string } | { volunteer: string };
export type Outbound = { to: Recipient; msg: ServerMsg };
