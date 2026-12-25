// Shared shapes. Read this file first: everything else moves these around.
export type Lang = 'en' | 'hi' | 'hinglish' | 'ta';
export type Slot = 'morning' | 'afternoon' | 'evening';
export type Reason =
  | 'CUSTOMER_NOT_REACHABLE' | 'ADDRESS_ISSUE' | 'CUSTOMER_REFUSED'
  | 'FUTURE_DELIVERY_REQUESTED' | 'COD_NOT_READY';

export interface Address { line1: string; landmark: string; city: string; pincode: string }

export interface Ndr {
  ndr_id: string; awb: string; brand: string; reason_code: Reason;
  courier_remark?: string;
  attempted_at: string; payment_mode: string; cod_amount: number;
  customer: { name: string; phone: string; preferred_language: Lang | null };
  address: { line1: string; city: string; pincode: string };
  items: { name: string; qty: number }[];
  status?: string;
}

export interface Shipment {
  awb: string; status: string; payment_mode: string; opted_out: boolean;
  address: { line1: string; city: string; pincode: string; landmark?: string };
  next_attempt: { date: string; slot: Slot } | null;
}

// The only four things the agent is allowed to write to the TMS (plus opt-out).
export type Action =
  | { type: 'reattempt'; date: string; slot: Slot }
  | { type: 'address_update'; address: Address }
  | { type: 'prepaid' }
  | { type: 'rto'; reason: string }
  | { type: 'opt_out' };

// What a customer can ask about. 'private' = things we must not share, 'other' = we have no answer.
export type Topic = 'name' | 'phone' | 'address' | 'sender' | 'time' | 'hour' | 'options' | 'amount' | 'items' | 'tracking'
  | 'reason' | 'summary' | 'refund' | 'bot' | 'private' | 'human' | 'other';

// What we understood from one customer message.
export interface Understanding {
  intent: 'stop' | 'abuse' | 'discount' | 'rto' | 'prepaid' | 'address' | 'schedule'
        | 'yes' | 'no' | 'offtopic' | 'unclear'
        | 'question' | 'greeting' | 'thanks' | 'change_address'
        | 'keep';        // "do not cancel"
  topics?: Topic[];       // questions in the message; can come together with a request
  lang?: Lang;
  date?: string;          // YYYY-MM-DD
  slot?: Slot;
  notDates?: string[];    // days the customer ruled out
  line1?: string;
  landmark?: string;
  pincode?: string;
  badPincode?: string;    // looked like a pincode but is not 6 digits
}

export type ConvState =
  | 'open'            // waiting for the customer to choose
  | 'confirming'      // we repeated the choice back and wait for yes/no
  | 'resolved'        // written to the TMS
  | 'closed'          // ended politely with no write (abuse)
  | 'opted_out'
  | 'needs_ops';      // a human should look

export interface Message { from: 'agent' | 'customer' | 'ops'; text: string; at: string }
export interface Event { at: string; type: string; detail: string }

export interface Conversation {
  id: string;
  apiKey: string;                 // which TMS tenant this shipment belongs to
  ndr: Ndr;
  lang: Lang;
  state: ConvState;
  pending?: Action;               // waiting for the customer's yes
  partial: { wantsAddress?: boolean; date?: string; slot?: Slot; line1?: string; landmark?: string; pincode?: string };
  unclearCount: number;
  testRun?: boolean;              // started by the graders' test hooks: no real message is sent
  takeover: boolean;              // true = a human is replying, the agent stays quiet
  reminded: boolean;
  customerReplied: boolean;
  outcome?: Action['type'];
  done?: Action;                  // what was last written to the TMS
  booked?: Action;                // the delivery day in the TMS; a later address or payment change keeps it
  changes?: number;               // how many writes so far (part of the idempotency key)
  handoff?: string;               // why ops must look; stays until a human takes over
  messages: Message[];
  timeline: Event[];
  createdAt: string;
  lastActivityAt: string;
  resolvedAt?: string;
  llm?: { calls: number; inputTokens: number; outputTokens: number };
}
